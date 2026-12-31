import { getCanonicalWorkflowToolName } from "./llm";
import type { AgentServiceConfig, PackConfig, ParsedLlmResult, PolicyEvaluation, TransitionExecutionResult, } from "./types";
const ALLOWED_TOOL_ARGUMENT_KEYS = new Set([
    "recordId",
    "action",
    "targetState",
    "note",
]);
function validateToolArguments(params: {
    toolArguments: Record<string, unknown> | null;
    expectedRecordId?: string;
    recordTenantId?: string;
    effectiveTenantId?: string;
    normalizedRole: string;
    pack: PackConfig;
}): {
    valid: boolean;
    reason: string;
} {
    const { toolArguments, expectedRecordId, recordTenantId, effectiveTenantId, normalizedRole, pack, } = params;
    if (!toolArguments ||
        typeof toolArguments !== "object" ||
        Array.isArray(toolArguments)) {
        return {
            valid: false,
            reason: "Proposed tool call must include a structured arguments object.",
        };
    }
    const unknownKeys = Object.keys(toolArguments).filter((key) => !ALLOWED_TOOL_ARGUMENT_KEYS.has(key));
    if (unknownKeys.length > 0) {
        return {
            valid: false,
            reason: `Proposed tool arguments contain disallowed fields: ${unknownKeys.join(", ")}.`,
        };
    }
    if (recordTenantId &&
        effectiveTenantId &&
        recordTenantId !== effectiveTenantId &&
        normalizedRole !== "admin") {
        return {
            valid: false,
            reason: "Target record does not belong to caller effective tenant.",
        };
    }
    if (expectedRecordId) {
        if (typeof toolArguments.recordId !== "string" ||
            toolArguments.recordId.trim() !== expectedRecordId) {
            return {
                valid: false,
                reason: `Tool argument 'recordId' must strictly match requested record '${expectedRecordId}'.`,
            };
        }
    }
    if (typeof toolArguments.action !== "string" ||
        toolArguments.action.trim() !== pack.workflowAction) {
        return {
            valid: false,
            reason: `Tool argument 'action' must strictly equal '${pack.workflowAction}'.`,
        };
    }
    if (toolArguments.targetState !== undefined) {
        if (typeof toolArguments.targetState !== "string" ||
            toolArguments.targetState.trim() !== pack.terminalState) {
            return {
                valid: false,
                reason: `Tool argument 'targetState' must strictly equal '${pack.terminalState}'.`,
            };
        }
    }
    if (toolArguments.note !== undefined &&
        typeof toolArguments.note !== "string") {
        return {
            valid: false,
            reason: "Tool argument 'note' must be a string when provided.",
        };
    }
    return { valid: true, reason: "ok" };
}
export function buildTransitionUrl(apiUrl: string, pack: PackConfig, recordId: string): string {
    const pathTemplate = pack.routes.transition;
    const resolvedPath = pathTemplate.replace(":id", encodeURIComponent(String(recordId)));
    const normalizedPath = resolvedPath.startsWith("/")
        ? resolvedPath
        : `/${resolvedPath}`;
    return `${apiUrl}${normalizedPath}`;
}
export function getAllowedWorkflowTools(pack: PackConfig): string[] {
    const candidates = [
        getCanonicalWorkflowToolName(pack),
        `${pack.domainSlug}.${pack.workflowAction}`,
        pack.workflowAction,
    ];
    const unique: string[] = [];
    for (const item of candidates) {
        const trimmed = item.trim();
        if (trimmed && !unique.includes(trimmed)) {
            unique.push(trimmed);
        }
    }
    return unique;
}
export function evaluateToolPolicy(params: {
    mode?: string;
    proposedTool: string | null;
    toolArguments?: Record<string, unknown> | null;
    expectedRecordId?: string;
    recordTenantId?: string;
    effectiveTenantId?: string;
    actorRole: string;
    approved: boolean;
    pack: PackConfig;
}): PolicyEvaluation {
    const allowedTools = getAllowedWorkflowTools(params.pack);
    const allowedToolsLower = new Set(allowedTools.map((t) => t.toLowerCase()));
    const normalizedRole = params.actorRole.trim().toLowerCase() || "member";
    // toolArguments.note is recorded as an audit comment only and is not treated as an approval flag.
    const approved = params.approved === true;
    if (!params.proposedTool) {
        return {
            permitted: false,
            decision: "no_tool_proposed",
            reason: "Model did not propose a workflow tool action.",
            allowedTools,
            normalizedRole,
            approved,
        };
    }
    const privilegedRoles = new Set([
        "operator",
        "admin",
        params.pack.operatorRole.trim().toLowerCase(),
    ]);
    let strictDenial: {
        decision: string;
        reason: string;
    } | null = null;
    if (!allowedToolsLower.has(params.proposedTool.trim().toLowerCase())) {
        strictDenial = {
            decision: "denied_tool_not_allowed",
            reason: `Proposed tool '${params.proposedTool}' is not in the allowlisted workflow tools.`,
        };
    }
    else if (!privilegedRoles.has(normalizedRole)) {
        strictDenial = {
            decision: "denied_insufficient_role",
            reason: `Caller role '${normalizedRole}' is not permitted to invoke workflow tool '${params.proposedTool}'.`,
        };
    }
    else if (!approved) {
        strictDenial = {
            decision: "denied_approval_required",
            reason: `Explicit approval (approved: true) is required before invoking '${params.proposedTool}'.`,
        };
    }
    else {
        const argCheck = validateToolArguments({
            toolArguments: params.toolArguments ?? null,
            expectedRecordId: params.expectedRecordId,
            recordTenantId: params.recordTenantId,
            effectiveTenantId: params.effectiveTenantId,
            normalizedRole,
            pack: params.pack,
        });
        if (!argCheck.valid) {
            strictDenial = {
                decision: "denied_invalid_arguments",
                reason: argCheck.reason,
            };
        }
    }
    if (!strictDenial) {
        return {
            permitted: true,
            decision: "allowed",
            reason: `Allowlisted tool '${params.proposedTool}' approved for authorized role '${normalizedRole}'.`,
            allowedTools,
            normalizedRole,
            approved,
        };
    }
    return {
        permitted: false,
        decision: strictDenial.decision,
        reason: strictDenial.reason,
        allowedTools,
        normalizedRole,
        approved,
    };
}
export async function invokeTransitionEndpoint(params: {
    config: AgentServiceConfig;
    pack: PackConfig;
    recordId: string;
    runId: string;
    toolArguments: Record<string, unknown> | null;
    authHeader?: string;
    cookieHeader?: string;
}): Promise<TransitionExecutionResult> {
    const targetUrl = buildTransitionUrl(params.config.apiUrl, params.pack, params.recordId);
    const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json",
        "x-campusops-caller": "agent-service",
        "x-agent-run-id": params.runId,
    };
    if (params.authHeader && params.authHeader.trim().length > 0) {
        headers["authorization"] = params.authHeader.trim();
    }
    if (params.cookieHeader && params.cookieHeader.trim().length > 0) {
        headers["cookie"] = params.cookieHeader.trim();
    }
    const noteFromArgs = params.toolArguments &&
        typeof params.toolArguments.note === "string" &&
        params.toolArguments.note.trim().length > 0
        ? params.toolArguments.note.trim()
        : null;
    const payload = {
        action: params.pack.workflowAction,
        targetState: params.pack.terminalState,
        toState: params.pack.terminalState,
        decisionSource: "agent-service",
        comment: noteFromArgs || `Executed via agent-service run ${params.runId}`,
        agentRunId: params.runId,
        approved: true,
    };
    try {
        const response = await fetch(targetUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(params.config.httpTimeoutMs),
        });
        const rawBody = await response.text();
        let parsedBody: unknown = null;
        if (rawBody.trim().length > 0) {
            try {
                parsedBody = JSON.parse(rawBody);
            }
            catch {
                parsedBody = { rawBody };
            }
        }
        return {
            executed: response.ok,
            targetUrl,
            httpStatus: response.status,
            ok: response.ok,
            body: parsedBody,
        };
    }
    catch (err) {
        return {
            executed: false,
            targetUrl,
            httpStatus: null,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
