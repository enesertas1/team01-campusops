import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Code2, FileText, Plus, RefreshCw, Search, } from "lucide-react";
import { ApiError, apiFetch } from "../api/client";
import type { AuthState, DomainRecord, PackMeta } from "../types";
export interface RecordsPageProps {
    meta: PackMeta;
    auth: AuthState;
}
const DEFAULT_GRAPHQL_QUERY = `query ListRecords {
  records {
    record_id
    tenant_id
    title
    summary
    state
    quota_remaining
    visibility
  }
}`;
function formatLabel(value: string): string {
    return value
        .replace(/[_-]+/g, " ")
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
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
function extractCreatedRecordId(payload: unknown): string | null {
    if (!payload || typeof payload !== "object") {
        return null;
    }
    const obj = payload as Record<string, unknown>;
    if (typeof obj.record_id === "string") {
        return obj.record_id;
    }
    if (obj.record && typeof obj.record === "object") {
        const nested = obj.record as Record<string, unknown>;
        if (typeof nested.record_id === "string") {
            return nested.record_id;
        }
    }
    return null;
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
export function RecordsPage({ meta, auth }: RecordsPageProps) {
    const [records, setRecords] = useState<DomainRecord[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [searchInput, setSearchInput] = useState<string>("");
    const [appliedQuery, setAppliedQuery] = useState<string>("");
    const [stateFilter, setStateFilter] = useState<string>("");
    // Collapsible Create Record form
    const [createOpen, setCreateOpen] = useState<boolean>(false);
    const [title, setTitle] = useState<string>("");
    const [summary, setSummary] = useState<string>("");
    const [quotaRemaining, setQuotaRemaining] = useState<string>("10");
    const [visibility, setVisibility] = useState<string>("tenant");
    const [recordTag, setRecordTag] = useState<string>("");
    const [notes, setNotes] = useState<string>("");
    const [creating, setCreating] = useState<boolean>(false);
    const [createError, setCreateError] = useState<string | null>(null);
    const [createdRecordId, setCreatedRecordId] = useState<string | null>(null);
    // Collapsible GraphQL panel
    const [graphqlOpen, setGraphqlOpen] = useState<boolean>(false);
    const [graphqlQuery, setGraphqlQuery] = useState<string>(DEFAULT_GRAPHQL_QUERY);
    const [graphqlVariables, setGraphqlVariables] = useState<string>("{}");
    const [graphqlRunning, setGraphqlRunning] = useState<boolean>(false);
    const [graphqlError, setGraphqlError] = useState<string | null>(null);
    const [graphqlResponse, setGraphqlResponse] = useState<unknown>(null);
    const objectListRoute = meta.routes.objectList ?? "";
    const graphqlRoute = meta.routes.graphql ?? "/graphql";
    const singularTitle = formatLabel(meta.objectSingular);
    const pluralTitle = formatLabel(meta.objectPlural);
    const tenantMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const tenant of meta.tenants) {
            map.set(tenant.tenantId, `${tenant.code} · ${tenant.displayName}`);
        }
        return map;
    }, [meta.tenants]);
    const stateOptions = useMemo(() => {
        const ordered = new Set<string>(["draft", meta.interimState, meta.terminalState]);
        for (const item of records) {
            if (item.state) {
                ordered.add(item.state);
            }
        }
        return Array.from(ordered).filter((value) => value.trim().length > 0);
    }, [meta.interimState, meta.terminalState, records]);
    const fetchRecords = useCallback(async (queryText: string, filterState: string) => {
        if (!objectListRoute) {
            setError("objectList route is not configured in pack metadata.");
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams();
            if (queryText.trim()) {
                params.set("q", queryText.trim());
            }
            if (filterState.trim()) {
                params.set("state", filterState.trim());
            }
            const queryString = params.toString();
            const url = queryString ? `${objectListRoute}?${queryString}` : objectListRoute;
            const payload = await apiFetch<unknown>(url, { method: "GET" });
            setRecords(extractRecords(payload));
        }
        catch (err) {
            setError(getErrorMessage(err));
        }
        finally {
            setLoading(false);
        }
    }, [objectListRoute]);
    useEffect(() => {
        void fetchRecords(appliedQuery, stateFilter);
    }, [appliedQuery, stateFilter, fetchRecords]);
    function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setAppliedQuery(searchInput);
    }
    function handleClearFilters() {
        setSearchInput("");
        setAppliedQuery("");
        setStateFilter("");
    }
    async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!title.trim()) {
            setCreateError("Title is required.");
            return;
        }
        if (!objectListRoute) {
            setCreateError("objectList route is not configured.");
            return;
        }
        const parsedQuota = Number(quotaRemaining);
        if (Number.isNaN(parsedQuota) || parsedQuota < 0) {
            setCreateError("Quota remaining must be a non-negative number.");
            return;
        }
        setCreating(true);
        setCreateError(null);
        setCreatedRecordId(null);
        try {
            const result = await apiFetch<unknown>(objectListRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    title: title.trim(),
                    summary: summary.trim(),
                    quota_remaining: parsedQuota,
                    visibility,
                    notes: notes.trim(),
                    record_tag: recordTag.trim() || undefined,
                },
            });
            const newId = extractCreatedRecordId(result);
            setCreatedRecordId(newId ?? "created");
            setTitle("");
            setSummary("");
            setQuotaRemaining("10");
            setVisibility("tenant");
            setRecordTag("");
            setNotes("");
            await fetchRecords(appliedQuery, stateFilter);
        }
        catch (err) {
            setCreateError(getErrorMessage(err));
        }
        finally {
            setCreating(false);
        }
    }
    async function handleGraphqlSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!graphqlQuery.trim()) {
            setGraphqlError("Please enter a GraphQL query.");
            return;
        }
        let parsedVariables: Record<string, unknown> = {};
        const trimmedVars = graphqlVariables.trim();
        if (trimmedVars.length > 0) {
            try {
                parsedVariables = JSON.parse(trimmedVars) as Record<string, unknown>;
            }
            catch {
                setGraphqlError("Variables must be valid JSON.");
                return;
            }
        }
        setGraphqlRunning(true);
        setGraphqlError(null);
        setGraphqlResponse(null);
        try {
            const result = await apiFetch<unknown>(graphqlRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {
                    query: graphqlQuery,
                    variables: parsedVariables,
                },
            });
            setGraphqlResponse(result);
        }
        catch (err) {
            setGraphqlError(getErrorMessage(err));
            if (err instanceof ApiError && err.data !== undefined) {
                setGraphqlResponse(err.data);
            }
        }
        finally {
            setGraphqlRunning(false);
        }
    }
    const interimCount = records.filter((item) => item.state === meta.interimState).length;
    const terminalCount = records.filter((item) => item.state === meta.terminalState).length;
    const totalQuota = records.reduce((sum, item) => sum + (typeof item.quota_remaining === "number" ? item.quota_remaining : 0), 0);
    return (<div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">{pluralTitle}</h1>
          <p className="page-subtitle">
            Browse, filter, and manage {meta.objectPlural} for {meta.domainTitle}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void fetchRecords(appliedQuery, stateFilter)} disabled={loading}>
            <RefreshCw size={15}/>
            Refresh
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen((prev) => !prev)}>
            <Plus size={15}/>
            Create {singularTitle}
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-label">Visible {pluralTitle}</span>
          <span className="stat-value">{records.length}</span>
          <span className="stat-meta">
            {appliedQuery || stateFilter ? "Filtered view" : "All accessible records"}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{formatLabel(meta.interimState)}</span>
          <span className="stat-value">{interimCount}</span>
          <span className="stat-meta">Interim workflow state</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{formatLabel(meta.terminalState)}</span>
          <span className="stat-value">{terminalCount}</span>
          <span className="stat-meta">Terminal workflow state</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Remaining Quota</span>
          <span className="stat-value">{totalQuota}</span>
          <span className="stat-meta">Total {meta.quotaUnit} across results</span>
        </div>
      </div>

      {/* Collapsible Create Record Form */}
      <section className="card">
        <button type="button" className="collapsible-header" onClick={() => setCreateOpen((prev) => !prev)} aria-expanded={createOpen}>
          <span className="card-title">
            <Plus size={16}/>
            Create {singularTitle}
          </span>
          <span className="row text-muted text-sm">
            <span className="mono">POST {objectListRoute}</span>
            {createOpen ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
          </span>
        </button>

        {createOpen && (<div className="collapsible-panel stack-md">
            {createError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{createError}</span>
              </div>)}
            {createdRecordId && (<div className="alert alert-success">
                <CheckCircle2 size={16}/>
                <span>
                  {singularTitle} created successfully.
                  {createdRecordId !== "created" && (<>
                      {" "}
                      <Link to={`/app/${meta.domainSlug}/${meta.objectPlural}/${encodeURIComponent(createdRecordId)}`}>
                        Open {createdRecordId}
                      </Link>
                    </>)}
                </span>
              </div>)}

            <form className="form-grid" onSubmit={(e) => void handleCreateSubmit(e)}>
              <div className="form-group">
                <label className="form-label" htmlFor="create-title">
                  Title
                </label>
                <input id="create-title" type="text" className="form-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`New ${meta.objectSingular} title`} required/>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="create-tag">
                  Tag (optional)
                </label>
                <input id="create-tag" type="text" className="form-input" value={recordTag} onChange={(e) => setRecordTag(e.target.value)} placeholder="e.g. priority, fall-term"/>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="create-quota">
                  Initial Quota ({meta.quotaUnit})
                </label>
                <input id="create-quota" type="number" min={0} className="form-input" value={quotaRemaining} onChange={(e) => setQuotaRemaining(e.target.value)}/>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="create-visibility">
                  Visibility
                </label>
                <select id="create-visibility" className="form-select" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                  <option value="tenant">tenant</option>
                  <option value="private">private</option>
                  <option value="public">public</option>
                </select>
              </div>

              <div className="form-group form-group-full">
                <label className="form-label" htmlFor="create-summary">
                  Summary
                </label>
                <textarea id="create-summary" className="form-textarea" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder={`Brief summary of this ${meta.objectSingular}`}/>
              </div>

              <div className="form-group form-group-full">
                <label className="form-label" htmlFor="create-notes">
                  Initial Notes (optional)
                </label>
                <textarea id="create-notes" className="form-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Operational context or intake notes"/>
              </div>

              <div className="form-group-full row-wrap">
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  <Plus size={15}/>
                  {creating ? "Creating..." : `Create ${singularTitle}`}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setCreateOpen(false)}>
                  Collapse
                </button>
              </div>
            </form>
          </div>)}
      </section>

      {/* Search, Filter & Records Table */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <FileText size={16}/>
              {pluralTitle} Directory
            </h2>
            <p className="card-subtitle mono">GET {objectListRoute}</p>
          </div>
          <span className="badge badge-neutral">{records.length} shown</span>
        </div>

        <div className="card-body stack-md">
          <form className="toolbar" onSubmit={handleSearchSubmit}>
            <div className="search-input-wrap">
              <Search size={15} className="search-input-icon"/>
              <input type="search" className="form-input" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder={`Search ${meta.objectPlural} by title, summary, or ID...`} aria-label="Search records"/>
            </div>

            <select className="form-select" style={{ width: 200 }} value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} aria-label="Filter by state">
              <option value="">All states</option>
              {stateOptions.map((st) => (<option key={st} value={st}>
                  {st}
                </option>))}
            </select>

            <button type="submit" className="btn btn-primary">
              Search
            </button>

            {(appliedQuery || stateFilter || searchInput) && (<button type="button" className="btn btn-secondary" onClick={handleClearFilters}>
                Clear
              </button>)}
          </form>

          {error && (<div className="alert alert-error">
              <AlertCircle size={16}/>
              <span>{error}</span>
            </div>)}
        </div>

        {loading ? (<div className="loading-state">Loading {meta.objectPlural}...</div>) : records.length === 0 ? (<div className="empty-state">
            No {meta.objectPlural} matched your current filters.
          </div>) : (<div className="table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Title &amp; Summary</th>
                  <th>State</th>
                  <th>Tenant</th>
                  <th>Quota ({meta.quotaUnit})</th>
                  <th>Visibility</th>
                  <th>Updated</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => {
                const detailHref = `/app/${meta.domainSlug}/${meta.objectPlural}/${encodeURIComponent(record.record_id)}`;
                const tenantDisplay = tenantMap.get(record.tenant_id) ?? record.tenant_id;
                return (<tr key={record.record_id}>
                      <td className="mono">
                        <Link to={detailHref}>{record.record_id}</Link>
                      </td>
                      <td>
                        <Link to={detailHref} className="table-title-link">
                          {record.title}
                        </Link>
                        {record.summary && (<div className="table-subtext">{record.summary}</div>)}
                      </td>
                      <td>
                        <span className={getStateBadgeClass(record.state, meta)}>
                          {record.state}
                        </span>
                      </td>
                      <td className="text-sm text-secondary">{tenantDisplay}</td>
                      <td className="mono">{record.quota_remaining}</td>
                      <td>
                        <span className="badge badge-neutral">{record.visibility}</span>
                      </td>
                      <td className="text-sm text-muted">
                        {formatDate(record.updated_at ?? record.created_at)}
                      </td>
                      <td>
                        <Link to={detailHref} className="btn btn-ghost btn-sm">
                          Open
                          <ArrowRight size={14}/>
                        </Link>
                      </td>
                    </tr>);
            })}
              </tbody>
            </table>
          </div>)}
      </section>

      {/* Collapsible GraphQL Query Panel */}
      <section className="card">
        <button type="button" className="collapsible-header" onClick={() => setGraphqlOpen((prev) => !prev)} aria-expanded={graphqlOpen}>
          <span className="card-title">
            <Code2 size={16}/>
            GraphQL Query Panel
          </span>
          <span className="row text-muted text-sm">
            <span className="mono">POST {graphqlRoute}</span>
            {graphqlOpen ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
          </span>
        </button>

        {graphqlOpen && (<div className="collapsible-panel stack-md">
            <form className="stack-md" onSubmit={(e) => void handleGraphqlSubmit(e)}>
              <div className="form-group">
                <label className="form-label" htmlFor="graphql-query-input">
                  Query Document
                </label>
                <textarea id="graphql-query-input" className="form-textarea mono-input" value={graphqlQuery} onChange={(e) => setGraphqlQuery(e.target.value)} spellCheck={false}/>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="graphql-vars-input">
                  Variables (JSON)
                </label>
                <textarea id="graphql-vars-input" className="form-textarea mono-input" style={{ minHeight: 72 }} value={graphqlVariables} onChange={(e) => setGraphqlVariables(e.target.value)} spellCheck={false}/>
              </div>

              <div className="row-wrap">
                <button type="submit" className="btn btn-primary" disabled={graphqlRunning}>
                  <Code2 size={15}/>
                  {graphqlRunning ? "Running Query..." : "Run Query"}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => {
                setGraphqlQuery(DEFAULT_GRAPHQL_QUERY);
                setGraphqlVariables("{}");
            }}>
                  Reset Default Query
                </button>
              </div>
            </form>

            {graphqlError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{graphqlError}</span>
              </div>)}

            {graphqlResponse !== null && (<div className="stack-sm">
                <span className="form-label">GraphQL Response</span>
                <pre className="json-preview">
                  {JSON.stringify(graphqlResponse, null, 2)}
                </pre>
              </div>)}
          </div>)}
      </section>
    </div>);
}
export default RecordsPage;
