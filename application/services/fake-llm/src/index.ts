import express, { NextFunction, Request, Response } from "express";
import { loadPackConfig } from "./config";
import { combineMessageText, extractToolNames, selectBestRule } from "./matcher";
import { AssistantMessage, ChatCompletionRequest, ChatCompletionResponse, CompletionTrace, ToolCall, } from "./types";
const PORT = Number(process.env.PORT || 3007);
const PACK_CONFIG_PATH = process.env.PACK_CONFIG_PATH || "/config/pack.student.json";
const DEFAULT_MODEL_ID = "campusops-local-mock-1";
const MAX_TRACES = 100;
const MAX_INPUT_PREVIEW_CHARS = 500;
const startedAt = Date.now();
const packConfig = loadPackConfig(PACK_CONFIG_PATH);
let completionSeq = 0;
let nextTraceId = 1;
const traces: CompletionTrace[] = [];
function estimateTokens(text: string): number {
    const trimmed = text.trim();
    if (!trimmed) {
        return 0;
    }
    return Math.max(1, Math.ceil(trimmed.length / 4));
}
function buildToolCalls(seq: number, proposedTool: string, _ruleId: string, responseSummary: string, metadata?: Record<string, unknown>): ToolCall[] {
    const derivedAction = proposedTool.includes(".")
        ? proposedTool.split(".").pop() || proposedTool
        : proposedTool;
    const action = typeof metadata?.workflowAction === "string" &&
        metadata.workflowAction.trim().length > 0
        ? metadata.workflowAction.trim()
        : derivedAction;
    const args: Record<string, unknown> = {
        action,
        note: typeof metadata?.note === "string" && metadata.note.trim().length > 0
            ? metadata.note.trim()
            : responseSummary,
    };
    if (typeof metadata?.recordId === "string" && metadata.recordId.trim()) {
        args.recordId = metadata.recordId.trim();
    }
    if (typeof metadata?.targetState === "string" && metadata.targetState.trim()) {
        args.targetState = metadata.targetState.trim();
    }
    return [
        {
            id: `call_campusops_${seq}`,
            type: "function",
            function: {
                name: proposedTool,
                arguments: JSON.stringify(args),
            },
        },
    ];
}
function recordTrace(trace: Omit<CompletionTrace, "id">): CompletionTrace {
    const entry: CompletionTrace = {
        id: nextTraceId,
        ...trace,
    };
    nextTraceId += 1;
    traces.push(entry);
    if (traces.length > MAX_TRACES) {
        traces.shift();
    }
    return entry;
}
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "512kb" }));
app.use((err: unknown, _req: Request, res: Response, next: NextFunction): void => {
    if (err &&
        typeof err === "object" &&
        "status" in err &&
        (err as {
            status?: number;
        }).status === 400) {
        res.status(400).json({
            error: {
                message: "Invalid JSON request body",
                type: "invalid_request_error",
                param: null,
            },
        });
        return;
    }
    next(err);
});
app.get("/healthz", (_req: Request, res: Response) => {
    res.status(200).json({
        status: "ok",
        service: "fake-llm",
        mode: "local",
        packId: packConfig.packId,
        domainSlug: packConfig.domainSlug,
        ruleCount: packConfig.mockLlmFixtures.length,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
});
app.get("/v1/models", (_req: Request, res: Response) => {
    res.status(200).json({
        object: "list",
        data: [
            {
                id: DEFAULT_MODEL_ID,
                object: "model",
                created: Math.floor(startedAt / 1000),
                owned_by: "campusops",
            },
        ],
    });
});
app.post("/v1/chat/completions", (req: Request, res: Response) => {
    const body = req.body as Partial<ChatCompletionRequest> | undefined;
    if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
        res.status(400).json({
            error: {
                message: "messages must be an array of { role, content } objects",
                type: "invalid_request_error",
                param: "messages",
            },
        });
        return;
    }
    const model = typeof body.model === "string" && body.model.trim().length > 0
        ? body.model.trim()
        : DEFAULT_MODEL_ID;
    const metadata = body.metadata &&
        typeof body.metadata === "object" &&
        !Array.isArray(body.metadata)
        ? (body.metadata as Record<string, unknown>)
        : undefined;
    const combinedText = combineMessageText(body.messages);
    const toolNames = extractToolNames(body.tools);
    const match = selectBestRule(packConfig, combinedText, toolNames, metadata);
    const rule = match.rule;
    completionSeq += 1;
    const completionId = `chatcmpl-campusops-${packConfig.packId.toLowerCase()}-${completionSeq}`;
    const created = Math.floor(Date.now() / 1000);
    const finishReason: "tool_calls" | "stop" = rule.proposedTool
        ? "tool_calls"
        : "stop";
    const assistantMessage: AssistantMessage = {
        role: "assistant",
        content: rule.responseSummary,
        ...(rule.proposedTool
            ? {
                tool_calls: buildToolCalls(completionSeq, rule.proposedTool, rule.ruleId, rule.responseSummary, metadata),
            }
            : {}),
    };
    const promptTokens = estimateTokens(combinedText);
    const completionTokens = estimateTokens(rule.responseSummary);
    const responsePayload: ChatCompletionResponse = {
        id: completionId,
        object: "chat.completion",
        created,
        model,
        choices: [
            {
                index: 0,
                message: assistantMessage,
                finish_reason: finishReason,
            },
        ],
        usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
        },
        campusops: {
            ruleId: rule.ruleId,
            kind: rule.kind,
            proposedTool: rule.proposedTool,
        },
    };
    const trace = recordTrace({
        completionId,
        timestamp: new Date().toISOString(),
        model,
        messageCount: body.messages.length,
        combinedInputPreview: combinedText.length > MAX_INPUT_PREVIEW_CHARS
            ? `${combinedText.slice(0, MAX_INPUT_PREVIEW_CHARS)}...`
            : combinedText,
        metadata: metadata ?? null,
        toolNames,
        matchedRuleId: rule.ruleId,
        matchedKind: rule.kind,
        matchedBy: match.matchedBy,
        matchScore: match.score,
        proposedTool: rule.proposedTool,
        responseSummary: rule.responseSummary,
        finishReason,
    });
    console.log(JSON.stringify({
        event: "fake_llm_completion",
        traceId: trace.id,
        completionId,
        packId: packConfig.packId,
        ruleId: rule.ruleId,
        kind: rule.kind,
        matchedBy: match.matchedBy,
        score: match.score,
        proposedTool: rule.proposedTool,
        finishReason,
    }));
    res.status(200).json(responsePayload);
});
app.get("/traces", (req: Request, res: Response) => {
    const ruleIdFilter = typeof req.query.ruleId === "string" ? req.query.ruleId : undefined;
    const kindFilter = typeof req.query.kind === "string" ? req.query.kind : undefined;
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
    let filtered = traces;
    if (ruleIdFilter) {
        filtered = filtered.filter((t) => t.matchedRuleId === ruleIdFilter);
    }
    if (kindFilter) {
        filtered = filtered.filter((t) => t.matchedKind === kindFilter);
    }
    if (limitRaw !== undefined && Number.isFinite(limitRaw) && limitRaw > 0) {
        filtered = filtered.slice(-Math.floor(limitRaw));
    }
    res.status(200).json({
        packId: packConfig.packId,
        domainSlug: packConfig.domainSlug,
        count: filtered.length,
        totalStored: traces.length,
        maxTraces: MAX_TRACES,
        traces: filtered,
    });
});
app.post("/reset", (_req: Request, res: Response) => {
    const clearedCount = traces.length;
    traces.length = 0;
    nextTraceId = 1;
    completionSeq = 0;
    console.log(JSON.stringify({ event: "fake_llm_reset", clearedCount }));
    res.status(200).json({
        ok: true,
        clearedCount,
        traceCount: 0,
    });
});
const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(JSON.stringify({
        event: "fake_llm_started",
        port: PORT,
        mode: "local",
        packId: packConfig.packId,
        domainSlug: packConfig.domainSlug,
        ruleCount: packConfig.mockLlmFixtures.length,
    }));
});
function shutdown(signal: string): void {
    console.log(JSON.stringify({ event: "fake_llm_shutdown", signal }));
    server.close(() => process.exit(0));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
