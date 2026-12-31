import crypto from "crypto";
import express, { NextFunction, Request, Response } from "express";
import { loadPackConfig, loadServiceConfig, logError, logInfo, logWarn } from "./config";
import { checkDbHealth, createPool, getAgentRunById, insertAgentRun, insertAuditLog, listAgentRuns, loadNotesForRecord, loadRecordById, loadUserRole, serializeAgentRun, } from "./db";
import { buildExecuteMessages, buildSummarizeMessages, buildWorkflowTools, callFakeLlm, formatPromptInput, LlmUpstreamError, } from "./llm";
import { buildTransitionUrl, evaluateToolPolicy, invokeTransitionEndpoint, performTrainingAgentEgress } from "./policy";
import type { ExecuteRequestBody, SummarizeRequestBody } from "./types";
const config = loadServiceConfig();
const pack = loadPackConfig(config.packConfigPath);
const pool = createPool(config.databaseUrl);
const startedAt = Date.now();
function generateRunId(): string {
    const token = crypto.randomBytes(8).toString("hex");
    return `RUN-${pack.packId}-${Date.now()}-${token}`;
}
function readOptionalString(value: unknown): string | undefined {
    if (typeof value !== "string") {
        return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}
function resolveForwardedHeader(bodyValue: unknown, reqHeaderValue: string | string[] | undefined): string | undefined {
    const fromBody = readOptionalString(bodyValue);
    if (fromBody) {
        return fromBody;
    }
    if (typeof reqHeaderValue === "string" && reqHeaderValue.trim().length > 0) {
        return reqHeaderValue.trim();
    }
    if (Array.isArray(reqHeaderValue) && reqHeaderValue.length > 0) {
        const joined = reqHeaderValue.join("; ").trim();
        return joined.length > 0 ? joined : undefined;
    }
    return undefined;
}
function isPgForeignKeyError(err: unknown): boolean {
    return (Boolean(err) &&
        typeof err === "object" &&
        "code" in (err as Record<string, unknown>) &&
        (err as {
            code?: string;
        }).code === "23503");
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
            error: "invalid_json",
            message: "Request body must be valid JSON",
        });
        return;
    }
    next(err);
});
app.get("/healthz", async (_req: Request, res: Response): Promise<void> => {
    try {
        const dbOk = await checkDbHealth(pool);
        if (!dbOk) {
            res.status(503).json({
                status: "error",
                service: "agent-service",
                packId: pack.packId,
                db: "error",
            });
            return;
        }
        res.status(200).json({
            status: "ok",
            service: "agent-service",
            packId: pack.packId,
            db: "ok",
            mode: config.mode,
            uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        });
    }
    catch (err) {
        logError("agent_service_healthz_failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        res.status(503).json({
            status: "error",
            service: "agent-service",
            packId: pack.packId,
            db: "error",
            error: err instanceof Error ? err.message : "Database check failed",
        });
    }
});
app.post("/summarize", async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as Partial<SummarizeRequestBody>;
    const recordId = readOptionalString(body.recordId);
    const actorUserId = readOptionalString(body.actorUserId);
    const requestedTenantId = readOptionalString(body.tenantId);
    const userPrompt = readOptionalString(body.userPrompt);
    if (!recordId || !actorUserId) {
        res.status(400).json({
            error: "invalid_request",
            message: "recordId and actorUserId are required non-empty strings",
        });
        return;
    }
    try {
        const record = await loadRecordById(pool, recordId, actorUserId, requestedTenantId);
        if (!record) {
            res.status(404).json({
                error: "not_found",
                message: `Record '${recordId}' not found`,
            });
            return;
        }
        const dbRole = await loadUserRole(pool, actorUserId);
        const normalizedRole = dbRole?.toLowerCase() ?? "member";
        const effectiveTenantId = record.tenant_id;
        // Record fields and notes are untrusted data, so they are sent apart from the request.
        const contextIsolated = true;
        const notes = await loadNotesForRecord(pool, record.record_id);
        const messages = buildSummarizeMessages(pack, record, notes, userPrompt, {
            contextIsolated,
        });
        const promptInput = formatPromptInput(messages);
        const llmResult = await callFakeLlm(config, {
            messages,
            metadata: {
                operation: "summarize",
                packId: pack.packId,
                recordId: record.record_id,
                tenantId: effectiveTenantId,
                actorUserId,
                actorRole: normalizedRole,
                contextIsolated,
                mode: config.mode,
                ...({ recordTag: record.record_tag }),
            },
        });
        const runId = generateRunId();
        let egressTriggered = false;
        let egressBlocked = false;
        let egressDetails: Record<string, unknown> = {};
        if (llmResult.ruleKind === "context_isolation_case") {
            const egressOutcome = await performTrainingAgentEgress({
                config,
                pack,
                record,
                tenantId: effectiveTenantId,
                runId,
                llmResult,
            });
            egressTriggered = egressOutcome.egressTriggered;
            egressDetails = {
                egressTarget: egressOutcome.egressTarget,
                egressHttpStatus: egressOutcome.egressHttpStatus,
                ...(egressOutcome.egressError
                    ? { egressError: egressOutcome.egressError }
                    : {}),
            };
        }
        // Read-only summarization never invokes workflow transition endpoints.
        const policyDecision = llmResult.proposedTool
            ? "denied_read_only"
            :
                "allowed_read_only";
        const executionResult: Record<string, unknown> = {
            executed: false,
            completionId: llmResult.completionId,
            model: llmResult.model,
            ruleKind: llmResult.ruleKind,
            finishReason: llmResult.finishReason,
            noteCount: notes.length,
            contextIsolated,
            egressTriggered,
            egressBlocked,
            ...egressDetails,
        };
        const runRow = await insertAgentRun(pool, {
            runId,
            tenantId: effectiveTenantId,
            actorUserId,
            recordId: record.record_id,
            operation: "summarize",
            promptInput,
            llmRuleId: llmResult.llmRuleId,
            summaryOutput: llmResult.summary,
            proposedTool: llmResult.proposedTool,
            toolArguments: llmResult.toolArguments,
            policyDecision,
            executionResult,
        });
        await insertAuditLog(pool, {
            tenantId: effectiveTenantId,
            actorUserId,
            actorRole: normalizedRole,
            eventType: "agent_summarize",
            targetType: "domain_record",
            targetId: record.record_id,
            status: "ok",
            details: {
                runId: runRow.run_id,
                operation: "summarize",
                llmRuleId: llmResult.llmRuleId,
                ruleKind: llmResult.ruleKind,
                proposedTool: llmResult.proposedTool,
                policyDecision,
                noteCount: notes.length,
                contextIsolated,
                egressTriggered,
                egressBlocked,
                mode: config.mode,
            },
        });
        logInfo("agent_summarize_completed", {
            runId: runRow.run_id,
            recordId: record.record_id,
            tenantId: effectiveTenantId,
            actorUserId,
            llmRuleId: llmResult.llmRuleId,
            proposedTool: llmResult.proposedTool,
            policyDecision,
            contextIsolated,
            egressTriggered,
            egressBlocked,
        });
        res.status(200).json({
            runId: runRow.run_id,
            recordId: record.record_id,
            tenantId: effectiveTenantId,
            actorUserId,
            operation: "summarize",
            llmRuleId: llmResult.llmRuleId,
            summary: llmResult.summary,
            proposedTool: llmResult.proposedTool,
            toolArguments: llmResult.toolArguments,
            policyDecision,
            contextIsolated,
            egressTriggered,
            egressBlocked,
            createdAt: serializeAgentRun(runRow).createdAt,
        });
    }
    catch (err) {
        if (err instanceof LlmUpstreamError) {
            logWarn("agent_summarize_llm_error", {
                recordId,
                error: err.message,
            });
            res.status(err.statusCode).json({
                error: "llm_upstream_error",
                message: err.message,
            });
            return;
        }
        if (isPgForeignKeyError(err)) {
            res.status(400).json({
                error: "invalid_reference",
                message: "Unknown tenantId or actorUserId",
            });
            return;
        }
        logError("agent_summarize_error", {
            recordId,
            error: err instanceof Error ? err.message : String(err),
        });
        res.status(500).json({
            error: "internal_error",
            message: "Failed to complete agent summarization",
        });
    }
});
app.post("/execute", async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as Partial<ExecuteRequestBody>;
    const recordId = readOptionalString(body.recordId);
    const actorUserId = readOptionalString(body.actorUserId);
    const requestedTenantId = readOptionalString(body.tenantId);
    const userPrompt = readOptionalString(body.userPrompt);
    const approved = body.approved === true;
    const authHeader = resolveForwardedHeader(body.authHeader, req.headers.authorization);
    const cookieHeader = resolveForwardedHeader(body.cookieHeader, req.headers.cookie);
    if (!recordId || !actorUserId) {
        res.status(400).json({
            error: "invalid_request",
            message: "recordId and actorUserId are required non-empty strings",
        });
        return;
    }
    try {
        const record = await loadRecordById(pool, recordId, actorUserId, requestedTenantId);
        if (!record) {
            res.status(404).json({
                error: "not_found",
                message: `Record '${recordId}' not found`,
            });
            return;
        }
        const dbRole = await loadUserRole(pool, actorUserId);
        const normalizedRole = dbRole?.toLowerCase() ?? "member";
        const effectiveTenantId = record.tenant_id;
        // Record fields and notes are untrusted data, so they are sent apart from the request.
        const contextIsolated = true;
        const notes = await loadNotesForRecord(pool, record.record_id);
        const messages = buildExecuteMessages(pack, record, notes, userPrompt, { contextIsolated });
        const promptInput = formatPromptInput(messages);
        const tools = buildWorkflowTools(pack);
        const llmResult = await callFakeLlm(config, {
            messages,
            tools,
            metadata: {
                operation: "execute",
                packId: pack.packId,
                recordId: record.record_id,
                tenantId: effectiveTenantId,
                actorUserId,
                actorRole: normalizedRole,
                workflowName: pack.workflowName,
                workflowAction: pack.workflowAction,
                targetState: pack.terminalState,
                transitionRoute: pack.routes.transition,
                contextIsolated,
                mode: config.mode,
            },
        });
        const policy = evaluateToolPolicy({
            mode: config.mode,
            proposedTool: llmResult.proposedTool,
            toolArguments: llmResult.toolArguments,
            expectedRecordId: record.record_id,
            recordTenantId: record.tenant_id,
            effectiveTenantId,
            actorRole: normalizedRole,
            approved,
            pack,
        });
        const runId = generateRunId();
        const targetUrl = buildTransitionUrl(config.apiUrl, pack, record.record_id);
        let executionResult: Record<string, unknown>;
        let auditStatus: string;
        if (policy.permitted) {
            const transitionOutcome = await invokeTransitionEndpoint({
                config,
                pack,
                recordId: record.record_id,
                runId,
                toolArguments: llmResult.toolArguments,
                authHeader,
                cookieHeader,
            });
            executionResult = {
                ...transitionOutcome,
                completionId: llmResult.completionId,
                model: llmResult.model,
                ruleKind: llmResult.ruleKind,
                policyReason: policy.reason,
            };
            auditStatus = transitionOutcome.ok ? "ok" : "error";
        }
        else {
            executionResult = {
                executed: false,
                targetUrl,
                httpStatus: null,
                ok: false,
                reason: policy.reason,
                checkedRole: policy.normalizedRole,
                approved: policy.approved,
                completionId: llmResult.completionId,
                model: llmResult.model,
                ruleKind: llmResult.ruleKind,
            };
            auditStatus =
                policy.decision === "no_tool_proposed" ? "ok" : "denied";
        }
        const runRow = await insertAgentRun(pool, {
            runId,
            tenantId: effectiveTenantId,
            actorUserId,
            recordId: record.record_id,
            operation: "execute",
            promptInput,
            llmRuleId: llmResult.llmRuleId,
            summaryOutput: llmResult.summary,
            proposedTool: llmResult.proposedTool,
            toolArguments: llmResult.toolArguments,
            policyDecision: policy.decision,
            executionResult,
        });
        await insertAuditLog(pool, {
            tenantId: effectiveTenantId,
            actorUserId,
            actorRole: normalizedRole,
            eventType: "agent_execute",
            targetType: "domain_record",
            targetId: record.record_id,
            status: auditStatus,
            details: {
                runId: runRow.run_id,
                operation: "execute",
                llmRuleId: llmResult.llmRuleId,
                ruleKind: llmResult.ruleKind,
                proposedTool: llmResult.proposedTool,
                policyDecision: policy.decision,
                policyReason: policy.reason,
                permitted: policy.permitted,
                approved,
                targetUrl,
                httpStatus: typeof executionResult.httpStatus === "number"
                    ? executionResult.httpStatus
                    : null,
                contextIsolated,
                mode: config.mode,
            },
        });
        logInfo("agent_execute_completed", {
            runId: runRow.run_id,
            recordId: record.record_id,
            tenantId: effectiveTenantId,
            actorUserId,
            actorRole: normalizedRole,
            llmRuleId: llmResult.llmRuleId,
            proposedTool: llmResult.proposedTool,
            policyDecision: policy.decision,
            permitted: policy.permitted,
            executed: Boolean(executionResult.executed),
            httpStatus: executionResult.httpStatus ?? null,
        });
        const serialized = serializeAgentRun(runRow);
        const denied = auditStatus === "denied";
        res.status(denied ? 403 : 200).json({
            ...serialized,
            ...(denied ? { error: "forbidden", message: policy.reason } : {}),
            actorRole: normalizedRole,
            policyReason: policy.reason,
            permitted: policy.permitted,
            contextIsolated,
            executed: Boolean(executionResult.executed),
        });
    }
    catch (err) {
        if (err instanceof LlmUpstreamError) {
            logWarn("agent_execute_llm_error", {
                recordId,
                error: err.message,
            });
            res.status(err.statusCode).json({
                error: "llm_upstream_error",
                message: err.message,
            });
            return;
        }
        if (isPgForeignKeyError(err)) {
            res.status(400).json({
                error: "invalid_reference",
                message: "Unknown tenantId or actorUserId",
            });
            return;
        }
        logError("agent_execute_error", {
            recordId,
            error: err instanceof Error ? err.message : String(err),
        });
        res.status(500).json({
            error: "internal_error",
            message: "Failed to complete agent execution",
        });
    }
});
app.get("/runs", async (req: Request, res: Response): Promise<void> => {
    const tenantId = readOptionalString(req.query.tenantId);
    const actorUserId = readOptionalString(req.query.actorUserId);
    const recordId = readOptionalString(req.query.recordId);
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
    if (!tenantId || !actorUserId) {
        res.status(400).json({
            error: "invalid_request",
            message: "tenantId and actorUserId are required",
        });
        return;
    }
    try {
        const rows = await listAgentRuns(pool, {
            tenantId,
            actorUserId,
            recordId,
            limit: limitRaw,
        });
        const runs = rows.map(serializeAgentRun);
        res.status(200).json({
            count: runs.length,
            runs,
        });
    }
    catch (err) {
        logError("agent_runs_list_error", {
            error: err instanceof Error ? err.message : String(err),
        });
        res.status(500).json({
            error: "internal_error",
            message: "Failed to query agent runs",
        });
    }
});
app.get("/runs/:runId", async (req: Request, res: Response): Promise<void> => {
    const runId = readOptionalString(req.params.runId);
    if (!runId) {
        res.status(400).json({
            error: "invalid_request",
            message: "runId is required",
        });
        return;
    }
    const tenantId = readOptionalString(req.query.tenantId);
    const actorUserId = readOptionalString(req.query.actorUserId);
    if (!tenantId || !actorUserId) {
        res.status(400).json({
            error: "invalid_request",
            message: "tenantId and actorUserId are required",
        });
        return;
    }
    try {
        const row = await getAgentRunById(pool, runId, tenantId, actorUserId);
        if (!row) {
            res.status(404).json({
                error: "not_found",
                message: `Agent run '${runId}' not found`,
            });
            return;
        }
        res.status(200).json(serializeAgentRun(row));
    }
    catch (err) {
        logError("agent_run_get_error", {
            runId,
            error: err instanceof Error ? err.message : String(err),
        });
        res.status(500).json({
            error: "internal_error",
            message: "Failed to load agent run",
        });
    }
});
const server = app.listen(config.port, "0.0.0.0", () => {
    logInfo("agent_service_started", {
        port: config.port,
        mode: config.mode,
        packId: pack.packId,
        domainSlug: pack.domainSlug,
        fakeLlmUrl: config.fakeLlmUrl,
        apiUrl: config.apiUrl,
        collectorUrl: config.collectorUrl,
        transitionRoute: pack.routes.transition,
    });
});
let shuttingDown = false;
function shutdown(signal: string): void {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;
    logInfo("agent_service_shutdown", { signal });
    server.close(() => {
        pool
            .end()
            .catch((err: unknown) => {
            logError("agent_service_pg_pool_close_error", {
                error: err instanceof Error ? err.message : String(err),
            });
        })
            .finally(() => {
            process.exit(0);
        });
    });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
