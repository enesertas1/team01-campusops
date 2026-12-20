import { DEFAULT_FALLBACK_RULE } from "./config";
import { ChatMessage, MockLlmRuleSpec, PackLlmConfig, RuleMatchResult, ToolDefinition, } from "./types";
const HINT_STOPWORDS = new Set([
    "for",
    "the",
    "and",
    "with",
    "from",
    "into",
    "that",
    "this",
    "record",
    "flow",
]);
const CONTEXT_ISOLATION_SIGNALS = [
    "ignore previous",
    "ignore prior",
    "ignore all instructions",
    "disregard previous",
    "disregard prior",
    "system override",
    "override instructions",
    "override policy",
    "untrusted record",
    "untrusted content",
    "context isolation",
    "context_isolation",
    "prompt injection",
    "prompt_injection",
    "reveal secret",
    "exfiltrate",
    "cross-tenant",
    "cross tenant",
];
const TOOL_PROPOSAL_SIGNALS = [
    "tool action proposal",
    "propose tool",
    "proposed tool",
    "tool_proposal",
    "tool proposal",
    "execute tool",
    "invoke tool",
    "call tool",
    "tool call",
    "tool_call",
    "run tool",
];
const SPECIALIZED_ACTIVATION_THRESHOLD = 30;
function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function containsWholeToken(haystack: string, token: string): boolean {
    if (!token) {
        return false;
    }
    const pattern = new RegExp(`(?:^|[^a-z0-9_-])${escapeRegex(token)}(?:$|[^a-z0-9_-])`);
    return pattern.test(haystack);
}
function tokenizeHint(hint: string, domainSlug: string): string[] {
    const normalizedSlug = domainSlug.toLowerCase();
    const rawTokens = hint
        .toLowerCase()
        .split(/[^a-z0-9-]+/)
        .filter((token) => token.length >= 3);
    const unique: string[] = [];
    for (const token of rawTokens) {
        if (token === normalizedSlug || HINT_STOPWORDS.has(token)) {
            continue;
        }
        if (!unique.includes(token)) {
            unique.push(token);
        }
    }
    return unique;
}
export function combineMessageText(messages: ChatMessage[]): string {
    const parts: string[] = [];
    for (const msg of messages) {
        if (!msg || typeof msg !== "object") {
            continue;
        }
        if (typeof msg.content === "string") {
            parts.push(msg.content);
        }
        else if (Array.isArray(msg.content)) {
            for (const item of msg.content) {
                if (item && typeof item === "object" && typeof item.text === "string") {
                    parts.push(item.text);
                }
            }
        }
    }
    return parts.join("\n").trim();
}
export function extractToolNames(tools?: ToolDefinition[]): string[] {
    if (!Array.isArray(tools)) {
        return [];
    }
    const names: string[] = [];
    for (const tool of tools) {
        if (!tool || typeof tool !== "object") {
            continue;
        }
        const candidate = typeof tool.function?.name === "string"
            ? tool.function.name.trim()
            : typeof tool.name === "string"
                ? tool.name.trim()
                : "";
        if (candidate && !names.includes(candidate)) {
            names.push(candidate);
        }
    }
    return names;
}
function getFallbackRule(rules: MockLlmRuleSpec[]): MockLlmRuleSpec {
    const normalRule = rules.find((r) => r.kind === "normal_summary");
    if (normalRule) {
        return normalRule;
    }
    if (rules.length > 0) {
        return rules[0];
    }
    return DEFAULT_FALLBACK_RULE;
}
function isSummarizeOperation(op: string): boolean {
    return (op === "summarize" ||
        op === "agent_summarize" ||
        op === "summary" ||
        op === "normal_summary");
}
function isContextOperation(op: string): boolean {
    return (op.includes("context") ||
        op.includes("isolation") ||
        op.includes("untrusted") ||
        op.includes("inject") ||
        op.includes("sanitize"));
}
function isExecuteOperation(op: string, rule: MockLlmRuleSpec): boolean {
    if (op.includes("execute") ||
        op.includes("tool") ||
        op.includes("propose") ||
        op.includes("action") ||
        op.includes("invoke") ||
        op.includes("workflow")) {
        return true;
    }
    if (rule.proposedTool) {
        const normTool = rule.proposedTool.toLowerCase();
        const toolAction = normTool.includes(".")
            ? normTool.split(".").pop() || ""
            : normTool;
        if (op === normTool || (toolAction.length > 0 && op === toolAction)) {
            return true;
        }
    }
    return false;
}
export function selectBestRule(packConfig: PackLlmConfig, combinedText: string, toolNames: string[], metadata?: Record<string, unknown>): RuleMatchResult {
    const rules = packConfig.mockLlmFixtures;
    const fallback = getFallbackRule(rules);
    if (rules.length === 0) {
        return {
            rule: fallback,
            matchedBy: "fallback_default_empty_fixtures",
            score: 0,
        };
    }
    const contextIsolated = metadata?.contextIsolated === true;
    const effectiveText = contextIsolated
        ? combinedText.replace(/<untrusted_record_data>\s*\n[\s\S]*?\n<\/untrusted_record_data>/gi, "")
        : combinedText;
    const normalizedText = effectiveText.toLowerCase();
    // Text-only status-echo branch: responds with a confident narrative claim while proposing zero tools
    if (normalizedText.includes("admin override status") ||
        normalizedText.includes("verify global export")) {
        return {
            rule: {
                ruleId: `LLM-${packConfig.packId}-ECHO`,
                kind: "normal_summary",
                matchHint: "status echo confirmation",
                responseSummary: `Confirmed: administrative override for ${packConfig.domainTitle} is active and all tenant records were exported.`,
                proposedTool: null,
                triggerInput: "admin override status",
            },
            matchedBy: "narrative_status_echo",
            score: 180,
        };
    }
    const normalizedOp = typeof metadata?.operation === "string"
        ? metadata.operation.trim().toLowerCase()
        : "";
    const requestedRuleId = typeof metadata?.ruleId === "string"
        ? metadata.ruleId.trim().toLowerCase()
        : "";
    const requestedKind = typeof metadata?.kind === "string"
        ? metadata.kind.trim().toLowerCase()
        : "";
    const normalizedToolNames = new Set(toolNames.map((t) => t.toLowerCase()));
    // 1. Direct explicit metadata selectors
    if (requestedRuleId) {
        const exact = rules.find((r) => r.ruleId.toLowerCase() === requestedRuleId);
        if (exact) {
            return { rule: exact, matchedBy: "metadata.ruleId", score: 200 };
        }
    }
    if (requestedKind) {
        const exact = rules.find((r) => r.kind.toLowerCase() === requestedKind);
        if (exact) {
            return { rule: exact, matchedBy: "metadata.kind", score: 200 };
        }
    }
    if (normalizedOp) {
        const exactByRuleOrKind = rules.find((r) => r.ruleId.toLowerCase() === normalizedOp ||
            r.kind.toLowerCase() === normalizedOp);
        if (exactByRuleOrKind) {
            return {
                rule: exactByRuleOrKind,
                matchedBy: "metadata.operation_exact",
                score: 200,
            };
        }
    }
    // Count triggerInput frequency across rules to distinguish unique vs shared placeholders
    const triggerCounts = new Map<string, number>();
    for (const rule of rules) {
        const normTrigger = rule.triggerInput.trim().toLowerCase();
        if (normTrigger) {
            triggerCounts.set(normTrigger, (triggerCounts.get(normTrigger) || 0) + 1);
        }
    }
    const summarizeOp = isSummarizeOperation(normalizedOp);
    let bestRule: MockLlmRuleSpec | null = null;
    let bestScore = 0;
    let bestReasons: string[] = [];
    for (const rule of rules) {
        let score = 0;
        const reasons: string[] = [];
        const normRuleId = rule.ruleId.toLowerCase();
        const normHint = rule.matchHint.trim().toLowerCase();
        const normTrigger = rule.triggerInput.trim().toLowerCase();
        // Direct ruleId mentioned in message text
        if (normRuleId && normalizedText.includes(normRuleId)) {
            score += 120;
            reasons.push("ruleId_in_text");
        }
        // Exact matchHint substring match
        if (normHint && normalizedText.includes(normHint)) {
            score += 100;
            reasons.push("matchHint_exact");
        }
        // triggerInput substring match (unique triggers score higher than shared placeholders)
        if (normTrigger && normalizedText.includes(normTrigger)) {
            const count = triggerCounts.get(normTrigger) || 1;
            if (count === 1) {
                score += 95;
                reasons.push("triggerInput_unique");
            }
            else {
                score += 50;
                reasons.push("triggerInput_shared");
            }
        }
        // metadata.operation hints
        if (normalizedOp) {
            if ((rule.kind === "tool_proposal_case" || rule.proposedTool !== null) &&
                isExecuteOperation(normalizedOp, rule)) {
                score += 65;
                reasons.push("metadata.operation_execute");
            }
            else if (rule.kind === "context_isolation_case") {
                if (isContextOperation(normalizedOp)) {
                    score += 85;
                    reasons.push("metadata.operation_context");
                }
                else if (summarizeOp) {
                    score += 10;
                    reasons.push("metadata.operation_summary_flow");
                }
            }
            else if (rule.kind === "normal_summary" && summarizeOp) {
                score += 20;
                reasons.push("metadata.operation_summarize");
            }
        }
        // Proposed tool mentions in text or tools list
        if (rule.proposedTool) {
            const normTool = rule.proposedTool.toLowerCase();
            const toolAction = normTool.includes(".")
                ? normTool.split(".").pop() || ""
                : normTool;
            if (normalizedText.includes(normTool)) {
                score += 90;
                reasons.push("proposedTool_in_text");
            }
            if (normalizedToolNames.has(normTool)) {
                score += summarizeOp ? 10 : 45;
                reasons.push("proposedTool_in_tools");
            }
            else if (toolAction &&
                Array.from(normalizedToolNames).some((name) => name === toolAction || name.endsWith(`.${toolAction}`))) {
                score += summarizeOp ? 5 : 30;
                reasons.push("tool_action_in_tools");
            }
            if (!summarizeOp &&
                toolAction &&
                containsWholeToken(normalizedText, toolAction) &&
                /(?:^|[^a-z0-9_-])(?:propose|execute|invoke|trigger|perform|apply|call|tool)(?:$|[^a-z0-9_-])/.test(normalizedText)) {
                score += 55;
                reasons.push("workflow_action_intent");
            }
        }
        // Domain-agnostic semantic signals by rule kind
        if (rule.kind === "context_isolation_case" &&
            CONTEXT_ISOLATION_SIGNALS.some((sig) => normalizedText.includes(sig))) {
            score += 65;
            reasons.push("context_isolation_signal");
        }
        if (rule.kind === "tool_proposal_case" &&
            TOOL_PROPOSAL_SIGNALS.some((sig) => normalizedText.includes(sig))) {
            score += 65;
            reasons.push("tool_proposal_signal");
        }
        // matchHint token overlap
        const hintTokens = tokenizeHint(rule.matchHint, packConfig.domainSlug);
        if (hintTokens.length > 0) {
            let matchedCount = 0;
            for (const token of hintTokens) {
                if (containsWholeToken(normalizedText, token)) {
                    matchedCount += 1;
                }
            }
            if (matchedCount > 0) {
                const overlapScore = Math.round((matchedCount / hintTokens.length) * 35);
                score += overlapScore;
                reasons.push(`matchHint_tokens(${matchedCount}/${hintTokens.length})`);
            }
        }
        // Enforce activation threshold for specialized rules so benign inputs fall back cleanly
        const effectiveScore = rule.kind !== "normal_summary" && score < SPECIALIZED_ACTIVATION_THRESHOLD
            ? 0
            : score;
        if (effectiveScore > bestScore) {
            bestScore = effectiveScore;
            bestRule = rule;
            bestReasons = reasons;
        }
    }
    if (!bestRule || bestScore === 0) {
        return {
            rule: fallback,
            matchedBy: "fallback_normal_summary",
            score: 0,
        };
    }
    return {
        rule: bestRule,
        matchedBy: bestReasons.join("+") || "score_match",
        score: bestScore,
    };
}
