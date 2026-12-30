import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, Download, FileText, Layers, MessageSquare, Paperclip, Play, RefreshCw, Tag, } from "lucide-react";
import { ApiError, apiFetch, expandRoute } from "../api/client";
import { PreviewSample } from "../components/PreviewSample";
import type { ArtifactItem, AuthState, DomainRecord, PackMeta, QuotaLedgerEntry, RecordNote, WorkflowTransition, } from "../types";
export interface RecordDetailPageProps {
    meta: PackMeta;
    auth: AuthState;
}
interface ParsedDetail {
    record: DomainRecord | null;
    notes?: RecordNote[];
    artifacts?: ArtifactItem[];
    transitions: WorkflowTransition[];
    ledger: QuotaLedgerEntry[];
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
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}
function formatBytes(bytes?: number): string {
    if (typeof bytes !== "number" || Number.isNaN(bytes) || bytes < 0) {
        return "";
    }
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function getStateBadgeClass(state: string, meta: PackMeta): string {
    const normalized = state.toLowerCase();
    if (state === meta.terminalState || normalized === meta.terminalState.toLowerCase()) {
        return "badge badge-success";
    }
    if (state === meta.interimState || normalized === meta.interimState.toLowerCase()) {
        return "badge badge-warning";
    }
    if (normalized.includes("reject") ||
        normalized.includes("cancel") ||
        normalized.includes("deny") ||
        normalized.includes("fail")) {
        return "badge badge-danger";
    }
    if (normalized === "draft" || normalized === "new") {
        return "badge badge-neutral";
    }
    return "badge badge-primary";
}
function getErrorMessage(err: unknown): string {
    if (err instanceof ApiError) {
        return `${err.status}: ${err.message}`;
    }
    if (err instanceof Error) {
        return err.message;
    }
    return String(err);
}
function parseDetailPayload(payload: unknown): ParsedDetail {
    if (!payload || typeof payload !== "object") {
        return { record: null, transitions: [], ledger: [] };
    }
    const obj = payload as Record<string, unknown>;
    let record: DomainRecord | null = null;
    let notes: RecordNote[] | undefined;
    if (obj.record && typeof obj.record === "object") {
        record = obj.record as DomainRecord;
        if (Array.isArray(obj.notes)) {
            notes = obj.notes as RecordNote[];
        }
        else if (Array.isArray(obj.record_notes)) {
            notes = obj.record_notes as RecordNote[];
        }
        else if (Array.isArray(obj.recordNotes)) {
            notes = obj.recordNotes as RecordNote[];
        }
    }
    else if (typeof obj.record_id === "string") {
        record = obj as unknown as DomainRecord;
        if (Array.isArray(obj.record_notes)) {
            notes = obj.record_notes as RecordNote[];
        }
        else if (Array.isArray(obj.recordNotes)) {
            notes = obj.recordNotes as RecordNote[];
        }
    }
    const artifacts = Array.isArray(obj.artifacts) ? (obj.artifacts as ArtifactItem[]) : undefined;
    let transitions: WorkflowTransition[] = [];
    if (Array.isArray(obj.transitions)) {
        transitions = obj.transitions as WorkflowTransition[];
    }
    else if (Array.isArray(obj.workflow_transitions)) {
        transitions = obj.workflow_transitions as WorkflowTransition[];
    }
    let ledger: QuotaLedgerEntry[] = [];
    if (Array.isArray(obj.ledger)) {
        ledger = obj.ledger as QuotaLedgerEntry[];
    }
    else if (Array.isArray(obj.quota_ledger)) {
        ledger = obj.quota_ledger as QuotaLedgerEntry[];
    }
    else if (Array.isArray(obj.quotaLedger)) {
        ledger = obj.quotaLedger as QuotaLedgerEntry[];
    }
    return { record, notes, artifacts, transitions, ledger };
}
function extractArray<T>(payload: unknown, keys: string[]): T[] {
    if (Array.isArray(payload)) {
        return payload as T[];
    }
    if (payload && typeof payload === "object") {
        const obj = payload as Record<string, unknown>;
        for (const key of keys) {
            if (Array.isArray(obj[key])) {
                return obj[key] as T[];
            }
        }
    }
    return [];
}
function resolveArtifactDownloadUrl(meta: PackMeta, artifact: ArtifactItem): string {
    if (artifact.download_url) {
        return artifact.download_url;
    }
    if (meta.routes.artifactDownload) {
        return expandRoute(meta.routes.artifactDownload, {
            id: artifact.artifact_id,
            artifactId: artifact.artifact_id,
            filename: artifact.filename,
        });
    }
    if (meta.routes.artifactDetail) {
        return expandRoute(meta.routes.artifactDetail, { id: artifact.artifact_id });
    }
    return `/api/artifacts/${encodeURIComponent(artifact.artifact_id)}/download`;
}
export function RecordDetailPage({ meta, auth }: RecordDetailPageProps) {
    const { id } = useParams<{
        id: string;
    }>();
    const [record, setRecord] = useState<DomainRecord | null>(null);
    const [notes, setNotes] = useState<RecordNote[]>([]);
    const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
    const [transitions, setTransitions] = useState<WorkflowTransition[]>([]);
    const [ledger, setLedger] = useState<QuotaLedgerEntry[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    // Workflow transition form
    const [targetState, setTargetState] = useState<string>(meta.interimState);
    const [transitionReason, setTransitionReason] = useState<string>("");
    const [transitioning, setTransitioning] = useState<boolean>(false);
    const [transitionError, setTransitionError] = useState<string | null>(null);
    const [transitionResult, setTransitionResult] = useState<unknown>(null);
    // Quota reservation form
    const [reserveAmount, setReserveAmount] = useState<string>("1");
    const [reserveReason, setReserveReason] = useState<string>("");
    const [idempotencyKey, setIdempotencyKey] = useState<string>("");
    const [reserving, setReserving] = useState<boolean>(false);
    const [reserveError, setReserveError] = useState<string | null>(null);
    const [reserveResult, setReserveResult] = useState<unknown>(null);
    // Add-note form
    const [noteBody, setNoteBody] = useState<string>("");
    const [contentFormat, setContentFormat] = useState<string>("plain");
    const [isInternal, setIsInternal] = useState<boolean>(false);
    const [addingNote, setAddingNote] = useState<boolean>(false);
    const [noteError, setNoteError] = useState<string | null>(null);
    const [noteNotice, setNoteNotice] = useState<string | null>(null);
    const listHref = `/app/${meta.domainSlug}/${meta.objectPlural}`;
    const detailUrl = id && meta.routes.objectDetail
        ? expandRoute(meta.routes.objectDetail, { id })
        : "";
    const transitionUrl = id && meta.routes.transition
        ? expandRoute(meta.routes.transition, { id })
        : "";
    const reserveUrl = id && meta.routes.reserve
        ? expandRoute(meta.routes.reserve, { id })
        : "";
    const notesUrl = detailUrl ? `${detailUrl}/notes` : "";
    const tenantName = useMemo(() => {
        if (!record) {
            return "";
        }
        const tenant = meta.tenants.find((t) => t.tenantId === record.tenant_id);
        return tenant ? `${tenant.code} · ${tenant.displayName}` : record.tenant_id;
    }, [meta.tenants, record]);
    const candidateStates = useMemo(() => {
        const ordered = new Set<string>([meta.interimState, meta.terminalState, "draft"]);
        if (record?.state) {
            ordered.add(record.state);
        }
        return Array.from(ordered).filter((value) => value.trim().length > 0);
    }, [meta.interimState, meta.terminalState, record?.state]);
    const loadRecordDetail = useCallback(async () => {
        if (!id) {
            setError("Missing record identifier in route.");
            setLoading(false);
            return;
        }
        if (!detailUrl) {
            setError("objectDetail route is not configured in pack metadata.");
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const payload = await apiFetch<unknown>(detailUrl, { method: "GET" });
            const parsed = parseDetailPayload(payload);
            setRecord(parsed.record);
            setTransitions(parsed.transitions);
            setLedger(parsed.ledger);
            if (parsed.record) {
                const nextSuggested = parsed.record.state === meta.interimState
                    ? meta.terminalState
                    : parsed.record.state === meta.terminalState
                        ? meta.terminalState
                        : meta.interimState;
                setTargetState(nextSuggested);
            }
            if (parsed.notes !== undefined) {
                setNotes(parsed.notes);
            }
            else if (notesUrl) {
                try {
                    const notesPayload = await apiFetch<unknown>(notesUrl, { method: "GET" });
                    setNotes(extractArray<RecordNote>(notesPayload, ["notes", "items", "data"]));
                }
                catch {
                    setNotes([]);
                }
            }
            else {
                setNotes([]);
            }
            if (parsed.artifacts !== undefined) {
                setArtifacts(parsed.artifacts);
            }
            else if (meta.routes.artifactList) {
                try {
                    const artifactPayload = await apiFetch<unknown>(`${meta.routes.artifactList}?record_id=${encodeURIComponent(id)}`, { method: "GET" });
                    const allArtifacts = extractArray<ArtifactItem>(artifactPayload, [
                        "artifacts",
                        "items",
                        "data",
                    ]);
                    const filtered = allArtifacts.filter((item) => !item.record_id || item.record_id === id);
                    setArtifacts(filtered);
                }
                catch {
                    setArtifacts([]);
                }
            }
            else {
                setArtifacts([]);
            }
        }
        catch (err) {
            setRecord(null);
            setTransitions([]);
            setLedger([]);
            setNotes([]);
            setArtifacts([]);
            setError(getErrorMessage(err));
        }
        finally {
            setLoading(false);
        }
    }, [detailUrl, id, meta.interimState, meta.routes.artifactList, meta.terminalState, notesUrl]);
    useEffect(() => {
        void loadRecordDetail();
    }, [loadRecordDetail]);
    async function handleTransitionSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!transitionUrl) {
            setTransitionError("transition route is not configured.");
            return;
        }
        setTransitioning(true);
        setTransitionError(null);
        setTransitionResult(null);
        try {
            const res = await apiFetch<unknown>(transitionUrl, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    target_state: targetState,
                    to_state: targetState,
                    reason: transitionReason.trim() || undefined,
                },
            });
            setTransitionResult(res ?? { status: "transitioned", target_state: targetState });
            setTransitionReason("");
            await loadRecordDetail();
        }
        catch (err) {
            setTransitionError(getErrorMessage(err));
            if (err instanceof ApiError && err.data !== undefined) {
                setTransitionResult(err.data);
            }
        }
        finally {
            setTransitioning(false);
        }
    }
    async function handleReserveSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!reserveUrl) {
            setReserveError("reserve route is not configured.");
            return;
        }
        const parsedAmount = Number(reserveAmount);
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            setReserveError("Reservation amount must be a positive number.");
            return;
        }
        setReserving(true);
        setReserveError(null);
        setReserveResult(null);
        try {
            const res = await apiFetch<unknown>(reserveUrl, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    amount: parsedAmount,
                    reason: reserveReason.trim() || undefined,
                    idempotency_key: idempotencyKey.trim() || undefined,
                },
            });
            setReserveResult(res ?? { status: "reserved", amount: parsedAmount });
            setReserveReason("");
            await loadRecordDetail();
        }
        catch (err) {
            setReserveError(getErrorMessage(err));
            if (err instanceof ApiError && err.data !== undefined) {
                setReserveResult(err.data);
            }
        }
        finally {
            setReserving(false);
        }
    }
    async function handleAddNoteSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!notesUrl) {
            setNoteError("Notes endpoint is not available.");
            return;
        }
        if (!noteBody.trim()) {
            setNoteError("Note body cannot be empty.");
            return;
        }
        setAddingNote(true);
        setNoteError(null);
        setNoteNotice(null);
        try {
            await apiFetch<unknown>(notesUrl, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    body: noteBody.trim(),
                    content_format: contentFormat,
                    is_internal: Boolean(record?.canUseInternalNotes && isInternal),
                },
            });
            setNoteBody("");
            setIsInternal(false);
            setNoteNotice("Note added.");
            await loadRecordDetail();
        }
        catch (err) {
            setNoteError(getErrorMessage(err));
        }
        finally {
            setAddingNote(false);
        }
    }
    return (<div className="stack-lg">
      {/* Header & Navigation */}
      <div className="page-header">
        <div className="stack-sm">
          <div>
            <Link to={listHref} className="btn btn-ghost btn-sm" style={{ paddingLeft: 0 }}>
              <ArrowLeft size={14}/>
              Back to {meta.objectPlural}
            </Link>
          </div>
          <div className="row-wrap">
            <h1 className="page-title">{record ? record.title : `Record ${id ?? ""}`}</h1>
            {record && (<span className={getStateBadgeClass(record.state, meta)}>{record.state}</span>)}
            {record?.visibility && (<span className="badge badge-neutral">{record.visibility}</span>)}
            {record?.record_tag && (<span className="badge badge-primary">
                <Tag size={11}/>
                {record.record_tag}
              </span>)}
          </div>
          <p className="page-subtitle mono">
            {record?.record_id ?? id ?? "—"} · GET {detailUrl || "unconfigured"}
          </p>
        </div>

        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void loadRecordDetail()} disabled={loading}>
            <RefreshCw size={15}/>
            Refresh
          </button>
        </div>
      </div>

      {error && (<div className="alert alert-error">
          <AlertCircle size={16}/>
          <span>{error}</span>
        </div>)}

      {loading && !record ? (<div className="card">
          <div className="loading-state">Loading record details...</div>
        </div>) : !record ? (<div className="card">
          <div className="empty-state">Record could not be loaded.</div>
        </div>) : (<>
          {/* Key Record Metrics */}
          <div className="stats-grid">
            <div className="stat-card">
              <span className="stat-label">Workflow State</span>
              <span className="stat-value">{record.state}</span>
              <span className="stat-meta">{meta.workflowName}</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Quota Remaining</span>
              <span className="stat-value">{record.quota_remaining}</span>
              <span className="stat-meta">{meta.quotaUnit}</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Tenant</span>
              <span className="stat-value" style={{ fontSize: 16 }}>
                {tenantName}
              </span>
              <span className="stat-meta mono">{record.tenant_id}</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Owner</span>
              <span className="stat-value mono" style={{ fontSize: 15 }}>
                {record.owner_user_id}
              </span>
              <span className="stat-meta">
                Updated {formatDate(record.updated_at ?? record.created_at)}
              </span>
            </div>
          </div>

          {/* Summary & Metadata */}
          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <FileText size={16}/>
                  Summary &amp; Overview
                </h2>
                <span className="text-muted text-sm row">
                  <Clock size={13}/>
                  Created {formatDate(record.created_at)}
                </span>
              </div>
              <div className="card-body stack-md">
                <div className="stack-sm">
                  <span className="form-label">Summary</span>
                  <p className="text-secondary">
                    {record.summary || "No summary provided for this record."}
                  </p>
                </div>

                {record.notes && (<>
                    <hr className="divider"/>
                    <div className="stack-sm">
                      <span className="form-label">Record Intake Notes</span>
                      {/* F0x: record.notes is free-text supplied by any caller with 'edit' access
                          and was previously injected as raw HTML; .note-body already preserves
                          line breaks (white-space: pre-wrap), so plain text rendering is lossless. */}
                      {(<div className="note-body">{record.notes}</div>)}
                    </div>
                  </>)}
              </div>
            </section>

            <section className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <Layers size={16}/>
                  Metadata JSON
                </h2>
              </div>
              <div className="card-body">
                <pre className="json-preview">
                  {JSON.stringify(record.metadata ?? {}, null, 2)}
                </pre>
              </div>
            </section>
          </div>

          {/* Workflow Transition & Quota Reservation */}
          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <Play size={16}/>
                    {meta.workflowName}
                  </h2>
                  <p className="card-subtitle mono">POST {transitionUrl || "unconfigured"}</p>
                </div>
                <span className={getStateBadgeClass(record.state, meta)}>{record.state}</span>
              </div>
              <div className="card-body stack-md">
                {record.canTransition ? <form className="stack-md" onSubmit={(e) => void handleTransitionSubmit(e)}>
                  <div className="form-group">
                    <label className="form-label" htmlFor="transition-target-state">
                      Target State
                    </label>
                    <select id="transition-target-state" className="form-select" value={targetState} onChange={(e) => setTargetState(e.target.value)}>
                      {candidateStates.map((st) => (<option key={st} value={st}>
                          {st}
                        </option>))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label" htmlFor="transition-reason">
                      Reason (optional)
                    </label>
                    <input id="transition-reason" type="text" className="form-input" value={transitionReason} onChange={(e) => setTransitionReason(e.target.value)} placeholder="Review decision or operational note"/>
                  </div>

                  <div>
                    <button type="submit" className="btn btn-primary" disabled={transitioning || !transitionUrl}>
                      <Play size={15}/>
                      {transitioning ? "Submitting..." : meta.workflowAction || "Transition State"}
                    </button>
                  </div>
                </form> : <p className="text-secondary">Only the owner, a custodian or an administrator can change this record's state.</p>}

                {transitionError && (<div className="alert alert-error">
                    <AlertCircle size={16}/>
                    <span>{transitionError}</span>
                  </div>)}

                {transitionResult !== null && (<div className="stack-sm">
                    {!transitionError && (<div className="alert alert-success">
                        <CheckCircle2 size={16}/>
                        <span>Workflow transition completed.</span>
                      </div>)}
                    <pre className="json-preview">
                      {JSON.stringify(transitionResult, null, 2)}
                    </pre>
                  </div>)}
              </div>
            </section>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <Layers size={16}/>
                    Reserve Quota ({meta.quotaUnit})
                  </h2>
                  <p className="card-subtitle mono">POST {reserveUrl || "unconfigured"}</p>
                </div>
                <span className="badge badge-primary">
                  {record.quota_remaining} {meta.quotaUnit} left
                </span>
              </div>
              <div className="card-body stack-md">
                <form className="stack-md" onSubmit={(e) => void handleReserveSubmit(e)}>
                  <div className="form-grid">
                    <div className="form-group">
                      <label className="form-label" htmlFor="reserve-amount">
                        Amount ({meta.quotaUnit})
                      </label>
                      <input id="reserve-amount" type="number" min={1} className="form-input" value={reserveAmount} onChange={(e) => setReserveAmount(e.target.value)} required/>
                    </div>

                    <div className="form-group">
                      <label className="form-label" htmlFor="reserve-idempotency">
                        Idempotency Key (optional)
                      </label>
                      <div className="row">
                        <input id="reserve-idempotency" type="text" className="form-input" value={idempotencyKey} onChange={(e) => setIdempotencyKey(e.target.value)} placeholder="e.g. req-001"/>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setIdempotencyKey(`res-${record.record_id}-${Date.now()}`)}>
                          Gen
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="form-label" htmlFor="reserve-reason">
                      Reason (optional)
                    </label>
                    <input id="reserve-reason" type="text" className="form-input" value={reserveReason} onChange={(e) => setReserveReason(e.target.value)} placeholder="Purpose for reserving quota"/>
                  </div>

                  <div>
                    <button type="submit" className="btn btn-primary" disabled={reserving || !reserveUrl}>
                      <Layers size={15}/>
                      {reserving ? "Reserving..." : `Reserve ${meta.quotaUnit}`}
                    </button>
                  </div>
                </form>

                {reserveError && (<div className="alert alert-error">
                    <AlertCircle size={16}/>
                    <span>{reserveError}</span>
                  </div>)}

                {reserveResult !== null && (<div className="stack-sm">
                    {!reserveError && (<div className="alert alert-success">
                        <CheckCircle2 size={16}/>
                        <span>Quota reservation submitted.</span>
                      </div>)}
                    <pre className="json-preview">
                      {JSON.stringify(reserveResult, null, 2)}
                    </pre>
                  </div>)}
              </div>
            </section>
          </div>

          {/* Notes & Artifacts */}
          <div className="grid-2">
            {/* Notes List + Add-Note Form */}
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <MessageSquare size={16}/>
                    Notes
                  </h2>
                  <p className="card-subtitle mono">POST {notesUrl || "unconfigured"}</p>
                </div>
                <span className="badge badge-neutral">{notes.length} notes</span>
              </div>
              <div className="card-body stack-md">
                {notes.length === 0 ? (<div className="empty-state" style={{ padding: "18px 12px" }}>
                    No notes recorded on this {meta.objectSingular} yet.
                  </div>) : (<div className="note-list">
                    {notes.map((note) => (<div key={note.note_id} className="note-item">
                        <div className="note-meta">
                          <span className="row-wrap">
                            <strong className="mono">{note.author_user_id}</strong>
                            {note.is_internal && (<span className="badge badge-warning">Internal</span>)}
                            {note.content_format && (<span className="badge badge-neutral">{note.content_format}</span>)}
                          </span>
                          <span>{formatDate(note.created_at)}</span>
                        </div>
                        {/* F0x: note.body is free text any user with note-write access can submit
                            (author_user_id is not the viewer) and was previously injected as raw
                            HTML regardless of content_format - a stored XSS via any note author. */}
                        {(<div className="note-body" data-content-format={note.content_format || "plain"}>{note.body}</div>)}
                      </div>))}
                  </div>)}

                <hr className="divider"/>

                <form className="stack-md" onSubmit={(e) => void handleAddNoteSubmit(e)}>
                  <div className="form-group">
                    <label className="form-label" htmlFor="add-note-body">
                      Add Note
                    </label>
                    <textarea id="add-note-body" className="form-textarea" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Write a comment or operational update..." required/>
                  </div>

                  <div className="row-between row-wrap">
                    <div className="row-wrap">
                      <select className="form-select" style={{ width: 140 }} value={contentFormat} onChange={(e) => setContentFormat(e.target.value)} aria-label="Note content format">
                        <option value="plain">plain</option>
                        <option value="markdown">markdown</option>
                        <option value="text/html">text/html</option>
                      </select>

                      {record.canUseInternalNotes && (<label className="form-checkbox-row">
                        <input type="checkbox" checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)}/>
                        Internal note
                      </label>)}
                    </div>

                    <button type="submit" className="btn btn-primary btn-sm" disabled={addingNote || !notesUrl}>
                      <MessageSquare size={14}/>
                      {addingNote ? "Posting..." : "Post Note"}
                    </button>
                  </div>

                  {noteError && (<div className="alert alert-error">
                      <AlertCircle size={16}/>
                      <span>{noteError}</span>
                    </div>)}
                  {noteNotice && (<div className="alert alert-success">
                      <CheckCircle2 size={16}/>
                      <span>{noteNotice}</span>
                    </div>)}
                </form>
              </div>
            </section>

            {/* Artifacts List */}
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <Paperclip size={16}/>
                    Attached Artifacts
                  </h2>
                  <p className="card-subtitle">Files and generated documents linked to this record</p>
                </div>
                <span className="badge badge-neutral">{artifacts.length} files</span>
              </div>
              <div className="card-body">
                {artifacts.length === 0 ? (<div className="empty-state" style={{ padding: "24px 12px" }}>
                    No artifacts attached to this {meta.objectSingular}.
                  </div>) : (<div className="artifact-list">
                    {artifacts.map((artifact) => {
                    const downloadHref = resolveArtifactDownloadUrl(meta, artifact);
                    const sizeLabel = formatBytes(artifact.size_bytes);
                    return (<div key={artifact.artifact_id} className="artifact-item">
                          <div className="artifact-info">
                            <span className="artifact-name">{artifact.filename}</span>
                            <div className="artifact-meta">
                              <span className="mono">{artifact.artifact_id}</span>
                              {artifact.mime_type && <span>{artifact.mime_type}</span>}
                              {sizeLabel && <span>{sizeLabel}</span>}
                              {artifact.created_at && (<span>{formatDate(artifact.created_at)}</span>)}
                            </div>
                          </div>
                          <a href={downloadHref} className="btn btn-secondary btn-sm" target="_blank" rel="noreferrer">
                            <Download size={14}/>
                            Download
                          </a>
                        </div>);
                })}
                  </div>)}
              </div>
            </section>
          </div>

          {/* Optional History Tables if returned by API */}
          {(transitions.length > 0 || ledger.length > 0) && (<div className="grid-2">
              {transitions.length > 0 && (<section className="card">
                  <div className="card-header">
                    <h2 className="card-title">Workflow History</h2>
                    <span className="badge badge-neutral">{transitions.length}</span>
                  </div>
                  <div className="table-wrapper">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Transition</th>
                          <th>Actor</th>
                          <th>Reason</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {transitions.map((item) => (<tr key={String(item.transition_id)}>
                            <td>
                              <span className="badge badge-neutral">{item.from_state}</span>{" "}
                              →{" "}
                              <span className={getStateBadgeClass(item.to_state, meta)}>
                                {item.to_state}
                              </span>
                            </td>
                            <td className="mono">{item.actor_user_id ?? "—"}</td>
                            <td className="text-sm text-secondary">{item.reason ?? "—"}</td>
                            <td className="text-sm text-muted">{formatDate(item.created_at)}</td>
                          </tr>))}
                      </tbody>
                    </table>
                  </div>
                </section>)}

              {ledger.length > 0 && (<section className="card">
                  <div className="card-header">
                    <h2 className="card-title">Quota Ledger</h2>
                    <span className="badge badge-neutral">{ledger.length}</span>
                  </div>
                  <div className="table-wrapper">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Delta</th>
                          <th>Balance</th>
                          <th>Reason</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledger.map((entry) => (<tr key={String(entry.ledger_id)}>
                            <td className="mono">{entry.delta}</td>
                            <td className="mono">{entry.balance_after ?? "—"}</td>
                            <td className="text-sm text-secondary">{entry.reason ?? "—"}</td>
                            <td className="text-sm text-muted">{formatDate(entry.created_at)}</td>
                          </tr>))}
                      </tbody>
                    </table>
                  </div>
                </section>)}
            </div>)}

          <PreviewSample meta={meta}/>
        </>)}
    </div>);
}
export default RecordDetailPage;
