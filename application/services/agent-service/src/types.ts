export interface MockLlmRuleSpec {
    ruleId: string;
    kind: "normal_summary" | "context_isolation_case" | "tool_proposal_case";
    matchHint: string;
    responseSummary: string;
    proposedTool: string | null;
    triggerInput: string;
}
export interface PackRoutes {
    transition: string;
    agentSummarize: string;
    agentExecute: string;
    objectDetail: string;
}
export interface PackConfig {
    packId: string;
    domainTitle: string;
    domainSlug: string;
    routePrefix: string;
    objectSingular: string;
    objectPlural: string;
    operatorRole: string;
    workflowName: string;
    workflowAction: string;
    quotaUnit: string;
    interimState: string;
    terminalState: string;
    collectorHost: string;
    routes: PackRoutes;
    mockLlmFixtures: MockLlmRuleSpec[];
}
export interface AgentServiceConfig {
    port: number;
    mode: string;
    packConfigPath: string;
    databaseUrl: string;
    fakeLlmUrl: string;
    apiUrl: string;
    collectorUrl: string;
    httpTimeoutMs: number;
}
export interface DomainRecordRow {
    record_id: string;
    tenant_id: string;
    owner_user_id: string;
    title: string;
    summary: string;
    state: string;
    quota_remaining: number;
    visibility: string;
    notes: string;
    record_tag: string;
    metadata: Record<string, unknown>;
    created_at: Date | string;
    updated_at: Date | string;
}
export interface RecordNoteRow {
    note_id: string | number;
    record_id: string;
    tenant_id: string;
    author_user_id: string;
    body: string;
    content_format: string;
    is_internal: boolean;
    created_at: Date | string;
}
export interface AgentRunRow {
    run_id: string;
    tenant_id: string;
    actor_user_id: string;
    record_id: string | null;
    operation: string;
    prompt_input: string;
    llm_rule_id: string | null;
    summary_output: string | null;
    proposed_tool: string | null;
    tool_arguments: Record<string, unknown> | null;
    policy_decision: string;
    execution_result: Record<string, unknown> | null;
    created_at: Date | string;
}
export interface SerializedAgentRun {
    runId: string;
    tenantId: string;
    actorUserId: string;
    recordId: string | null;
    operation: string;
    promptInput: string;
    llmRuleId: string | null;
    summary: string;
    summaryOutput: string | null;
    proposedTool: string | null;
    toolArguments: Record<string, unknown> | null;
    policyDecision: string;
    executionResult: Record<string, unknown> | null;
    createdAt: string;
}
export interface ChatMessage {
    role: "system" | "user" | "assistant";
    content: string;
}
export interface ToolDefinition {
    type: "function";
    function: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
    };
}
export interface FakeLlmToolCall {
    id: string;
    type: "function";
    function: {
        name: string;
        arguments: string;
    };
}
export interface FakeLlmCompletionResponse {
    id?: string;
    object?: string;
    created?: number;
    model?: string;
    choices?: Array<{
        index?: number;
        message?: {
            role?: string;
            content?: string | null;
            tool_calls?: FakeLlmToolCall[];
        };
        finish_reason?: string;
    }>;
    campusops?: {
        ruleId?: string;
        kind?: string;
        proposedTool?: string | null;
    };
}
export interface ParsedLlmResult {
    completionId: string | null;
    model: string;
    llmRuleId: string | null;
    ruleKind: string | null;
    summary: string;
    proposedTool: string | null;
    toolArguments: Record<string, unknown> | null;
    finishReason: string | null;
}
export interface SummarizeRequestBody {
    recordId: string;
    tenantId?: string;
    actorUserId: string;
    actorRole?: string;
    userPrompt?: string;
    authHeader?: string;
    cookieHeader?: string;
}
export interface ExecuteRequestBody {
    recordId: string;
    tenantId?: string;
    actorUserId: string;
    actorRole?: string;
    userPrompt?: string;
    approved?: boolean;
    authHeader?: string;
    cookieHeader?: string;
}
export interface PolicyEvaluation {
    permitted: boolean;
    decision: string;
    reason: string;
    allowedTools: string[];
    normalizedRole: string;
    approved: boolean;
}
export interface TransitionExecutionResult {
    executed: boolean;
    targetUrl: string;
    httpStatus: number | null;
    ok: boolean;
    body?: unknown;
    error?: string;
    reason?: string;
}
