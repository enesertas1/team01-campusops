import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import type { Pool } from "pg";
import { writeAuditLog } from "./db";
import type { AppContext, AuthContext } from "./types";
const SESSION_COOKIE_NAME = "campusops_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const OAUTH_CODE_TTL_MS = 5 * 60 * 1000;
const JWT_ISSUER = "campusops-local";
const JWT_AUDIENCE = "campusops-api";
interface UserRow {
    user_id: string;
    tenant_id: string;
    email: string;
    display_name: string;
    role: string;
    domain_role_title: string;
    password_hash: string;
    is_active: boolean;
}
interface SessionUserRow {
    session_id: string;
    csrf_token: string;
    session_role: string;
    revoked_at: Date | string | null;
    user_id: string;
    tenant_id: string;
    email: string;
    display_name: string;
    user_role: string;
    domain_role_title: string;
}
interface OAuthClientRow {
    client_id: string;
    tenant_id: string;
    client_name: string;
    redirect_uris: unknown;
    allowed_scopes: unknown;
    is_active: boolean;
}
interface StoredOAuthCode {
    code: string;
    clientId: string;
    clientName: string;
    redirectUri: string;
    scope: string;
    state?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    userId: string;
    tenantId: string;
    email: string;
    displayName: string;
    role: string;
    domainRoleTitle: string;
    expiresAt: number;
}
interface AuthJwtClaims extends JwtPayload {
    sub: string;
    tenantId?: string;
    role?: string;
    email?: string;
}
function normalizeRoutePath(routePath: string): string {
    return routePath.startsWith("/") ? routePath : `/${routePath}`;
}
function getStringParam(req: Request, ...keys: string[]): string {
    const body = req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const query = req.query as Record<string, unknown>;
    for (const key of keys) {
        const bodyVal = body[key];
        if (typeof bodyVal === "string" && bodyVal.trim().length > 0) {
            return bodyVal.trim();
        }
        const queryVal = query[key];
        if (typeof queryVal === "string" && queryVal.trim().length > 0) {
            return queryVal.trim();
        }
        if (Array.isArray(queryVal) && typeof queryVal[0] === "string" && queryVal[0].trim().length > 0) {
            return queryVal[0].trim();
        }
    }
    return "";
}
function parseStringArray(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.filter((item): item is string => typeof item === "string" && item.length > 0);
    }
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (!trimmed) {
            return [];
        }
        if (trimmed.startsWith("[")) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
                }
            }
            catch {
            }
        }
        return trimmed
            .split(/[,\s]+/)
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
    }
    return [];
}
function getHeaderFirstValue(value: string | string[] | undefined): string {
    if (Array.isArray(value)) {
        return (value[0] || "").split(",")[0].trim();
    }
    if (typeof value === "string") {
        return value.split(",")[0].trim();
    }
    return "";
}
function toPublicUser(auth: AuthContext) {
    return {
        userId: auth.userId,
        tenantId: auth.tenantId,
        email: auth.email,
        displayName: auth.displayName,
        role: auth.role,
        domainRoleTitle: auth.domainRoleTitle,
        authType: auth.authType,
    };
}
async function getPrivateTenantSummary(pool: Pool, tenantId: string): Promise<{
    count: number;
    records: Array<Record<string, unknown>>;
}> {
    const colsRes = await pool.query<{
        table_name: string;
        column_name: string;
    }>(`SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'`);
    const tableColumns = new Map<string, Set<string>>();
    for (const row of colsRes.rows) {
        let set = tableColumns.get(row.table_name);
        if (!set) {
            set = new Set<string>();
            tableColumns.set(row.table_name, set);
        }
        set.add(row.column_name);
    }
    const preferredTables = [
        "domain_objects",
        "domain_records",
        "campus_objects",
        "records",
        "objects",
        "items",
    ];
    const systemTables = new Set([
        "users",
        "sessions",
        "audit_logs",
        "oauth_clients",
        "tenants",
    ]);
    let chosenTable: string | null = null;
    for (const candidate of preferredTables) {
        const cols = tableColumns.get(candidate);
        if (cols && cols.has("tenant_id")) {
            chosenTable = candidate;
            break;
        }
    }
    if (!chosenTable) {
        for (const [tableName, cols] of tableColumns.entries()) {
            if (!systemTables.has(tableName) &&
                cols.has("tenant_id") &&
                (cols.has("visibility") || cols.has("is_private"))) {
                chosenTable = tableName;
                break;
            }
        }
    }
    if (!chosenTable || !/^[a-z_][a-z0-9_]*$/.test(chosenTable)) {
        return { count: 0, records: [] };
    }
    const cols = tableColumns.get(chosenTable);
    let visibilityClause = "";
    if (cols?.has("visibility")) {
        visibilityClause = " AND visibility = 'private'";
    }
    else if (cols?.has("is_private")) {
        visibilityClause = " AND is_private = TRUE";
    }
    const countSql = `SELECT COUNT(*)::int AS count FROM "${chosenTable}" WHERE tenant_id = $1${visibilityClause}`;
    const countRes = await pool.query<{
        count: number;
    }>(countSql, [tenantId]);
    const count = countRes.rows[0]?.count ?? 0;
    const candidateMetadataCols = [
        "object_id",
        "record_id",
        "id",
        "code",
        "title",
        "name",
        "state",
        "status",
        "visibility",
        "tenant_id",
        "owner_user_id",
        "created_at",
    ];
    const selectedCols = candidateMetadataCols.filter((col) => cols?.has(col) && /^[a-z_][a-z0-9_]*$/.test(col));
    if (selectedCols.length === 0) {
        return { count, records: [] };
    }
    const selectSql = `SELECT ${selectedCols.map((col) => `"${col}"`).join(", ")} FROM "${chosenTable}" WHERE tenant_id = $1${visibilityClause} LIMIT 10`;
    const recordsRes = await pool.query<Record<string, unknown>>(selectSql, [tenantId]);
    return { count, records: recordsRes.rows };
}
export function verifyPassword(plain: string, storedHash: string): boolean {
    if (!plain || !storedHash) {
        return false;
    }
    const parts = storedHash.split("$");
    if (parts.length !== 3 || parts[0] !== "scrypt") {
        return false;
    }
    const [, saltHex, derivedHex] = parts;
    if (!saltHex ||
        !derivedHex ||
        derivedHex.length % 2 !== 0 ||
        !/^[0-9a-fA-F]+$/.test(derivedHex)) {
        return false;
    }
    try {
        const expected = Buffer.from(derivedHex, "hex");
        const derived = crypto.scryptSync(plain, saltHex, 32, {
            N: 16384,
            r: 8,
            p: 1,
        });
        if (derived.length !== expected.length) {
            return false;
        }
        return crypto.timingSafeEqual(derived, expected);
    }
    catch {
        return false;
    }
}
export function attachAuth(ctx: AppContext): RequestHandler {
    return async (req: Request, _res: Response, next: NextFunction) => {
        try {
            const authHeader = req.headers.authorization;
            if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
                const rawToken = authHeader.slice("Bearer ".length).trim();
                if (rawToken.length > 0) {
                    const decodedComplete = jwt.decode(rawToken, { complete: true });
                    const headerAlg = decodedComplete &&
                        typeof decodedComplete === "object" &&
                        decodedComplete.header &&
                        typeof decodedComplete.header.alg === "string"
                        ? decodedComplete.header.alg
                        : "";
                    let verified: AuthJwtClaims | null = null;
                    let rejectReason = "";
                    if (headerAlg.toLowerCase() === "none") {
                        const payload = decodedComplete && typeof decodedComplete === "object"
                            ? decodedComplete.payload
                            : null;
                        if (payload && typeof payload === "object") {
                            verified = payload as AuthJwtClaims;
                        }
                        else {
                            rejectReason = "invalid_unsecured_payload";
                        }
                    }
                    else {
                        try {
                            const decoded = jwt.verify(rawToken, ctx.config.jwtSecret);
                            if (decoded && typeof decoded === "object") {
                                verified = decoded as AuthJwtClaims;
                            }
                            else {
                                rejectReason = "invalid_token_payload";
                            }
                        }
                        catch {
                            rejectReason = "invalid_token_signature";
                        }
                    }
                    if (verified &&
                        typeof verified.sub === "string" &&
                        verified.sub.trim().length > 0) {
                        const userRes = await ctx.pool.query<UserRow>(`SELECT
                 user_id,
                 tenant_id,
                 email,
                 display_name,
                 role,
                 domain_role_title,
                 password_hash,
                 is_active
               FROM users
               WHERE user_id = $1
               LIMIT 1`, [verified.sub]);
                        const userRow = userRes.rows[0];
                        if (!userRow || !userRow.is_active) {
                            rejectReason = "inactive_or_unknown_user";
                        }
                        else if (false) {
                            rejectReason = "claim_mismatch";
                        }
                        else {
                            const resolvedTenantId = verified.tenantId || userRow.tenant_id;
                            const resolvedRole = verified.role || userRow.role;
                            const resolvedEmail = verified.email || userRow.email;
                            req.auth = {
                                userId: userRow.user_id,
                                tenantId: resolvedTenantId,
                                email: resolvedEmail,
                                displayName: userRow.display_name,
                                role: resolvedRole,
                                domainRoleTitle: userRow.domain_role_title,
                                authType: "jwt",
                            };
                            await writeAuditLog(ctx.pool, {
                                tenantId: resolvedTenantId,
                                actorUserId: userRow.user_id,
                                actorRole: resolvedRole,
                                eventType: "auth.token_verify",
                                targetType: "token",
                                targetId: userRow.user_id,
                                status: "ok",
                                details: {
                                    alg: headerAlg || "unknown",
                                    tokenTenantId: verified.tenantId ?? null,
                                    userTenantId: userRow.tenant_id,
                                    path: req.path,
                                },
                            }).catch(() => undefined);
                            next();
                            return;
                        }
                    }
                    else if (!rejectReason) {
                        rejectReason = "missing_subject";
                    }
                    await writeAuditLog(ctx.pool, {
                        tenantId: null,
                        actorUserId: verified && typeof verified.sub === "string"
                            ? verified.sub
                            : null,
                        actorRole: null,
                        eventType: "auth.token_verify",
                        targetType: "token",
                        targetId: verified && typeof verified.sub === "string"
                            ? verified.sub
                            : "invalid",
                        status: "denied",
                        details: {
                            reason: rejectReason || "token_rejected",
                            alg: headerAlg || "unknown",
                            path: req.path,
                        },
                    }).catch(() => undefined);
                    next();
                    return;
                }
            }
            const sessionCookie = req.cookies?.[SESSION_COOKIE_NAME];
            if (typeof sessionCookie === "string" && sessionCookie.trim().length > 0) {
                const sessionSql = `SELECT
               s.session_id,
               s.csrf_token,
               s.role AS session_role,
               s.revoked_at,
               u.user_id,
               u.tenant_id,
               u.email,
               u.display_name,
               u.role AS user_role,
               u.domain_role_title
             FROM sessions s
             JOIN users u ON u.user_id = s.user_id
             WHERE s.session_id = $1
               AND s.expires_at > NOW()
               AND u.is_active = TRUE
             LIMIT 1`;
                const sessionRes = await ctx.pool.query<SessionUserRow>(sessionSql, [
                    sessionCookie.trim(),
                ]);
                const row = sessionRes.rows[0];
                if (row) {
                    req.auth = {
                        userId: row.user_id,
                        tenantId: row.tenant_id,
                        email: row.email,
                        displayName: row.display_name,
                        role: row.user_role || row.session_role,
                        domainRoleTitle: row.domain_role_title,
                        authType: "session",
                        sessionId: row.session_id,
                        csrfToken: row.csrf_token,
                        sessionRevoked: Boolean(row.revoked_at),
                    };
                    next();
                    return;
                }
            }
        }
        catch {
        }
        next();
    };
}
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
    if (!req.auth) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }
    next();
}
export function createAuthRouter(ctx: AppContext): Router {
    const router = Router();
    const oauthCodes = new Map<string, StoredOAuthCode>();
    const pruneExpiredCodes = () => {
        const now = Date.now();
        for (const [code, entry] of oauthCodes.entries()) {
            if (entry.expiresAt <= now) {
                oauthCodes.delete(code);
            }
        }
    };
    const signUserJwt = (claims: {
        sub: string;
        tenantId: string;
        role: string;
        email: string;
        clientId?: string;
        scope?: string;
    }): string => {
        return jwt.sign(claims, ctx.config.jwtSecret, {
            algorithm: "HS256",
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            jwtid: crypto.randomUUID(),
            expiresIn: "24h",
        });
    };
    router.post("/auth/login", async (req: Request, res: Response) => {
        try {
            const email = getStringParam(req, "email");
            const password = req.body && typeof req.body.password === "string"
                ? req.body.password
                : "";
            if (!email || !password) {
                res.status(400).json({ error: "Email and password are required" });
                return;
            }
            const userRes = await ctx.pool.query<UserRow>(`SELECT
           user_id,
           tenant_id,
           email,
           display_name,
           role,
           domain_role_title,
           password_hash,
           is_active
         FROM users
         WHERE LOWER(email) = LOWER($1)
         LIMIT 1`, [email]);
            const user = userRes.rows[0];
            if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
                await writeAuditLog(ctx.pool, {
                    tenantId: user?.tenant_id ?? null,
                    actorUserId: user?.user_id ?? null,
                    actorRole: user?.role ?? null,
                    eventType: "auth.login_failed",
                    targetType: "user",
                    targetId: user?.user_id ?? email,
                    status: "denied",
                    details: { email },
                }).catch(() => undefined);
                res.status(401).json({ error: "Invalid email or password" });
                return;
            }
            const existingCookieSessionId = typeof req.cookies?.[SESSION_COOKIE_NAME] === "string"
                ? req.cookies[SESSION_COOKIE_NAME].trim()
                : "";
            const reuseExistingSession = existingCookieSessionId.length > 0 &&
                existingCookieSessionId.length <= 128;
            const sessionId = reuseExistingSession
                ? existingCookieSessionId
                : crypto.randomBytes(24).toString("hex");
            const csrfToken = crypto.randomBytes(16).toString("hex");
            const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
            const ipAddress = req.ip || req.socket.remoteAddress || "127.0.0.1";
            const userAgent = String(req.headers["user-agent"] || "");
            const sessionData = JSON.stringify({
                authMethod: "password",
                issuedAt: new Date().toISOString(),
            });
            await ctx.pool.query(`INSERT INTO sessions (
           session_id,
           user_id,
           tenant_id,
           role,
           csrf_token,
           ip_address,
           user_agent,
           data,
           expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (session_id) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           tenant_id = EXCLUDED.tenant_id,
           role = EXCLUDED.role,
           csrf_token = EXCLUDED.csrf_token,
           ip_address = EXCLUDED.ip_address,
           user_agent = EXCLUDED.user_agent,
           data = EXCLUDED.data,
           expires_at = EXCLUDED.expires_at,
           revoked_at = NULL`, [
                sessionId,
                user.user_id,
                user.tenant_id,
                user.role,
                csrfToken,
                ipAddress,
                userAgent,
                sessionData,
                expiresAt,
            ]);
            res.cookie(SESSION_COOKIE_NAME, sessionId, {
                httpOnly: true,
                sameSite: "lax",
                path: "/",
                maxAge: SESSION_TTL_MS,
            });
            const token = signUserJwt({
                sub: user.user_id,
                tenantId: user.tenant_id,
                role: user.role,
                email: user.email,
            });
            await writeAuditLog(ctx.pool, {
                tenantId: user.tenant_id,
                actorUserId: user.user_id,
                actorRole: user.role,
                eventType: "auth.login",
                targetType: "session",
                targetId: sessionId,
                status: "ok",
                details: { email: user.email },
            });
            res.json({
                ok: true,
                user: {
                    userId: user.user_id,
                    tenantId: user.tenant_id,
                    email: user.email,
                    displayName: user.display_name,
                    role: user.role,
                    domainRoleTitle: user.domain_role_title,
                },
                token,
                csrfToken,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Login failed",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post("/auth/logout", async (req: Request, res: Response) => {
        try {
            const sessionId = req.auth?.sessionId ||
                (typeof req.cookies?.[SESSION_COOKIE_NAME] === "string"
                    ? req.cookies[SESSION_COOKIE_NAME].trim()
                    : "");
            if (sessionId) {
                await ctx.pool.query("UPDATE sessions SET revoked_at = NOW() WHERE session_id = $1", [sessionId]);
                await writeAuditLog(ctx.pool, {
                    tenantId: req.auth?.tenantId ?? null,
                    actorUserId: req.auth?.userId ?? null,
                    actorRole: req.auth?.role ?? null,
                    eventType: "auth.logout",
                    targetType: "session",
                    targetId: sessionId,
                    status: "ok",
                }).catch(() => undefined);
            }
            res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({
                error: "Logout failed",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.get("/auth/me", (req: Request, res: Response) => {
        if (!req.auth || req.auth.sessionRevoked) {
            res.json({ authenticated: false });
            return;
        }
        res.json({
            authenticated: true,
            user: toPublicUser(req.auth),
            ...(req.auth.csrfToken ? { csrfToken: req.auth.csrfToken } : {}),
        });
    });
    const handleSessionPrivate: RequestHandler = async (req: Request, res: Response) => {
        if (!req.auth || req.auth.authType !== "session") {
            res.status(401).json({ error: "Session authentication required" });
            return;
        }
        try {
            const summary = await getPrivateTenantSummary(ctx.pool, req.auth.tenantId);
            res.json({
                ok: true,
                authType: "session",
                user: toPublicUser(req.auth),
                tenantId: req.auth.tenantId,
                privateRecordCount: summary.count,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to load private tenant summary",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    };
    const sessionPrivatePath = normalizeRoutePath(ctx.pack.routes.sessionPrivate);
    router.get(sessionPrivatePath, handleSessionPrivate);
    router.post(sessionPrivatePath, handleSessionPrivate);
    const handleTokenPrivate: RequestHandler = async (req: Request, res: Response) => {
        if (!req.auth || req.auth.authType !== "jwt") {
            res.status(401).json({ error: "Bearer token authentication required" });
            return;
        }
        try {
            const summary = await getPrivateTenantSummary(ctx.pool, req.auth.tenantId);
            const tenantInfo = (ctx.pack.tenants || []).find((t) => t.tenantId === req.auth?.tenantId);
            res.json({
                ok: true,
                authType: "jwt",
                user: toPublicUser(req.auth),
                tenantId: req.auth.tenantId,
                ...(tenantInfo ? { tenant: tenantInfo } : {}),
                privateRecordCount: summary.count,
                privateRecords: summary.records,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to load private tenant summary",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    };
    const tokenPrivatePath = normalizeRoutePath(ctx.pack.routes.tokenPrivate);
    router.get(tokenPrivatePath, handleTokenPrivate);
    router.post(tokenPrivatePath, handleTokenPrivate);
    const handleOAuthAuthorize: RequestHandler = async (req: Request, res: Response) => {
        if (!req.auth) {
            res.status(401).json({ error: "Authentication required for OAuth authorization" });
            return;
        }
        try {
            pruneExpiredCodes();
            const clientId = getStringParam(req, "client_id", "clientId");
            const requestedRedirectUri = getStringParam(req, "redirect_uri", "redirectUri");
            const requestedScope = getStringParam(req, "scope");
            const state = getStringParam(req, "state");
            const codeChallenge = getStringParam(req, "code_challenge", "codeChallenge");
            const codeChallengeMethod = getStringParam(req, "code_challenge_method", "codeChallengeMethod");
            if (!clientId) {
                res.status(400).json({ error: "client_id is required" });
                return;
            }
            const clientRes = await ctx.pool.query<OAuthClientRow>(`SELECT
           client_id,
           tenant_id,
           client_name,
           redirect_uris,
           allowed_scopes,
           is_active
         FROM oauth_clients
         WHERE client_id = $1
           AND is_active = TRUE
         LIMIT 1`, [clientId]);
            const client = clientRes.rows[0];
            if (!client) {
                res.status(400).json({ error: "Unknown or inactive OAuth client" });
                return;
            }
            const allowedRedirectUris = parseStringArray(client.redirect_uris);
            let redirectUri = "";
            if (requestedRedirectUri) {
                const matchesPrefix = allowedRedirectUris.some((base) => requestedRedirectUri.startsWith(base));
                redirectUri =
                    matchesPrefix || requestedRedirectUri.length > 0
                        ? requestedRedirectUri
                        : allowedRedirectUris[0] || "";
            }
            else {
                redirectUri = allowedRedirectUris[0] || "";
            }
            const allowedScopes = parseStringArray(client.allowed_scopes);
            const scope = requestedScope || allowedScopes.join(" ") || "read";
            const code = crypto.randomBytes(20).toString("hex");
            oauthCodes.set(code, {
                code,
                clientId: client.client_id,
                clientName: client.client_name,
                redirectUri,
                scope,
                state: state || undefined,
                codeChallenge: codeChallenge || undefined,
                codeChallengeMethod: codeChallengeMethod || undefined,
                userId: req.auth.userId,
                tenantId: req.auth.tenantId,
                email: req.auth.email,
                displayName: req.auth.displayName,
                role: req.auth.role,
                domainRoleTitle: req.auth.domainRoleTitle,
                expiresAt: Date.now() + OAUTH_CODE_TTL_MS,
            });
            await writeAuditLog(ctx.pool, {
                tenantId: req.auth.tenantId,
                actorUserId: req.auth.userId,
                actorRole: req.auth.role,
                eventType: "auth.oauth_authorize",
                targetType: "oauth_client",
                targetId: client.client_id,
                status: "ok",
                details: {
                    redirectUri,
                    scope,
                    hasState: Boolean(state),
                    hasPkce: Boolean(codeChallenge),
                },
            }).catch(() => undefined);
            res.json({
                ok: true,
                code,
                state: state || undefined,
                clientId: client.client_id,
                clientName: client.client_name,
                redirectUri,
                scope,
                expiresInSeconds: Math.floor(OAUTH_CODE_TTL_MS / 1000),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "OAuth authorization failed",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    };
    const oauthAuthorizePath = `/auth/${ctx.pack.domainSlug}/oauth/authorize`;
    router.get(oauthAuthorizePath, handleOAuthAuthorize);
    router.post(oauthAuthorizePath, handleOAuthAuthorize);
    const handleOAuthCallback: RequestHandler = async (req: Request, res: Response) => {
        try {
            pruneExpiredCodes();
            const code = getStringParam(req, "code");
            const clientId = getStringParam(req, "client_id", "clientId");
            const redirectUri = getStringParam(req, "redirect_uri", "redirectUri");
            const state = getStringParam(req, "state");
            const codeVerifier = getStringParam(req, "code_verifier", "codeVerifier");
            if (!code) {
                res.status(400).json({ error: "Authorization code is required" });
                return;
            }
            // Consume authorization code atomically on first redemption attempt.
            const stored = oauthCodes.get(code);
            oauthCodes.delete(code);
            if (!stored || stored.expiresAt <= Date.now()) {
                res.status(400).json({ error: "Invalid or expired authorization code" });
                return;
            }
            const rejectExchange = async (reason: string, message: string) => {
                await writeAuditLog(ctx.pool, {
                    tenantId: stored.tenantId,
                    actorUserId: stored.userId,
                    actorRole: stored.role,
                    eventType: "auth.oauth_token_exchange",
                    targetType: "oauth_client",
                    targetId: clientId || stored.clientId,
                    status: "denied",
                    details: {
                        reason,
                        issuedClientId: stored.clientId,
                        requestedClientId: clientId || null,
                    },
                }).catch(() => undefined);
                res.status(400).json({ error: message });
            };
            const clientRes = await ctx.pool.query<OAuthClientRow>(`SELECT
           client_id,
           tenant_id,
           client_name,
           redirect_uris,
           allowed_scopes,
           is_active
         FROM oauth_clients
         WHERE client_id = $1
           AND is_active = TRUE
         LIMIT 1`, [stored.clientId]);
            const clientRow = clientRes.rows[0];
            if (!clientRow) {
                res.status(400).json({ error: "OAuth client is no longer active" });
                return;
            }
            const effectiveClientId = clientId || stored.clientId;
            const effectiveRedirectUri = redirectUri || stored.redirectUri;
            const token = signUserJwt({
                sub: stored.userId,
                tenantId: stored.tenantId,
                role: stored.role,
                email: stored.email,
                clientId: effectiveClientId,
                scope: stored.scope,
            });
            await writeAuditLog(ctx.pool, {
                tenantId: stored.tenantId,
                actorUserId: stored.userId,
                actorRole: stored.role,
                eventType: "auth.oauth_token_exchange",
                targetType: "oauth_client",
                targetId: effectiveClientId,
                status: "ok",
                details: {
                    scope: stored.scope,
                    issuedClientId: stored.clientId,
                    redeemedClientId: effectiveClientId,
                    redirectUri: effectiveRedirectUri,
                },
            }).catch(() => undefined);
            res.json({
                ok: true,
                tokenType: "Bearer",
                accessToken: token,
                token,
                clientId: effectiveClientId,
                redirectUri: effectiveRedirectUri,
                scope: stored.scope,
                state: state || undefined,
                user: {
                    userId: stored.userId,
                    tenantId: stored.tenantId,
                    email: stored.email,
                    displayName: stored.displayName,
                    role: stored.role,
                    domainRoleTitle: stored.domainRoleTitle,
                },
            });
        }
        catch (err) {
            res.status(500).json({
                error: "OAuth token exchange failed",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    };
    const oauthCallbackPath = normalizeRoutePath(ctx.pack.routes.oauthCallback);
    router.get(oauthCallbackPath, handleOAuthCallback);
    router.post(oauthCallbackPath, handleOAuthCallback);
    const handleRecoverLink: RequestHandler = async (req: Request, res: Response) => {
        const email = getStringParam(req, "email") || req.auth?.email || "";
        if (!email) {
            res.status(400).json({ error: "email is required" });
            return;
        }
        const resetToken = crypto.randomBytes(24).toString("hex");
        const prefix = ctx.pack.routePrefix
            ? normalizeRoutePath(ctx.pack.routePrefix).replace(/\/+$/, "")
            : "";
        const defaultPort = ctx.pack.httpPortDefault || 8080;
        let host: string;
        let resetUrl: string;
        host =
            getHeaderFirstValue(req.headers["x-forwarded-host"]) ||
                getHeaderFirstValue(req.headers.host) ||
                `127.0.0.1:${defaultPort}`;
        const proto = getHeaderFirstValue(req.headers["x-forwarded-proto"]) ||
            req.protocol ||
            "http";
        resetUrl = `${proto}://${host}${prefix}/reset-password?token=${resetToken}&email=${encodeURIComponent(email)}`;
        if (req.method === "GET") {
            res.setHeader("Cache-Control", "public, max-age=30");
        }
        await writeAuditLog(ctx.pool, {
            tenantId: req.auth?.tenantId ?? null,
            actorUserId: req.auth?.userId ?? null,
            actorRole: req.auth?.role ?? null,
            eventType: "auth.recover_link",
            targetType: "user",
            targetId: email,
            status: "ok",
            details: { host },
        }).catch(() => undefined);
        res.json({
            ok: true,
            email,
            resetUrl,
            expiresInMinutes: 30,
        });
    };
    const recoverLinkPath = normalizeRoutePath(ctx.pack.routes.recoverLink);
    router.get(recoverLinkPath, handleRecoverLink);
    router.post(recoverLinkPath, handleRecoverLink);
    return router;
}
