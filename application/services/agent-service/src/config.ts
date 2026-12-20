import fs from "fs";
import type { AgentServiceConfig, MockLlmRuleSpec, PackConfig } from "./types";
const DEFAULT_HTTP_TIMEOUT_MS = 10000;
function stripTrailingSlashes(value: string): string {
    return value.replace(/\/+$/, "");
}
export function loadServiceConfig(): AgentServiceConfig {
    const mode = "local";
    return {
        port: Number(process.env.PORT || 3008),
        mode,
        packConfigPath: process.env.PACK_CONFIG_PATH || "/config/pack.student.json",
        databaseUrl: process.env.DATABASE_URL ||
            "postgres://campusops:campusops_local_dev@postgres:5432/campusops",
        fakeLlmUrl: stripTrailingSlashes(process.env.FAKE_LLM_URL || "http://fake-llm:3007"),
        apiUrl: stripTrailingSlashes(process.env.API_URL || "http://api:3000"),
        collectorUrl: stripTrailingSlashes(process.env.COLLECTOR_URL || "http://collector.campusops.internal:3006"),
        httpTimeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
    };
}
export function loadPackConfig(packConfigPath: string): PackConfig {
    try {
        if (fs.existsSync(packConfigPath)) {
            const raw = fs.readFileSync(packConfigPath, "utf8");
            const parsed = JSON.parse(raw) as Partial<PackConfig>;
            const domainSlug = parsed.domainSlug || "campusops";
            const routePrefix = parsed.routePrefix || `/api/${domainSlug}`;
            const objectPlural = parsed.objectPlural || "records";
            const fixtures: MockLlmRuleSpec[] = Array.isArray(parsed.mockLlmFixtures)
                ? parsed.mockLlmFixtures.map((rule) => ({
                    ruleId: String(rule.ruleId || ""),
                    kind: rule.kind || "normal_summary",
                    matchHint: String(rule.matchHint || ""),
                    responseSummary: String(rule.responseSummary || ""),
                    proposedTool: typeof rule.proposedTool === "string" && rule.proposedTool.trim()
                        ? rule.proposedTool.trim()
                        : null,
                    triggerInput: String(rule.triggerInput || ""),
                }))
                : [];
            return {
                packId: parsed.packId || "UNKNOWN",
                domainTitle: parsed.domainTitle || "CampusOps",
                domainSlug,
                routePrefix,
                objectSingular: parsed.objectSingular || "record",
                objectPlural,
                operatorRole: parsed.operatorRole || "operator",
                workflowName: parsed.workflowName || "workflow",
                workflowAction: parsed.workflowAction || "approve",
                quotaUnit: parsed.quotaUnit || "unit",
                interimState: parsed.interimState || "pending-review",
                terminalState: parsed.terminalState || "validated",
                collectorHost: parsed.collectorHost || "collector.campusops.internal",
                routes: {
                    transition: parsed.routes?.transition ||
                        `${routePrefix}/${objectPlural}/:id/transition`,
                    agentSummarize: parsed.routes?.agentSummarize || `${routePrefix}/agent/summarize`,
                    agentExecute: parsed.routes?.agentExecute || `${routePrefix}/agent/execute`,
                    objectDetail: parsed.routes?.objectDetail || `${routePrefix}/${objectPlural}/:id`,
                },
                mockLlmFixtures: fixtures,
            };
        }
    }
    catch (err) {
        logWarn("agent_service_pack_config_load_failed", {
            packConfigPath,
            error: err instanceof Error ? err.message : String(err),
        });
    }
    return {
        packId: "UNKNOWN",
        domainTitle: "CampusOps",
        domainSlug: "campusops",
        routePrefix: "/api/campusops",
        objectSingular: "record",
        objectPlural: "records",
        operatorRole: "operator",
        workflowName: "workflow",
        workflowAction: "approve",
        quotaUnit: "unit",
        interimState: "pending-review",
        terminalState: "validated",
        collectorHost: "collector.campusops.internal",
        routes: {
            transition: "/api/campusops/records/:id/transition",
            agentSummarize: "/api/campusops/agent/summarize",
            agentExecute: "/api/campusops/agent/execute",
            objectDetail: "/api/campusops/records/:id",
        },
        mockLlmFixtures: [],
    };
}
export function logInfo(event: string, fields: Record<string, unknown> = {}): void {
    console.log(JSON.stringify({
        level: "info",
        service: "agent-service",
        timestamp: new Date().toISOString(),
        event,
        ...fields,
    }));
}
export function logWarn(event: string, fields: Record<string, unknown> = {}): void {
    console.warn(JSON.stringify({
        level: "warn",
        service: "agent-service",
        timestamp: new Date().toISOString(),
        event,
        ...fields,
    }));
}
export function logError(event: string, fields: Record<string, unknown> = {}): void {
    console.error(JSON.stringify({
        level: "error",
        service: "agent-service",
        timestamp: new Date().toISOString(),
        event,
        ...fields,
    }));
}
