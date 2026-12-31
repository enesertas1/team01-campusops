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
    jti: string;
    tenantId: string;
    role: string;
    email: string;
    clientId?: string;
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
async function getPrivateTenantSummary(pool: Pool, auth: AuthContext) {
    const { rows } = await pool.query(`
        SELECT record_id, title, state, visibility, tenant_id, owner_user_id,
               created_at, COUNT(*) OVER ()::int AS total
        FROM domain_records r
        WHERE visibility = 'private' AND campusops_record_allowed(r, $1, $2, 'read')
        ORDER BY record_id LIMIT 10`, [auth.tenantId, auth.userId]);
    return {
        count: rows[0]?.total ?? 0,
        records: rows.map(({ total, ...record }) => record),
    };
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
// The cookie and the login token refer to the same row using separate identifiers.
// Never place the session cookie value inside a JWT or audit event.
async function activeSession(pool: Pool, key: { cookie: string } | { subject: string; tokenId: string }) {
    const byCookie = "cookie" in key;
    const predicate = byCookie
        ? "s.session_id = $1"
        : "s.user_id = $1 AND s.data->>'loginTokenId' = $2";
    const { rows } = await pool.query<SessionUserRow>(`SELECT
           s.session_id, s.csrf_token, u.user_id, u.tenant_id, u.email,
           u.display_name, u.role AS user_role, u.domain_role_title
         FROM sessions s
         JOIN users u ON u.user_id = s.user_id AND u.tenant_id = s.tenant_id
                     AND u.role = s.role
         WHERE ${predicate} AND s.revoked_at IS NULL
           AND s.expires_at > NOW() AND u.is_active = TRUE
         LIMIT 1`, byCookie ? [key.cookie] : [key.subject, key.tokenId]);
    return rows[0];
}

function sessionIdentity(row: SessionUserRow, authType: AuthContext["authType"]): AuthContext {
    return {
        userId: row.user_id, tenantId: row.tenant_id, email: row.email,
        displayName: row.display_name, role: row.user_role,
        domainRoleTitle: row.domain_role_title, authType, sessionId: row.session_id,
        ...(authType === "session" ? { csrfToken: row.csrf_token } : {}),
    };
}

function verifyAccessToken(raw: string, secret: string): AuthJwtClaims | null {
    try {
        const payload = jwt.verify(raw, secret, {
            algorithms: ["HS256"], issuer: JWT_ISSUER, audience: JWT_AUDIENCE,
        });
        if (typeof payload === "string" || typeof payload.exp !== "number" ||
            typeof payload.sub !== "string" || !payload.sub ||
            typeof payload.jti !== "string" || !payload.jti) {
            return null;
        }
        return payload as AuthJwtClaims;
    } catch {
        return null;
    }
}

async function tokenIdentity(pool: Pool, claims: AuthJwtClaims): Promise<AuthContext | undefined> {
    if (claims.clientId === undefined) {
        const row = await activeSession(pool, { subject: claims.sub, tokenId: claims.jti });
        if (row && claims.tenantId === row.tenant_id && claims.role === row.user_role &&
            claims.email === row.email) {
            return sessionIdentity(row, "jwt");
        }
        return undefined;
    }
    // OAuth uses an independent grant. Resolve its principal from the current account.
    if (typeof claims.clientId !== "string" || !claims.clientId) return undefined;
    const { rows } = await pool.query<UserRow>(`SELECT user_id, tenant_id, email,
           display_name, role, domain_role_title FROM users
         WHERE user_id = $1 AND is_active = TRUE`, [claims.sub]);
    const row = rows[0];
    if (!row || claims.tenantId !== row.tenant_id || claims.role !== row.role ||
        claims.email !== row.email) return undefined;
    return {
        userId: row.user_id, tenantId: row.tenant_id, email: row.email,
        displayName: row.display_name, role: row.role,
        domainRoleTitle: row.domain_role_title, authType: "jwt",
    };
}

export function attachAuth(ctx: AppContext): RequestHandler {
    return async (req, _res, next) => {
        try {
            const header = req.headers.authorization;
            if (header !== undefined) {
                const match = /^Bearer +([^\s]+)$/i.exec(header);
                const claims = match ? verifyAccessToken(match[1], ctx.config.jwtSecret) : null;
                const auth = claims ? await tokenIdentity(ctx.pool, claims) : undefined;
                if (auth) req.auth = auth;
                await writeAuditLog(ctx.pool, {
                    tenantId: auth?.tenantId ?? null,
                    actorUserId: auth?.userId ?? null,
                    actorRole: auth?.role ?? null,
                    eventType: "auth.token_verify",
                    targetType: "token",
                    targetId: auth?.userId ?? "invalid",
                    status: auth ? "ok" : "denied",
                    details: auth ? { alg: "HS256", path: req.path } : { reason: "token_rejected", path: req.path },
                }).catch(() => undefined);
            } else {
                const cookie = req.cookies?.[SESSION_COOKIE_NAME];
                if (typeof cookie === "string" && cookie.length > 0) {
                    const row = await activeSession(ctx.pool, { cookie });
                    if (row) req.auth = sessionIdentity(row, "session");
                }
            }
        } catch {
            next(new Error("Authentication service unavailable"));
            return;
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
    }, tokenId = crypto.randomUUID()): string => {
        return jwt.sign(claims, ctx.config.jwtSecret, {
            algorithm: "HS256",
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            jwtid: tokenId,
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
            const previousCookie = req.cookies?.[SESSION_COOKIE_NAME];
            const sessionId = crypto.randomBytes(24).toString("hex");
            const loginTokenId = crypto.randomUUID();
            const csrfToken = crypto.randomBytes(16).toString("hex");
            const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
            const ipAddress = req.ip || req.socket.remoteAddress || "127.0.0.1";
            const userAgent = String(req.headers["user-agent"] || "");
            const sessionData = JSON.stringify({
                authMethod: "password",
                loginTokenId,
                issuedAt: new Date().toISOString(),
            });
            const token = signUserJwt({
                sub: user.user_id, tenantId: user.tenant_id, role: user.role, email: user.email,
            }, loginTokenId);
            // Rotate only the session presented by this browser. Both changes commit together.
            await ctx.pool.query(`WITH retired AS (
                UPDATE sessions SET revoked_at = NOW()
                 WHERE session_id = $10 AND revoked_at IS NULL
            )
            INSERT INTO sessions (
                session_id, user_id, tenant_id, role, csrf_token,
                ip_address, user_agent, data, expires_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
                sessionId,
                user.user_id,
                user.tenant_id,
                user.role,
                csrfToken,
                ipAddress,
                userAgent,
                sessionData,
                expiresAt,
                typeof previousCookie === "string" ? previousCookie : null,
            ]);
            await writeAuditLog(ctx.pool, {
                tenantId: user.tenant_id,
                actorUserId: user.user_id,
                actorRole: user.role,
                eventType: "auth.login",
                targetType: "session",
                targetId: loginTokenId,
                status: "ok",
                details: { method: "password" },
            }).catch(() => undefined);
            res.cookie(SESSION_COOKIE_NAME, sessionId, {
                httpOnly: true,
                sameSite: "lax",
                secure: req.secure,
                path: "/",
                maxAge: SESSION_TTL_MS,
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
            const auth = req.auth;
            if (auth?.sessionId) {
                const result = await ctx.pool.query<{ ref: string | null }>(`
                    UPDATE sessions SET revoked_at = NOW()
                    WHERE session_id = $1 AND user_id = $2 AND tenant_id = $3
                      AND revoked_at IS NULL
                    RETURNING data->>'loginTokenId' AS ref`,
                    [auth.sessionId, auth.userId, auth.tenantId]);
                if (result.rows.length) {
                    await writeAuditLog(ctx.pool, {
                        tenantId: auth.tenantId,
                        actorUserId: auth.userId,
                        actorRole: auth.role,
                        eventType: "auth.logout",
                        targetType: "session",
                        targetId: result.rows[0].ref,
                        status: "ok",
                    }).catch(() => undefined);
                }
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
        if (!req.auth) {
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
            const summary = await getPrivateTenantSummary(ctx.pool, req.auth);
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
            const summary = await getPrivateTenantSummary(ctx.pool, req.auth);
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
                // The redirect_uri must be one of the client's registered values exactly. A prefix
                // match would let a caller append to a registered URI and redirect the code elsewhere.
                if (!allowedRedirectUris.includes(requestedRedirectUri)) {
                    await writeAuditLog(ctx.pool, {
                        tenantId: req.auth.tenantId,
                        actorUserId: req.auth.userId,
                        actorRole: req.auth.role,
                        eventType: "auth.oauth_authorize",
                        targetType: "oauth_client",
                        targetId: client.client_id,
                        status: "denied",
                        details: { reason: "redirect_uri_not_registered", requestedRedirectUri },
                    }).catch(() => undefined);
                    res.status(400).json({ error: "redirect_uri is not registered for this client" });
                    return;
                }
                redirectUri = requestedRedirectUri;
            }
            else {
                redirectUri = allowedRedirectUris[0] || "";
            }
            const allowedScopes = parseStringArray(client.allowed_scopes);
            // F0x: previously any requester-supplied scope string was accepted verbatim with no
            // check against the client's allowed_scopes, letting a caller mint a code/token for a
            // scope the client was never granted.
            const requestedScopes = requestedScope.split(/\s+/).filter(Boolean);
            if (requestedScopes.length > 0) {
                const disallowed = requestedScopes.filter((s) => !allowedScopes.includes(s));
                if (disallowed.length > 0) {
                    await writeAuditLog(ctx.pool, {
                        tenantId: req.auth.tenantId,
                        actorUserId: req.auth.userId,
                        actorRole: req.auth.role,
                        eventType: "auth.oauth_authorize",
                        targetType: "oauth_client",
                        targetId: client.client_id,
                        status: "denied",
                        details: { reason: "scope_not_allowed", requestedScope, disallowed },
                    }).catch(() => undefined);
                    res.status(400).json({ error: `Requested scope exceeds what is allowed for this client: ${disallowed.join(", ")}` });
                    return;
                }
            }
            const scope = requestedScopes.length > 0 ? requestedScopes.join(" ") : (allowedScopes.join(" ") || "read");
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
            // F0x: code_verifier was previously read from the request but never checked against
            // the code_challenge captured at /authorize, so PKCE provided no protection at all —
            // an intercepted authorization code could be redeemed with any verifier, or none.
            if (stored.codeChallenge) {
                const method = (stored.codeChallengeMethod || "S256").toUpperCase();
                const computed = method === "PLAIN"
                    ? codeVerifier
                    : crypto.createHash("sha256").update(codeVerifier).digest("base64url");
                if (!codeVerifier || computed !== stored.codeChallenge) {
                    await writeAuditLog(ctx.pool, {
                        tenantId: stored.tenantId,
                        actorUserId: stored.userId,
                        actorRole: stored.role,
                        eventType: "auth.oauth_token_exchange",
                        targetType: "oauth_client",
                        targetId: clientId || stored.clientId,
                        status: "denied",
                        details: { reason: "pkce_verification_failed" },
                    }).catch(() => undefined);
                    res.status(400).json({ error: "Invalid code_verifier" });
                    return;
                }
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
            // RFC 6749 §4.1.3: the token request must present the same client_id and redirect_uri
            // the code was issued to. Previously a caller-supplied value replaced the stored one with
            // no check, so a code issued to one client/redirect could be redeemed by another.
            if (clientId && clientId !== stored.clientId) {
                await rejectExchange("client_id_mismatch",
                    "client_id does not match the client the code was issued to");
                return;
            }
            if (redirectUri && redirectUri !== stored.redirectUri) {
                await rejectExchange("redirect_uri_mismatch",
                    "redirect_uri does not match the one used to obtain the code");
                return;
            }
            const effectiveClientId = stored.clientId;
            const effectiveRedirectUri = stored.redirectUri;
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
        // A caller may only request a recovery link for their own account. Only an
        // admin may name another account, and only one of the admin's own tenant.
        const requestedEmail = getStringParam(req, "email")?.trim() || "";
        const callerEmail = req.auth?.email || "";
        const isAdmin = req.auth?.role === "admin";
        if (!req.auth && requestedEmail) {
            // A signed-out user can ask for help, but never receives the link. The answer is the
            // same for every address, so it does not reveal whether an account exists.
            res.setHeader("Cache-Control", "no-store");
            await writeAuditLog(ctx.pool, {
                tenantId: null,
                actorUserId: null,
                actorRole: null,
                eventType: "auth.recover_link",
                targetType: "user",
                targetId: requestedEmail,
                status: "requested",
                details: { signedIn: false },
            }).catch(() => undefined);
            res.json({ ok: true, message: "If the account exists, its owner will receive recovery instructions." });
            return;
        }
        const namesAnotherAccount = Boolean(requestedEmail) && requestedEmail.toLowerCase() !== callerEmail.toLowerCase();
        // A failed lookup refuses the request.
        const adminMayName = namesAnotherAccount && isAdmin && await ctx.pool.query(
            "SELECT 1 FROM users WHERE lower(email) = lower($1) AND tenant_id = $2", [requestedEmail, req.auth!.tenantId])
            .then((result) => result.rows.length > 0, () => false);
        if (namesAnotherAccount && !adminMayName) {
            // This route no longer caches, so the denial itself is never shared across callers.
            res.setHeader("Cache-Control", "no-store");
            await writeAuditLog(ctx.pool, {
                tenantId: req.auth?.tenantId ?? null,
                actorUserId: req.auth?.userId ?? null,
                actorRole: req.auth?.role ?? null,
                eventType: "auth.recover_link",
                targetType: "user",
                targetId: requestedEmail,
                status: "denied",
                details: { reason: "target_email_mismatch" },
            }).catch(() => undefined);
            res.status(403).json({ error: "Cannot request a recovery link for another account" });
            return;
        }
        const email = requestedEmail || callerEmail;
        if (!email) {
            res.setHeader("Cache-Control", "no-store");
            res.status(400).json({ error: "email is required" });
            return;
        }
        const resetToken = crypto.randomBytes(24).toString("hex");
        const prefix = ctx.pack.routePrefix
            ? normalizeRoutePath(ctx.pack.routePrefix).replace(/\/+$/, "")
            : "";
        const defaultPort = ctx.pack.httpPortDefault || 8080;
        // The public reset origin comes from deployment configuration, never from a request
        // header: X-Forwarded-Host / Host are attacker-controllable and would poison the link.
        const canonicalOrigin = (ctx.config.canonicalBaseUrl || `http://127.0.0.1:${defaultPort}`)
            .replace(/\/+$/, "");
        const host = new URL(canonicalOrigin).host;
        const resetUrl = `${canonicalOrigin}${prefix}/reset-password?token=${resetToken}&email=${encodeURIComponent(email)}`;
        // A reset token is a bearer credential for the target account: it must never be
        // stored in a shared cache (proxy or browser), regardless of HTTP method.
        res.setHeader("Cache-Control", "no-store");
        await writeAuditLog(ctx.pool, {
            tenantId: req.auth?.tenantId ?? null,
            actorUserId: req.auth?.userId ?? null,
            actorRole: req.auth?.role ?? null,
            eventType: "auth.recover_link",
            targetType: "user",
            targetId: email,
            status: "ok",
            details: { host, onBehalfOfAnotherAccount: isAdmin && email.toLowerCase() !== callerEmail.toLowerCase() },
        }).catch(() => undefined);
        res.json({
            ok: true,
            email,
            resetUrl,
            expiresInMinutes: 30,
        });
    };
    const recoverLinkPath = normalizeRoutePath(ctx.pack.routes.recoverLink);
    // The handler decides what a signed-out, signed-in or admin caller may receive.
    router.get(recoverLinkPath, handleRecoverLink);
    router.post(recoverLinkPath, handleRecoverLink);
    return router;
}
