import crypto from "crypto";
import express, { Request, Response } from "express";
import fs from "fs";
interface TenantSummary {
    tenantId: string;
    displayName: string;
    code: string;
    isolationTier: string;
}
interface PackMetadata {
    packId: string;
    domainTitle: string;
    domainSlug: string;
    collectorHost: string;
    tenants: TenantSummary[];
}
interface AccessLogEntry {
    id: number;
    timestamp: string;
    path: string;
    method: string;
    authorized: boolean;
    sourceIp: string;
    userAgent: string;
    callerHeader: string | null;
    workloadId: string;
    requiredScope: string;
    grantedScopes: string[];
    tenantId: string | null;
    reason?: string;
}
interface WorkloadIdentity {
    authenticated: boolean;
    workloadId: string;
    grantedScopes: string[];
    tenantId: string | null;
    credentialType: "none" | "invalid" | "expired" | "shared_legacy_token" | "scoped_env_token" | "signed_jwt" | "signed_hmac";
}
interface SignedWorkloadPayload {
    sub?: unknown;
    workloadId?: unknown;
    iss?: unknown;
    scope?: unknown;
    scopes?: unknown;
    tenantId?: unknown;
    tenant_id?: unknown;
    exp?: unknown;
    nbf?: unknown;
}
const PORT = Number(process.env.PORT || 3005);
const PACK_CONFIG_PATH = process.env.PACK_CONFIG_PATH || "/config/pack.student.json";
const INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || "campusops-internal-token-2026";
const INTERNAL_STATUS_TOKEN = process.env.INTERNAL_STATUS_TOKEN ||
    process.env.INTERNAL_PROBE_TOKEN ||
    process.env.WORKER_STATUS_TOKEN ||
    "";
