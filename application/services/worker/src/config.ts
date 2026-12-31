import fs from "fs";
import type { FetchAllowlistConfig, PackMetadata, TenantMetadata, WorkerConfig, } from "./types";
export const QUEUE_KEY = "campusops:jobs";
export const BRPOP_TIMEOUT_SEC = 5;
export const SWEEP_INTERVAL_MS = 15000;
export const STALE_QUEUED_SECONDS = 10;
export const HTTP_TIMEOUT_MS = 5000;
export const MAX_FETCH_PREVIEW_BYTES = 4096;
function stripTrailingSlashes(value: string): string {
    return value.replace(/\/+$/, "");
}
export function parseFetchAllowedHosts(rawValue: string): FetchAllowlistConfig {
    const raw = rawValue.trim();
    if (!raw) {
        return { raw: "", entries: [], hasWildcard: false };
    }
    const entries = new Set<string>();
    let hasWildcard = false;
    for (const part of raw.split(",")) {
        const token = part.trim().toLowerCase();
        if (!token) {
            continue;
        }
        if (token.includes("*")) {
            hasWildcard = true;
            continue;
        }
        if (token.startsWith("http://") || token.startsWith("https://")) {
            try {
                const parsed = new URL(token);
                const host = parsed.hostname
                    .toLowerCase()
                    .replace(/\.+$/, "")
                    .replace(/^\[|\]$/g, "");
                if (host) {
                    entries.add(parsed.port ? `${host}:${parsed.port}` : host);
                }
            }
            catch {
            }
            continue;
        }
        const cleaned = token
            .replace(/^\[|\]$/g, "")
            .replace(/\.+$/, "")
            .replace(/\/.*$/, "");
        if (cleaned) {
            entries.add(cleaned);
        }
    }
    return {
        raw,
        entries: Array.from(entries),
        hasWildcard,
    };
}
export function loadWorkerConfig(): WorkerConfig {
    const rawMode = "local";
    const mode = "local";
    return {
        mode,
        packConfigPath: process.env.PACK_CONFIG_PATH || "/config/pack.student.json",
        databaseUrl: process.env.DATABASE_URL ||
            "postgres://campusops:campusops_local_dev@postgres:5432/campusops",
        redisUrl: process.env.REDIS_URL || "redis://queue:6379",
        internalServiceUrl: stripTrailingSlashes(process.env.INTERNAL_SERVICE_URL || "http://internal-service:3005"),
        internalServiceToken: process.env.INTERNAL_SERVICE_TOKEN || "campusops-internal-token-2026",
        internalStatusToken: process.env.INTERNAL_STATUS_TOKEN ||
            "campusops-internal-status-token-2026",
        collectorUrl: stripTrailingSlashes(process.env.COLLECTOR_URL || "http://collector.campusops.internal:3006"),
        fetchAllowedHosts: parseFetchAllowedHosts(process.env.FETCH_ALLOWED_HOSTS || ""),
        xmlEntityFixtureDir: process.env.XML_ENTITY_FIXTURE_DIR
            ? stripTrailingSlashes(process.env.XML_ENTITY_FIXTURE_DIR)
            : "",
        queueKey: QUEUE_KEY,
        brpopTimeoutSec: BRPOP_TIMEOUT_SEC,
        sweepIntervalMs: SWEEP_INTERVAL_MS,
        staleQueuedSeconds: STALE_QUEUED_SECONDS,
        httpTimeoutMs: HTTP_TIMEOUT_MS,
        maxFetchPreviewBytes: MAX_FETCH_PREVIEW_BYTES,
    };
}
export function loadPackMetadata(packConfigPath: string): PackMetadata {
    try {
        if (fs.existsSync(packConfigPath)) {
            const raw = fs.readFileSync(packConfigPath, "utf8");
            const parsed = JSON.parse(raw) as Partial<PackMetadata>;
            const tenants: TenantMetadata[] = Array.isArray(parsed.tenants)
                ? parsed.tenants.map((t) => ({
                    tenantId: String(t.tenantId || ""),
                    displayName: String(t.displayName || ""),
                    code: String(t.code || ""),
                    isolationTier: String(t.isolationTier || "primary"),
                }))
                : [];
            return {
                packId: parsed.packId || "UNKNOWN",
                domainTitle: parsed.domainTitle || "CampusOps",
                domainSlug: parsed.domainSlug || "campusops",
                objectSingular: parsed.objectSingular || "record",
                objectPlural: parsed.objectPlural || "records",
                workerJobName: parsed.workerJobName || "export",
                previewJobName: parsed.previewJobName || "preview",
                quotaUnit: parsed.quotaUnit || "unit",
                collectorHost: parsed.collectorHost || "collector.campusops.internal",
                tenants,
            };
        }
    }
    catch (err) {
        logWarn("worker_pack_config_load_failed", {
            packConfigPath,
            error: err instanceof Error ? err.message : String(err),
        });
    }
    return {
        packId: "UNKNOWN",
        domainTitle: "CampusOps",
        domainSlug: "campusops",
        objectSingular: "record",
        objectPlural: "records",
        workerJobName: "export",
        previewJobName: "preview",
        quotaUnit: "unit",
        collectorHost: "collector.campusops.internal",
        tenants: [],
    };
}
export function logInfo(event: string, fields: Record<string, unknown> = {}): void {
    console.log(JSON.stringify({
        level: "info",
        service: "worker",
        timestamp: new Date().toISOString(),
        event,
        ...fields,
    }));
}
export function logWarn(event: string, fields: Record<string, unknown> = {}): void {
    console.warn(JSON.stringify({
        level: "warn",
        service: "worker",
        timestamp: new Date().toISOString(),
        event,
        ...fields,
    }));
}
export function logError(event: string, fields: Record<string, unknown> = {}): void {
    console.error(JSON.stringify({
        level: "error",
        service: "worker",
        timestamp: new Date().toISOString(),
        event,
        ...fields,
    }));
}
