import fs from "node:fs";
import type { ApiConfig, CampusOpsMode, StudentPackConfig } from "./types";
function parsePort(raw: string | undefined, fallback: number): number {
    if (!raw) {
        return fallback;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
    const mode: CampusOpsMode = "local";
    const canonicalBaseUrl = env.CANONICAL_BASE_URL?.trim() || undefined;
    return {
        port: parsePort(env.PORT, 3000),
        mode: "local",
        campusopsMode: "local",
        canonicalBaseUrl,
        fetchAllowedHosts: (env.FETCH_ALLOWED_HOSTS || "")
            .split(",").map((host) => host.trim().toLowerCase()).filter(Boolean),
        packConfigPath: env.PACK_CONFIG_PATH || "/config/pack.student.json",
        databaseUrl: env.DATABASE_URL || "postgresql://campusops:campusops@db:5432/campusops",
        redisUrl: env.REDIS_URL || "redis://queue:6379",
        internalServiceUrl: env.INTERNAL_SERVICE_URL || "http://internal-service:3005",
        collectorUrl: env.COLLECTOR_URL || "http://collector.campusops.internal:3006",
        fakeLlmUrl: env.FAKE_LLM_URL || "http://fake-llm:3007",
        agentServiceUrl: env.AGENT_SERVICE_URL || "http://agent-service:3008",
        jwtSecret: env.JWT_SECRET || "campusops-local-jwt-secret-2026",
        sessionSecret: env.SESSION_SECRET || "campusops-local-session-secret-2026",
    };
}
export function loadPackConfig(packConfigPath: string): StudentPackConfig {
    const raw = fs.readFileSync(packConfigPath, "utf8");
    const parsed = JSON.parse(raw) as StudentPackConfig;
    if (!parsed || typeof parsed !== "object" || !parsed.routes) {
        throw new Error(`Invalid student pack config at ${packConfigPath}`);
    }
    return parsed;
}
export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): {
    config: ApiConfig;
    pack: StudentPackConfig;
} {
    const config = loadConfig(env);
    const pack = loadPackConfig(config.packConfigPath);
    return { config, pack };
}
