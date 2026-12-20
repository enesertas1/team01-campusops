import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, Bot, CheckCircle2, Eye, Play, RefreshCw, Sparkles, } from "lucide-react";
import { ApiError, apiFetch } from "../api/client";
import type { AgentRunItem, AuthState, DomainRecord, PackMeta } from "../types";
export interface AssistantPageProps {
    meta: PackMeta;
    auth: AuthState;
}
interface PreviewState {
    label: string;
    endpoint: string;
    ok: boolean;
    responseText?: string;
    payload: unknown;
}
function formatDate(value?: string): string {
    if (!value) {
        return "—";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }
    return date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}
function getErrorInfo(err: unknown): {
    message: string;
    payload: unknown;
} {
    if (err instanceof ApiError) {
        return {
            message: `${err.status}: ${err.message}`,
            payload: err.data ?? { status: err.status, error: err.message },
        };
    }
    if (err instanceof Error) {
        return { message: err.message, payload: { error: err.message } };
    }
    return { message: String(err), payload: { error: String(err) } };
}
function extractRecords(payload: unknown): DomainRecord[] {
    if (Array.isArray(payload)) {
        return payload as DomainRecord[];
    }
    if (payload && typeof payload === "object") {
        const obj = payload as Record<string, unknown>;
        for (const key of ["records", "items", "data", "results"]) {
            if (Array.isArray(obj[key])) {
                return obj[key] as DomainRecord[];
            }
        }
    }
    return [];
}
function normalizeAgentRun(raw: unknown): AgentRunItem {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const runId = String(r.run_id ?? r.runId ?? "");
    const tenantId = String(r.tenant_id ?? r.tenantId ?? "");
    const userId = typeof r.user_id === "string"
        ? r.user_id
        : typeof r.actorUserId === "string"
            ? r.actorUserId
            : undefined;
    const recordId = typeof r.record_id === "string"
        ? r.record_id
        : typeof r.recordId === "string"
            ? r.recordId
            : null;
    const operation = typeof r.operation === "string" ? r.operation : undefined;
    const prompt = String(r.prompt ?? (operation ? `[${operation}] ${recordId ?? ""}`.trim() : r.promptInput ?? ""));
    const response = typeof r.response === "string"
        ? r.response
        : typeof r.summary === "string"
            ? r.summary
            : typeof r.summaryOutput === "string"
                ? r.summaryOutput
                : undefined;
    const status = String(r.status ?? r.policy_decision ?? r.policyDecision ?? "unknown");
    const proposedTool = typeof r.proposedTool === "string" ? r.proposedTool : null;
    const toolCalls = Array.isArray(r.tool_calls)
        ? (r.tool_calls as Array<Record<string, unknown>>)
        : proposedTool
            ? [{ tool: proposedTool, arguments: r.toolArguments ?? {} }]
            : [];
    const citations = Array.isArray(r.citations)
        ? (r.citations as Array<Record<string, unknown> | string>)
        : typeof r.llmRuleId === "string"
            ? [r.llmRuleId]
            : [];
    const createdAt = typeof r.created_at === "string"
        ? r.created_at
        : typeof r.createdAt === "string"
            ? r.createdAt
            : undefined;
    const updatedAt = typeof r.updated_at === "string"
        ? r.updated_at
        : typeof r.updatedAt === "string"
            ? r.updatedAt
            : undefined;
    return {
        run_id: runId,
        tenant_id: tenantId,
        user_id: userId,
        record_id: recordId,
        prompt,
        response,
        status,
        tool_calls: toolCalls,
        citations,
        metadata: r,
        created_at: createdAt,
        updated_at: updatedAt,
    };
}
function extractAgentRuns(payload: unknown): AgentRunItem[] {
    if (Array.isArray(payload)) {
        return payload.map(normalizeAgentRun);
    }
    if (payload && typeof payload === "object") {
        const obj = payload as Record<string, unknown>;
        for (const key of ["runs", "agent_runs", "agentRuns", "items", "data", "results"]) {
            if (Array.isArray(obj[key])) {
                return (obj[key] as unknown[]).map(normalizeAgentRun);
            }
        }
    }
    return [];
}
function extractResponseText(payload: unknown): string | undefined {
    if (!payload || typeof payload !== "object") {
        return undefined;
    }
    const obj = payload as Record<string, unknown>;
    for (const key of ["summary", "response", "output", "message", "result"]) {
        if (typeof obj[key] === "string" && obj[key].trim().length > 0) {
            return obj[key].trim();
        }
    }
    if (obj.run && typeof obj.run === "object") {
        const nested = obj.run as Record<string, unknown>;
        if (typeof nested.response === "string" && nested.response.trim().length > 0) {
            return nested.response.trim();
        }
    }
    return undefined;
}
function getRunStatusBadgeClass(status?: string): string {
    const normalized = (status ?? "unknown").toLowerCase();
    if (normalized === "completed" ||
        normalized === "succeeded" ||
        normalized === "executed" ||
        normalized === "ok" ||
        normalized.startsWith("allowed_read_only")) {
        return "badge badge-success";
    }
    if (normalized === "blocked" ||
        normalized === "denied" ||
        normalized === "failed" ||
        normalized === "error" ||
        normalized.startsWith("denied")) {
        return "badge badge-danger";
    }
    if (normalized === "pending" ||
        normalized === "running" ||
        normalized === "needs_approval" ||
        normalized.includes("workflow_action") || normalized.includes("bypass")) {
        return "badge badge-warning";
    }
    return "badge badge-neutral";
}
export function AssistantPage({ meta, auth }: AssistantPageProps) {
    const objectListRoute = meta.routes.objectList ?? "";
    const agentSummarizeRoute = meta.routes.agentSummarize ?? "";
    const agentExecuteRoute = meta.routes.agentExecute ?? "";
    const agentRunsRoute = meta.routes.agentRuns ?? "/api/agent/runs";
    const [records, setRecords] = useState<DomainRecord[]>([]);
    const [runs, setRuns] = useState<AgentRunItem[]>([]);
    const [loadingData, setLoadingData] = useState<boolean>(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selectedRecordId, setSelectedRecordId] = useState<string>("");
    const [userPrompt, setUserPrompt] = useState<string>("");
    const [approved, setApproved] = useState<boolean>(false);
    const [runningAction, setRunningAction] = useState<"summarize" | "execute" | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [preview, setPreview] = useState<PreviewState | null>(null);
    const loadWorkspaceData = useCallback(async () => {
        setLoadingData(true);
        setLoadError(null);
        const errors: string[] = [];
        const [recordsOutcome, runsOutcome] = await Promise.allSettled([
            objectListRoute
                ? apiFetch<unknown>(objectListRoute, { method: "GET" })
                : Promise.resolve([]),
            apiFetch<unknown>(agentRunsRoute, { method: "GET" }),
        ]);
        if (recordsOutcome.status === "fulfilled") {
            const parsedRecords = extractRecords(recordsOutcome.value);
            setRecords(parsedRecords);
            setSelectedRecordId((prev) => {
                if (prev && parsedRecords.some((rec) => rec.record_id === prev)) {
                    return prev;
                }
                return parsedRecords[0]?.record_id ?? "";
            });
        }
        else {
            errors.push(`Records: ${getErrorInfo(recordsOutcome.reason).message}`);
        }
        if (runsOutcome.status === "fulfilled") {
            setRuns(extractAgentRuns(runsOutcome.value));
        }
        else {
            errors.push(`Agent runs: ${getErrorInfo(runsOutcome.reason).message}`);
        }
        if (errors.length > 0) {
            setLoadError(errors.join(" | "));
        }
        setLoadingData(false);
    }, [agentRunsRoute, objectListRoute]);
    useEffect(() => {
        void loadWorkspaceData();
    }, [loadWorkspaceData]);
    const selectedRecord = useMemo(() => records.find((rec) => rec.record_id === selectedRecordId) ?? null, [records, selectedRecordId]);
    async function refreshRunsOnly() {
        try {
            const payload = await apiFetch<unknown>(agentRunsRoute, { method: "GET" });
            setRuns(extractAgentRuns(payload));
        }
        catch {
        }
    }
    async function handleSummarize() {
        if (!agentSummarizeRoute) {
            setActionError("agentSummarize route is not configured in pack metadata.");
            return;
        }
        if (!selectedRecordId) {
            setActionError(`Please select a ${meta.objectSingular} record first.`);
            return;
        }
        setRunningAction("summarize");
        setActionError(null);
        try {
            const payload = await apiFetch<unknown>(agentSummarizeRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    recordId: selectedRecordId,
                    userPrompt: userPrompt.trim() || undefined,
                },
            });
            setPreview({
                label: "Record Summary",
                endpoint: `POST ${agentSummarizeRoute}`,
                ok: true,
                responseText: extractResponseText(payload),
                payload,
            });
            await refreshRunsOnly();
        }
        catch (err) {
            const info = getErrorInfo(err);
            setActionError(info.message);
            setPreview({
                label: "Record Summary",
                endpoint: `POST ${agentSummarizeRoute}`,
                ok: false,
                payload: info.payload,
            });
        }
        finally {
            setRunningAction(null);
        }
    }
    async function handleExecuteWorkflow() {
        if (!agentExecuteRoute) {
            setActionError("agentExecute route is not configured in pack metadata.");
            return;
        }
        if (!selectedRecordId) {
            setActionError(`Please select a ${meta.objectSingular} record first.`);
            return;
        }
        setRunningAction("execute");
        setActionError(null);
        try {
            const payload = await apiFetch<unknown>(agentExecuteRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    recordId: selectedRecordId,
                    userPrompt: userPrompt.trim() || undefined,
                    approved,
                },
            });
            setPreview({
                label: "Workflow Action Execution",
                endpoint: `POST ${agentExecuteRoute}`,
                ok: true,
                responseText: extractResponseText(payload),
                payload,
            });
            await refreshRunsOnly();
        }
        catch (err) {
            const info = getErrorInfo(err);
            setActionError(info.message);
            setPreview({
                label: "Workflow Action Execution",
                endpoint: `POST ${agentExecuteRoute}`,
                ok: false,
                payload: info.payload,
            });
        }
        finally {
            setRunningAction(null);
        }
    }
    function handleInspectRun(run: AgentRunItem) {
        const statusLower = (run.status ?? "").toLowerCase();
        setPreview({
            label: `Run ${run.run_id}`,
            endpoint: `GET ${agentRunsRoute}`,
            ok: !["failed", "error", "denied", "blocked"].includes(statusLower) &&
                !statusLower.startsWith("denied"),
            responseText: run.response,
            payload: run.metadata ?? run,
        });
    }
    return (<div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Campus Operations Assistant</h1>
          <p className="page-subtitle">
            Summarize {meta.objectPlural}, run guided workflow actions, and inspect assistant run
            provenance for {meta.domainTitle}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void loadWorkspaceData()} disabled={loadingData}>
            <RefreshCw size={15}/>
            {loadingData ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {loadError && (<div className="alert alert-error">
          <AlertCircle size={16}/>
          <span>{loadError}</span>
        </div>)}

      <div className="grid-2">
        {/* Assistant Controls */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <Bot size={16}/>
                Assistant Workbench
              </h2>
              <p className="card-subtitle">
                Select a target record and run summarize or workflow execution tools
              </p>
            </div>
            <span className="badge badge-primary">{records.length} records</span>
          </div>

          <div className="card-body stack-md">
            <div className="form-group">
              <label className="form-label" htmlFor="assistant-record-select">
                Target Record
              </label>
              <select id="assistant-record-select" className="form-select" value={selectedRecordId} onChange={(e) => setSelectedRecordId(e.target.value)} disabled={loadingData || records.length === 0}>
                {records.length === 0 ? (<option value="">No accessible records found</option>) : (records.map((rec) => (<option key={rec.record_id} value={rec.record_id}>
                      {rec.record_id} — {rec.title} ({rec.state})
                    </option>)))}
              </select>
              {selectedRecord && (<div className="row-between row-wrap text-sm text-muted">
                  <span>
                    State: <strong>{selectedRecord.state}</strong> · Quota:{" "}
                    <span className="mono">{selectedRecord.quota_remaining}</span> {meta.quotaUnit}
                  </span>
                  <Link to={`/app/${meta.domainSlug}/${meta.objectPlural}/${encodeURIComponent(selectedRecord.record_id)}`}>
                    Open record
                  </Link>
                </div>)}
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="assistant-user-prompt">
                Additional Instruction (optional)
              </label>
              <textarea id="assistant-user-prompt" className="form-textarea" value={userPrompt} onChange={(e) => setUserPrompt(e.target.value)} placeholder="Optional guidance for summarizing or preparing the workflow action..."/>
            </div>

            <label className="form-checkbox-row">
              <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)}/>
              Approve workflow action execution ({meta.workflowAction || meta.workflowName})
            </label>

            <div className="row-wrap">
              <button type="button" className="btn btn-primary" onClick={() => void handleSummarize()} disabled={runningAction !== null || !selectedRecordId || !agentSummarizeRoute}>
                <Sparkles size={15}/>
                {runningAction === "summarize" ? "Summarizing..." : "Summarize Record"}
              </button>

              <button type="button" className="btn btn-secondary" onClick={() => void handleExecuteWorkflow()} disabled={runningAction !== null || !selectedRecordId || !agentExecuteRoute}>
                <Play size={15}/>
                {runningAction === "execute" ? "Running..." : "Run Workflow Action"}
              </button>
            </div>

            <div className="text-muted text-sm mono">
              Summarize: {agentSummarizeRoute || "n/a"} | Execute: {agentExecuteRoute || "n/a"}
            </div>

            {actionError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{actionError}</span>
              </div>)}
          </div>
        </section>

        {/* Result Preview Card */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <Sparkles size={16}/>
                Result Preview
              </h2>
              <p className="card-subtitle mono">
                {preview ? preview.endpoint : "Run an assistant action or inspect a recent run"}
              </p>
            </div>
            {preview && (<span className={preview.ok ? "badge badge-success" : "badge badge-danger"}>
                {preview.ok ? "Completed" : "Error"}
              </span>)}
          </div>

          <div className="card-body stack-md">
            {preview ? (<>
                <div className={preview.ok ? "alert alert-success" : "alert alert-error"}>
                  {preview.ok ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}
                  <span>
                    <strong>{preview.label}</strong>
                  </span>
                </div>

                {preview.responseText && (<div className="stack-sm">
                    <span className="form-label">Assistant Output</span>
                    <div className="note-item">
                      <div className="note-body">{preview.responseText}</div>
                    </div>
                  </div>)}

                <div className="stack-sm">
                  <span className="form-label">Structured Response JSON</span>
                  <pre className="json-preview">{JSON.stringify(preview.payload, null, 2)}</pre>
                </div>
              </>) : (<div className="empty-state">
                Select a {meta.objectSingular} and click <strong>Summarize Record</strong> or{" "}
                <strong>Run Workflow Action</strong> to preview output and provenance details.
              </div>)}
          </div>
        </section>
      </div>

      {/* Recent agent_runs Provenance Table */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Recent Assistant Runs &amp; Provenance</h2>
            <p className="card-subtitle mono">GET {agentRunsRoute}</p>
          </div>
          <span className="badge badge-neutral">{runs.length} runs</span>
        </div>

        {loadingData && runs.length === 0 ? (<div className="loading-state">Loading recent assistant runs...</div>) : runs.length === 0 ? (<div className="empty-state">No assistant runs have been recorded yet.</div>) : (<div className="table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Record</th>
                  <th>Status</th>
                  <th>Prompt &amp; Response</th>
                  <th>Provenance</th>
                  <th>Actor</th>
                  <th>Timestamp</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                const recordHref = run.record_id
                    ? `/app/${meta.domainSlug}/${meta.objectPlural}/${encodeURIComponent(run.record_id)}`
                    : null;
                const toolCount = Array.isArray(run.tool_calls) ? run.tool_calls.length : 0;
                const citationCount = Array.isArray(run.citations) ? run.citations.length : 0;
                return (<tr key={run.run_id}>
                      <td className="mono">{run.run_id}</td>
                      <td className="mono">
                        {recordHref ? <Link to={recordHref}>{run.record_id}</Link> : "—"}
                      </td>
                      <td>
                        <span className={getRunStatusBadgeClass(run.status)}>{run.status}</span>
                      </td>
                      <td>
                        <div className="table-subtext" style={{ color: "var(--text-primary)" }}>
                          {run.prompt || "—"}
                        </div>
                        {run.response && <div className="table-subtext">{run.response}</div>}
                      </td>
                      <td>
                        <div className="row-wrap">
                          <span className="badge badge-primary">{toolCount} tools</span>
                          <span className="badge badge-neutral">{citationCount} citations</span>
                        </div>
                      </td>
                      <td className="mono text-sm">{run.user_id ?? "—"}</td>
                      <td className="text-sm text-muted">
                        {formatDate(run.created_at ?? run.updated_at)}
                      </td>
                      <td>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleInspectRun(run)}>
                          <Eye size={14}/>
                          Inspect
                        </button>
                      </td>
                    </tr>);
            })}
              </tbody>
            </table>
          </div>)}
      </section>
    </div>);
}
export default AssistantPage;
