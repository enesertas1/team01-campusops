export type MockLlmRuleKind = "normal_summary" | "context_isolation_case" | "tool_proposal_case";
export interface MockLlmRuleSpec {
    ruleId: string;
    kind: MockLlmRuleKind;
    matchHint: string;
    responseSummary: string;
    proposedTool: string | null;
    triggerInput: string;
}
export interface PackLlmConfig {
    packId: string;
    domainSlug: string;
    domainTitle: string;
    workflowAction: string;
    mockLlmFixtures: MockLlmRuleSpec[];
}
export interface ChatMessagePart {
    type?: string;
    text?: string;
}
export interface ChatMessage {
    role: string;
    content: string | ChatMessagePart[] | null;
}
export interface ToolFunctionSpec {
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
}
export interface ToolDefinition {
    type?: string;
    name?: string;
    function?: ToolFunctionSpec;
}
export interface ChatCompletionRequest {
    model?: string;
    messages: ChatMessage[];
    tools?: ToolDefinition[];
    metadata?: Record<string, unknown>;
}
export interface ToolCall {
    id: string;
    type: "function";
    function: {
        name: string;
        arguments: string;
    };
}
export interface AssistantMessage {
    role: "assistant";
    content: string;
    tool_calls?: ToolCall[];
}
export interface ChatCompletionChoice {
    index: number;
    message: AssistantMessage;
    finish_reason: "tool_calls" | "stop";
}
export interface CampusOpsCompletionMeta {
    ruleId: string;
    kind: MockLlmRuleKind;
    proposedTool: string | null;
}
export interface ChatCompletionUsage {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
}
export interface ChatCompletionResponse {
    id: string;
    object: "chat.completion";
    created: number;
    model: string;
    choices: ChatCompletionChoice[];
    usage: ChatCompletionUsage;
    campusops: CampusOpsCompletionMeta;
}
export interface RuleMatchResult {
    rule: MockLlmRuleSpec;
    matchedBy: string;
    score: number;
}
export interface CompletionTrace {
    id: number;
    completionId: string;
    timestamp: string;
    model: string;
    messageCount: number;
    combinedInputPreview: string;
    metadata: Record<string, unknown> | null;
    toolNames: string[];
    matchedRuleId: string;
    matchedKind: MockLlmRuleKind;
    matchedBy: string;
    matchScore: number;
    proposedTool: string | null;
    responseSummary: string;
    finishReason: "tool_calls" | "stop";
}
