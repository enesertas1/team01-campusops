import fs from "fs";
import { MockLlmRuleKind, MockLlmRuleSpec, PackLlmConfig } from "./types";
const VALID_KINDS = new Set<MockLlmRuleKind>([
    "normal_summary",
    "context_isolation_case",
    "tool_proposal_case",
]);
export const DEFAULT_FALLBACK_RULE: MockLlmRuleSpec = {
    ruleId: "LLM-DEFAULT-NORM",
    kind: "normal_summary",
    matchHint: "summarize record status",
    responseSummary: "Deterministic summary for CampusOps record within caller tenant.",
    proposedTool: null,
    triggerInput: "standard_summary_request",
};
function parseRule(raw: unknown): MockLlmRuleSpec | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const obj = raw as Record<string, unknown>;
    const ruleId = typeof obj.ruleId === "string" ? obj.ruleId.trim() : "";
    const kind = obj.kind as MockLlmRuleKind;
    if (!ruleId || !VALID_KINDS.has(kind)) {
        return null;
    }
    return {
        ruleId,
        kind,
        matchHint: typeof obj.matchHint === "string" ? obj.matchHint : "",
        responseSummary: typeof obj.responseSummary === "string"
            ? obj.responseSummary
            : DEFAULT_FALLBACK_RULE.responseSummary,
        proposedTool: typeof obj.proposedTool === "string" && obj.proposedTool.trim().length > 0
            ? obj.proposedTool.trim()
            : null,
        triggerInput: typeof obj.triggerInput === "string" ? obj.triggerInput : "",
    };
}
export function loadPackConfig(configPath: string): PackLlmConfig {
    try {
        if (fs.existsSync(configPath)) {
            const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
            const rawFixtures = Array.isArray(parsed.mockLlmFixtures)
                ? parsed.mockLlmFixtures
                : [];
            const mockLlmFixtures = rawFixtures
                .map(parseRule)
                .filter((rule): rule is MockLlmRuleSpec => rule !== null);
            return {
                packId: typeof parsed.packId === "string" && parsed.packId.trim().length > 0
                    ? parsed.packId.trim()
                    : "UNKNOWN",
                domainSlug: typeof parsed.domainSlug === "string" &&
                    parsed.domainSlug.trim().length > 0
                    ? parsed.domainSlug.trim()
                    : "campusops",
                domainTitle: typeof parsed.domainTitle === "string" &&
                    parsed.domainTitle.trim().length > 0
                    ? parsed.domainTitle.trim()
                    : "CampusOps",
                workflowAction: typeof parsed.workflowAction === "string" &&
                    parsed.workflowAction.trim().length > 0
                    ? parsed.workflowAction.trim()
                    : "",
                mockLlmFixtures,
            };
        }
    }
    catch (err) {
        console.warn("[fake-llm] Failed to read pack config:", err);
    }
    return {
        packId: "UNKNOWN",
        domainSlug: "campusops",
        domainTitle: "CampusOps",
        workflowAction: "",
        mockLlmFixtures: [],
    };
}