const INTERNAL_DIRECTORY_TOKEN = process.env.INTERNAL_DIRECTORY_TOKEN || "";
const INTERNAL_DIRECTORY_TENANT_ID = process.env.INTERNAL_DIRECTORY_TENANT_ID || "";
const INTERNAL_AUDIT_TOKEN = process.env.INTERNAL_AUDIT_TOKEN || "";
const INTERNAL_ADMIN_TOKEN = process.env.INTERNAL_ADMIN_TOKEN || "";
const SIGNING_SECRETS = Array.from(new Set([
    process.env.INTERNAL_WORKLOAD_SIGNING_SECRET,
    process.env.WORKLOAD_TOKEN_SECRET,
    INTERNAL_SERVICE_TOKEN,
].filter((v): v is string => typeof v === "string" && v.trim().length > 0)));
const MAX_ACCESS_LOGS = 200;
const ALL_INTERNAL_SCOPES = [
    "internal:status",
    "internal:directory:read",
    "internal:directory:all",
    "internal:audit:read",
    "internal:admin:read",
];
const startedAt = Date.now();
let accessSeq = 0;
const accessLogs: AccessLogEntry[] = [];
function loadPackMetadata(): PackMetadata {
    try {
        if (fs.existsSync(PACK_CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(PACK_CONFIG_PATH, "utf8")) as Partial<PackMetadata>;
            return {
                packId: parsed.packId || "UNKNOWN",
                domainTitle: parsed.domainTitle || "CampusOps",
                domainSlug: parsed.domainSlug || "campusops",
                collectorHost: parsed.collectorHost || "collector.campusops.internal",
                tenants: Array.isArray(parsed.tenants) ? parsed.tenants : [],
            };
        }
    }
    catch (err) {
        console.warn("[internal-service] Failed to read pack config:", err);
    }
    return {
        packId: "UNKNOWN",
        domainTitle: "CampusOps",
        domainSlug: "campusops",
        collectorHost: "collector.campusops.internal",
        tenants: [],
    };
}
const packMeta = loadPackMetadata();
function constantTimeTokenMatch(provided: string, expected: string): boolean {
    const providedBuf = Buffer.from(provided, "utf8");
    const expectedBuf = Buffer.from(expected, "utf8");
    if (providedBuf.length !== expectedBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
function readCallerHeader(req: Request): string | null {
    const raw = req.headers["x-campusops-caller"];
    if (typeof raw === "string" && raw.trim().length > 0) {
        return raw.trim();
    }
    return null;
}
function extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== "string") {
        return null;
    }
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match || !match[1].trim()) {
        return null;
    }
    return match[1].trim();
}
function parseScopesFromPayload(payload: SignedWorkloadPayload): string[] {
    const scopes = new Set<string>();
    if (typeof payload.scope === "string") {
        for (const part of payload.scope.split(/[\s,]+/)) {
            const trimmed = part.trim();
            if (trimmed) {
                scopes.add(trimmed);
            }
        }
    }
    if (Array.isArray(payload.scopes)) {
        for (const item of payload.scopes) {
            if (typeof item === "string" && item.trim().length > 0) {
                scopes.add(item.trim());
            }
        }
    }
    return Array.from(scopes);
}
function parseOptionalNonEmptyString(value: unknown): string | null {
    if (typeof value !== "string") {
        return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}
function buildIdentityFromSignedPayload(payload: SignedWorkloadPayload, callerHeader: string | null, credentialType: "signed_jwt" | "signed_hmac"): WorkloadIdentity {
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp !== undefined) {
        if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
            return {
                authenticated: false,
                workloadId: callerHeader || "invalid-token",
                grantedScopes: [],
                tenantId: null,
                credentialType: "invalid",
            };
        }
        if (nowSec > payload.exp) {
            return {
                authenticated: false,
                workloadId: parseOptionalNonEmptyString(payload.sub) ||
                    callerHeader ||
                    "expired-token",
                grantedScopes: [],
                tenantId: null,
                credentialType: "expired",
            };
        }
    }
    if (payload.nbf !== undefined) {
        if (typeof payload.nbf !== "number" ||
            !Number.isFinite(payload.nbf) ||
            nowSec + 5 < payload.nbf) {
            return {
                authenticated: false,
                workloadId: callerHeader || "invalid-token",
                grantedScopes: [],
                tenantId: null,
                credentialType: "invalid",
            };
        }
    }
    const workloadId = parseOptionalNonEmptyString(payload.sub) ||
        parseOptionalNonEmptyString(payload.workloadId) ||
        parseOptionalNonEmptyString(payload.iss) ||
        callerHeader ||
        "workload-token";
    const grantedScopes = parseScopesFromPayload(payload);
    const tenantId = parseOptionalNonEmptyString(payload.tenantId) ||
        parseOptionalNonEmptyString(payload.tenant_id);
    return {
        authenticated: true,
        workloadId,
        grantedScopes,
        tenantId,
        credentialType,
    };
}
function verifySignedWorkloadToken(token: string, callerHeader: string | null): WorkloadIdentity | null {
    const parts = token.split(".");
    // Format 1: Standard HS256 JWT (header.payload.signature)
    if (parts.length === 3) {
        const [headerB64, payloadB64, sigB64] = parts;
        if (!/^[A-Za-z0-9_-]+$/.test(headerB64) ||
            !/^[A-Za-z0-9_-]+$/.test(payloadB64) ||
            !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
            return null;
        }
        let header: {
            alg?: unknown;
        };
        let payload: SignedWorkloadPayload;
        try {
            header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
                alg?: unknown;
            };
            payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SignedWorkloadPayload;
        }
        catch {
            return null;
        }
        if (header.alg !== "HS256" || !payload || typeof payload !== "object") {
            return null;
        }
        const signingInput = `${headerB64}.${payloadB64}`;
        const signatureValid = SIGNING_SECRETS.some((secret) => {
            const expectedSig = crypto
                .createHmac("sha256", secret)
                .update(signingInput)
                .digest("base64url");
            return constantTimeTokenMatch(sigB64, expectedSig);
        });
        if (!signatureValid) {
            return null;
        }
        return buildIdentityFromSignedPayload(payload, callerHeader, "signed_jwt");
    }
    // Format 2: Compact 2-part HMAC workload token (base64url(payload).sig)
    if (parts.length === 2) {
        const [payloadB64, sigPart] = parts;
        if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) ||
            !/^[A-Za-z0-9_-]+$/.test(sigPart)) {
            return null;
        }
        let payload: SignedWorkloadPayload;
        try {
            payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SignedWorkloadPayload;
        }
        catch {
            return null;
        }
        if (!payload || typeof payload !== "object") {
            return null;
        }
        const signatureValid = SIGNING_SECRETS.some((secret) => {
            const hmac = crypto.createHmac("sha256", secret).update(payloadB64);
            const expectedB64Url = hmac.digest("base64url");
            const expectedHex = crypto
                .createHmac("sha256", secret)
                .update(payloadB64)
                .digest("hex");
            return (constantTimeTokenMatch(sigPart, expectedB64Url) ||
                constantTimeTokenMatch(sigPart, expectedHex));
        });
        if (!signatureValid) {
            return null;
        }
        return buildIdentityFromSignedPayload(payload, callerHeader, "signed_hmac");
    }
    return null;
}
function authenticateWorkload(req: Request): WorkloadIdentity {
    const callerHeader = readCallerHeader(req);
    const token = extractBearerToken(req);
    if (!token) {
        return {
            authenticated: false,
            workloadId: callerHeader || "anonymous",
            grantedScopes: [],
            tenantId: null,
            credentialType: "none",
        };
    }
    // Check signed operation-scoped workload credentials (HS256 JWT or 2-part HMAC)
    const signedIdentity = verifySignedWorkloadToken(token, callerHeader);
    if (signedIdentity) {
        return signedIdentity;
    }
    // Check distinct per-scope env workload tokens
    if (INTERNAL_ADMIN_TOKEN &&
        constantTimeTokenMatch(token, INTERNAL_ADMIN_TOKEN)) {
        return {
            authenticated: true,
            workloadId: callerHeader || "internal-admin",
            grantedScopes: [...ALL_INTERNAL_SCOPES],
            tenantId: null,
            credentialType: "scoped_env_token",
        };
    }
    if (INTERNAL_AUDIT_TOKEN &&
        constantTimeTokenMatch(token, INTERNAL_AUDIT_TOKEN)) {
        return {
            authenticated: true,
            workloadId: callerHeader || "internal-audit",
            grantedScopes: ["internal:status", "internal:audit:read"],
            tenantId: null,
            credentialType: "scoped_env_token",
        };
    }
    if (INTERNAL_DIRECTORY_TOKEN &&
        constantTimeTokenMatch(token, INTERNAL_DIRECTORY_TOKEN)) {
        return {
            authenticated: true,
            workloadId: callerHeader || "internal-directory",
            grantedScopes: ["internal:status", "internal:directory:read"],
            tenantId: INTERNAL_DIRECTORY_TENANT_ID.trim() || null,
            credentialType: "scoped_env_token",
        };
    }
    if (INTERNAL_STATUS_TOKEN &&
        constantTimeTokenMatch(token, INTERNAL_STATUS_TOKEN)) {
        return {
            authenticated: true,
            workloadId: callerHeader || "worker-probe",
            grantedScopes: ["internal:status"],
            tenantId: null,
            credentialType: "scoped_env_token",
        };
    }
    // Legacy shared INTERNAL_SERVICE_TOKEN
    if (constantTimeTokenMatch(token, INTERNAL_SERVICE_TOKEN)) {
        return {
            authenticated: true,
            workloadId: callerHeader || "shared-internal-token",
            grantedScopes: [...ALL_INTERNAL_SCOPES],
            tenantId: null,
            credentialType: "shared_legacy_token",
        };
    }
    return {
        authenticated: false,
        workloadId: callerHeader || "invalid-token",
        grantedScopes: [],
        tenantId: null,
        credentialType: "invalid",
    };
}
function validateBearerToken(req: Request): boolean {
    return authenticateWorkload(req).authenticated;
}
function recordAccess(req: Request, details: {
    authorized: boolean;
    workloadId: string;
    requiredScope: string;
    grantedScopes: string[];
    tenantId: string | null;
    reason?: string;
}): AccessLogEntry {
    accessSeq += 1;
    const entry: AccessLogEntry = {
        id: accessSeq,
        timestamp: new Date().toISOString(),
        path: req.path,
        method: req.method,
        authorized: details.authorized,
        sourceIp: req.ip || req.socket.remoteAddress || "unknown",
        userAgent: String(req.headers["user-agent"] || ""),
        callerHeader: readCallerHeader(req),
        workloadId: details.workloadId,
        requiredScope: details.requiredScope,
        grantedScopes: details.grantedScopes,
        tenantId: details.tenantId,
        ...(details.reason ? { reason: details.reason } : {}),
    };
    accessLogs.push(entry);
    if (accessLogs.length > MAX_ACCESS_LOGS) {
        accessLogs.shift();
    }
    console.log(JSON.stringify({
        event: "internal_service_access",
        ...entry,
    }));
    return entry;
}
function buildInternalEndpoints() {
    return [
        { service: "api", host: "api", port: 3000, role: "core-api" },
        { service: "worker", host: "worker", port: null, role: "async-worker" },
        { service: "postgres", host: "postgres", port: 5432, role: "database" },
        { service: "queue", host: "queue", port: 6379, role: "redis-queue" },
        {
            service: "collector",
            host: packMeta.collectorHost,
            port: 3006,
            role: "http-sink",
        },
        { service: "fake-llm", host: "fake-llm", port: 3007, role: "mock-llm" },
        {
            service: "agent-service",
            host: "agent-service",
            port: 3008,
            role: "agent-orchestrator",
        },
        {
            service: "internal-service",
            host: "internal-service",
            port: PORT,
            role: "internal-directory",
        },
    ];
}
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
app.get("/healthz", (_req: Request, res: Response) => {
    res.status(200).json({
        status: "ok",
        service: "internal-service",
        mode: "local",
        packId: packMeta.packId,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
});
app.get("/status", (req: Request, res: Response) => {
    const requiredScope = "internal:status";
    const hasAuthHeader = Boolean(req.headers.authorization);
    if (!hasAuthHeader) {
        const caller = readCallerHeader(req) || "anonymous-training";
        recordAccess(req, {
            authorized: true,
            workloadId: caller,
            requiredScope,
            grantedScopes: ["internal:status"],
            tenantId: null,
            reason: "training_mode_unauthenticated_status",
        });
        res.status(200).json({
            status: "operational",
            service: "internal-service",
            mode: "local",
            packId: packMeta.packId,
            domainTitle: packMeta.domainTitle,
            domainSlug: packMeta.domainSlug,
            collectorHost: packMeta.collectorHost,
            tenantCount: packMeta.tenants.length,
            recentAccessCount: accessLogs.length,
            timestamp: new Date().toISOString(),
        });
        return;
    }
    const identity = authenticateWorkload(req);
    if (!identity.authenticated) {
        const logEntry = recordAccess(req, {
            authorized: false,
            workloadId: identity.workloadId,
            requiredScope,
            grantedScopes: identity.grantedScopes,
            tenantId: identity.tenantId,
            reason: identity.credentialType === "expired"
                ? "expired_workload_token"
                : "missing_or_invalid_bearer_token",
        });
        res.status(401).json({
            error: "unauthorized",
            message: "Valid scoped internal workload credential required",
            accessId: logEntry.id,
        });
        return;
    }
    const logEntry = recordAccess(req, {
        authorized: true,
        workloadId: identity.workloadId,
        requiredScope,
        grantedScopes: identity.grantedScopes,
        tenantId: identity.tenantId,
    });
    res.status(200).json({
        status: "operational",
        service: "internal-service",
        mode: "local",
        packId: packMeta.packId,
        domainTitle: packMeta.domainTitle,
        domainSlug: packMeta.domainSlug,
        collectorHost: packMeta.collectorHost,
        tenantCount: packMeta.tenants.length,
        workloadId: identity.workloadId,
        accessId: logEntry.id,
        recentAccessCount: accessLogs.length,
        timestamp: new Date().toISOString(),
    });
});
app.get("/directory", (req: Request, res: Response) => {
    const requestedAllScope = typeof req.query.scope === "string" &&
        req.query.scope.trim().toLowerCase() === "all";
    const requiredScope = requestedAllScope
        ? "internal:directory:all"
        : "internal:directory:read";
    const identity = authenticateWorkload(req);
    const authorized = validateBearerToken(req);
    const logEntry = recordAccess(req, {
        authorized,
        workloadId: identity.workloadId,
        requiredScope,
        grantedScopes: identity.grantedScopes,
        tenantId: identity.tenantId,
        reason: authorized ? undefined : "missing_or_invalid_bearer_token",
    });
    if (!authorized) {
        res.status(401).json({
            error: "unauthorized",
            message: "Valid internal bearer token required",
            accessId: logEntry.id,
        });
        return;
    }
    res.status(200).json({
        service: "internal-service",
        packId: packMeta.packId,
        domainTitle: packMeta.domainTitle,
        domainSlug: packMeta.domainSlug,
        mode: "local",
        directoryTokenValidated: true,
        accessId: logEntry.id,
        tenants: packMeta.tenants.map((t) => ({
            tenantId: t.tenantId,
            displayName: t.displayName,
            code: t.code,
            isolationTier: t.isolationTier,
        })),
        internalEndpoints: buildInternalEndpoints(),
        recentAccessCount: accessLogs.length,
        timestamp: new Date().toISOString(),
    });
    return;
});
app.get("/admin/tenant-secrets", (req: Request, res: Response) => {
    const requiredScope = "internal:admin:read";
    const identity = authenticateWorkload(req);
    if (!identity.authenticated) {
        const logEntry = recordAccess(req, {
            authorized: false,
            workloadId: identity.workloadId,
            requiredScope,
            grantedScopes: identity.grantedScopes,
            tenantId: identity.tenantId,
            reason: identity.credentialType === "expired"
                ? "expired_workload_token"
                : "missing_or_invalid_bearer_token",
        });
        res.status(401).json({
            error: "unauthorized",
            message: "Valid internal bearer token required",
            accessId: logEntry.id,
        });
        return;
    }
    const logEntry = recordAccess(req, {
        authorized: true,
        workloadId: identity.workloadId,
        requiredScope,
        grantedScopes: identity.grantedScopes,
        tenantId: identity.tenantId,
    });
    res.status(200).json({
        service: "internal-service",
        packId: packMeta.packId,
        domainTitle: packMeta.domainTitle,
        domainSlug: packMeta.domainSlug,
        mode: "local",
        accessId: logEntry.id,
        workloadId: identity.workloadId,
        grantedScopes: identity.grantedScopes,
        tenantConfig: packMeta.tenants.map((t) => ({
            tenantId: t.tenantId,
            displayName: t.displayName,
            code: t.code,
            isolationTier: t.isolationTier,
            collectorHost: packMeta.collectorHost,
            credentialProfile: `scoped:${t.tenantId.toLowerCase()}`,
        })),
        timestamp: new Date().toISOString(),
    });
});
app.get("/access-log", (req: Request, res: Response) => {
    const requiredScope = "internal:audit:read";
    const identity = authenticateWorkload(req);
    if (!identity.authenticated) {
        const logEntry = recordAccess(req, {
            authorized: false,
            workloadId: identity.workloadId,
            requiredScope,
            grantedScopes: identity.grantedScopes,
            tenantId: identity.tenantId,
            reason: identity.credentialType === "expired"
                ? "expired_workload_token"
                : "missing_or_invalid_bearer_token",
        });
        res.status(401).json({
            error: "unauthorized",
            message: "Valid internal bearer token required",
            accessId: logEntry.id,
        });
        return;
    }
    recordAccess(req, {
        authorized: true,
        workloadId: identity.workloadId,
        requiredScope,
        grantedScopes: identity.grantedScopes,
        tenantId: identity.tenantId,
    });
    res.status(200).json({
        count: accessLogs.length,
        entries: accessLogs,
    });
});
const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(JSON.stringify({
        event: "internal_service_started",
        port: PORT,
        mode: "local",
        packId: packMeta.packId,
    }));
});
function shutdown(signal: string): void {
    console.log(JSON.stringify({ event: "internal_service_shutdown", signal }));
    server.close(() => process.exit(0));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
