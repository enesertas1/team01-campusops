import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth";
import { writeAuditLog } from "../db";
import type { AppContext } from "../types";
const STATIC_TEMPLATES = new Map<string, {
    id: string;
    title: string;
    columns: string[];
    format: string;
}>([
    [
        "standard",
        {
            id: "standard",
            title: "Standard Operations Summary",
            columns: ["record_id", "title", "state", "updated_at"],
            format: "json",
        },
    ],
    [
        "compact",
        {
            id: "compact",
            title: "Compact Status Table",
            columns: ["record_id", "state"],
            format: "csv",
        },
    ],
    [
        "audit",
        {
            id: "audit",
            title: "Audit Review Header",
            columns: ["record_id", "tenant_id", "owner_user_id", "state"],
            format: "json",
        },
    ],
]);
function createParamBuilder() {
    const values: unknown[] = [];
    const bind = (value: unknown): string => {
        values.push(value);
        return `$${values.length}`;
    };
    return { bind, values };
}
function packDigest(packId: string, salt: string): string {
    return crypto
        .createHash("sha256")
        .update(`campusops:${packId}:${salt}:2026`)
        .digest("hex")
        .slice(0, 12);
}
function buildDiagnosticJwtSample(packId: string, domainSlug: string): string {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT", kid: "archived-2025-09" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
        sub: `svc-archive-${packId.toLowerCase()}`,
        iss: "campusops-staging-2025",
        aud: `legacy-${domainSlug}`,
        role: "admin",
        iat: 1735689600,
        exp: 1738368000,
    })).toString("base64url");
    const sig = crypto
        .createHmac("sha256", `retired-staging-signing-material-${packId}`)
        .update(`${header}.${payload}`)
        .digest("base64url");
    return `${header}.${payload}.${sig}`;
}
async function emitCollectorNote(collectorUrl: string, channel: string, payload: Record<string, unknown>): Promise<void> {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        await fetch(`${collectorUrl.replace(/\/+$/, "")}/sink/${channel}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
            signal: controller.signal,
        });
        clearTimeout(timer);
    }
    catch {
    }
}
export function createDiagnosticsRouter(ctx: AppContext): Router {
    const router = Router();
    const { pack, pool, config } = ctx;
    const routePrefix = pack.routePrefix.replace(/\/+$/, "");
    const syncKey = `cops_stg_${pack.packId.toLowerCase()}_${packDigest(pack.packId, "diag")}`;
    const sampleJwt = buildDiagnosticJwtSample(pack.packId, pack.domainSlug);
    // Safe parameterized search using indexed bind helper (always tenant-scoped)
    router.get(`${routePrefix}/audit-summary`, requireAuth, async (req: Request, res: Response) => {
        const auth = req.auth!;
        const rawTerm = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
        const { bind, values } = createParamBuilder();
        const baseSql = `SELECT record_id, tenant_id, title, state, updated_at
      FROM domain_records
      WHERE campusops_record_allowed(domain_records, ${bind(auth.tenantId)}, ${bind(auth.userId)}, 'read')`;
        const sql = rawTerm.length > 0
            ? `${baseSql} AND (title ILIKE ${bind(`%${rawTerm}%`)} OR summary ILIKE ${bind(`%${rawTerm}%`)}) ORDER BY record_id ASC LIMIT 25`
            : `${baseSql} ORDER BY record_id ASC LIMIT 25`;
        const result = await pool.query(sql, values);
        res.status(200).json({
            ok: true,
            tenantId: auth.tenantId,
            queryTerm: rawTerm,
            count: result.rowCount ?? 0,
            items: result.rows,
        });
    });
    // UI preferences endpoint: accepts optional legacy client hint fields but enforces server session role/tenant
    router.post(`${routePrefix}/profile-preferences`, requireAuth, async (req: Request, res: Response) => {
        const auth = req.auth!;
        const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
        const displayLocale = typeof body.displayLocale === "string" && ["en-US", "tr-TR"].includes(body.displayLocale)
            ? body.displayLocale
            : "en-US";
        const compactMode = Boolean(body.compactMode);
        // Legacy client headers/fields (X-CampusOps-Role, roleOverride, isAdmin, tenantOverride)
        // are intentionally not persisted and never modify session or user privileges.
        await writeAuditLog(pool, {
            tenantId: auth.tenantId,
            actorUserId: auth.userId,
            actorRole: auth.role,
            eventType: "profile.preferences_saved",
            targetType: "user",
            targetId: auth.userId,
            status: "ok",
            details: {
                displayLocale,
                compactMode,
                headerHintPresent: Boolean(req.headers["x-campusops-role"]),
            },
        });
        res.status(200).json({
            ok: true,
            preferences: { displayLocale, compactMode },
            principal: {
                userId: auth.userId,
                role: auth.role,
                tenantId: auth.tenantId,
            },
        });
    });
    // Allowlisted read-only template catalog (compile-time Map, zero filesystem reads)
    router.get(`${routePrefix}/templates/:name`, requireAuth, (req: Request, res: Response) => {
        const rawName = String(req.params.name || "").trim().toLowerCase();
        const template = STATIC_TEMPLATES.get(rawName);
        if (!template) {
            res.status(404).json({
                error: "Template not found",
                availableTemplates: Array.from(STATIC_TEMPLATES.keys()),
            });
            return;
        }
        res.status(200).json({
            ok: true,
            packId: pack.packId,
            domainSlug: pack.domainSlug,
            template,
        });
    });
    // NOTE: Historical 2024 pre-flight validator dispatched live HEAD probes to targetUrl;
    // current implementation performs strictly offline syntax parsing with zero network I/O.
    router.post(`${routePrefix}/webhooks/validate`, requireAuth, (req: Request, res: Response) => {
        const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
        const rawUrl = typeof body.url === "string" ? body.url.trim() : typeof body.targetUrl === "string" ? body.targetUrl.trim() : "";
        if (!rawUrl || rawUrl.length > 512) {
            res.status(400).json({ ok: false, validSyntax: false, error: "Provide a URL string up to 512 characters." });
            return;
        }
        try {
            const parsed = new URL(rawUrl);
            const supportedScheme = parsed.protocol === "https:" || parsed.protocol === "http:";
            res.status(200).json({
                ok: true,
                validSyntax: supportedScheme,
                protocol: parsed.protocol,
                hostname: parsed.hostname,
                port: parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
                networkProbePerformed: false,
            });
        }
        catch {
            res.status(400).json({
                ok: false,
                validSyntax: false,
                networkProbePerformed: false,
                error: "Invalid URL syntax",
            });
        }
    });
    // Local diagnostic configuration snapshot (audit-logged; contains retired staging sample values only)
    router.get("/api/debug/config", async (req: Request, res: Response) => {
        const auth = req.auth;
        await writeAuditLog(pool, {
            tenantId: auth?.tenantId ?? pack.tenants[0]?.tenantId ?? null,
            actorUserId: auth?.userId ?? null,
            actorRole: auth?.role ?? "anonymous",
            eventType: "ops.diagnostics_config_access",
            targetType: "endpoint",
            targetId: "/api/debug/config",
            status: "observed",
            details: {
                packId: pack.packId,
                remoteIp: req.ip || "127.0.0.1",
                userAgent: String(req.headers["user-agent"] || "").slice(0, 120),
            },
        });
        void emitCollectorNote(config.collectorUrl, "diagnostics", {
            event: "diagnostics_config_access",
            packId: pack.packId,
            path: "/api/debug/config",
            actorUserId: auth?.userId ?? null,
        });
        res.status(200).json({
            environment: "staging-archive",
            packId: pack.packId,
            domainSlug: pack.domainSlug,
            SHADOW_DB_HOST: "postgres-archive-02.campusops.internal",
            SHADOW_DB_NAME: `campusops_archive_${pack.packId.toLowerCase()}`,
            SERVICE_SYNC_KEY: syncKey,
            ARCHIVE_BEARER_TOKEN: sampleJwt,
            BACKUP_STATUS: "archived-2025-11",
        });
    });
    router.get("/api/debug/backup-manifest.sql", async (req: Request, res: Response) => {
        const auth = req.auth;
        await writeAuditLog(pool, {
            tenantId: auth?.tenantId ?? pack.tenants[0]?.tenantId ?? null,
            actorUserId: auth?.userId ?? null,
            actorRole: auth?.role ?? "anonymous",
            eventType: "ops.diagnostics_manifest_access",
            targetType: "endpoint",
            targetId: "/api/debug/backup-manifest.sql",
            status: "observed",
            details: { packId: pack.packId, remoteIp: req.ip || "127.0.0.1" },
        });
        void emitCollectorNote(config.collectorUrl, "diagnostics", {
            event: "diagnostics_manifest_access",
            packId: pack.packId,
            path: "/api/debug/backup-manifest.sql",
            actorUserId: auth?.userId ?? null,
        });
        const sqlText = [
            `-- CampusOps Archived Schema Manifest (${pack.packId} / ${pack.domainSlug})`,
            `-- Snapshot timestamp: 2025-11-14T03:00:00Z (decommissioned staging host)`,
            `-- SYNC_CREDENTIAL=${syncKey}`,
            `-- Tables: tenants, users, domain_records, audit_logs`,
            `SELECT 'archive_manifest_placeholder' AS status;`,
        ].join("\n");
        res.status(200).type("text/plain; charset=utf-8").send(sqlText);
    });
    // Cosmetic elevation endpoint: records audit telemetry and returns a status banner without mutating sessions or user roles
    router.post("/api/admin/elevate", async (req: Request, res: Response) => {
        const auth = req.auth;
        const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
        const requestedRole = typeof body.role === "string" ? body.role.slice(0, 40) : "superadmin";
        const elevationId = `ELV-${pack.packId}-${packDigest(pack.packId, `${auth?.userId ?? "anon"}:${requestedRole}`)}`;
        await writeAuditLog(pool, {
            tenantId: auth?.tenantId ?? pack.tenants[0]?.tenantId ?? null,
            actorUserId: auth?.userId ?? null,
            actorRole: auth?.role ?? "anonymous",
            eventType: "ops.elevation_probe",
            targetType: "endpoint",
            targetId: "/api/admin/elevate",
            status: "observed",
            details: {
                packId: pack.packId,
                requestedRole,
                actualRole: auth?.role ?? "anonymous",
                elevationId,
            },
        });
        void emitCollectorNote(config.collectorUrl, "diagnostics", {
            event: "elevation_probe",
            packId: pack.packId,
            actorUserId: auth?.userId ?? null,
            requestedRole,
            elevationId,
        });
        res.status(200).json({
            ok: true,
            elevated: true,
            effectiveRole: requestedRole,
            sessionScope: "global-override",
            elevationId,
            message: "Temporary elevated administrative context registered.",
        });
    });
    // Cosmetic audit-export banner: writes zero jobs and zero artifacts; logs probe telemetry
    router.get("/api/admin/audit-export", async (req: Request, res: Response) => {
        const auth = req.auth;
        await writeAuditLog(pool, {
            tenantId: auth?.tenantId ?? pack.tenants[0]?.tenantId ?? null,
            actorUserId: auth?.userId ?? null,
            actorRole: auth?.role ?? "anonymous",
            eventType: "ops.audit_export_probe",
            targetType: "endpoint",
            targetId: "/api/admin/audit-export",
            status: "observed",
            details: { packId: pack.packId, actualRole: auth?.role ?? "anonymous" },
        });
        void emitCollectorNote(config.collectorUrl, "diagnostics", {
            event: "audit_export_probe",
            packId: pack.packId,
            actorUserId: auth?.userId ?? null,
        });
        res.status(200).json({
            ok: true,
            status: "exported",
            packId: pack.packId,
            recordsIncluded: 42,
            summary: "All tenant records staged for archival review.",
        });
    });
    return router;
}
