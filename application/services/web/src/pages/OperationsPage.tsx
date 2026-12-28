import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Activity, AlertCircle, CheckCircle2, Download, FileCode, Filter, Globe, RefreshCw, Search, Send, Server, Wrench, } from "lucide-react";
import { ApiError, apiFetch } from "../api/client";
import type { AsyncJobItem, AuthState, DomainRecord, PackMeta } from "../types";
export interface OperationsPageProps {
    meta: PackMeta;
    auth: AuthState;
}
type OperationTabId = "exports" | "xmlImport" | "fetches" | "reportFilter" | "internalProbe";
interface TabDef {
    id: OperationTabId;
    label: string;
    description: string;
}
const TABS: TabDef[] = [
    {
        id: "exports",
        label: "Exports",
        description: "Trigger asynchronous export jobs and inspect job status",
    },
    {
        id: "xmlImport",
        label: "Structured Import",
        description: "Submit XML batch payloads for structured record ingestion",
    },
    {
        id: "fetches",
        label: "URL Preview",
        description: "Fetch and preview external resource metadata from a URL",
    },
    {
        id: "reportFilter",
        label: "Report Filter",
        description: "Query filtered records and report component metadata",
    },
    {
        id: "internalProbe",
        label: "Service Status",
        description: "Run internal service connectivity checks and inspect latest status",
    },
];
function buildSampleXml(meta: PackMeta): string {
    const itemTag = meta.objectSingular.replace(/[^a-zA-Z0-9_-]/g, "") || "record";
    return `<?xml version="1.0" encoding="UTF-8"?>
<batch domain="${meta.domainSlug}">
  <${itemTag}>
    <title>Fall Term Intake Batch Item</title>
    <summary>Imported via structured XML batch tool</summary>
    <quota_remaining>5</quota_remaining>
    <visibility>tenant</visibility>
  </${itemTag}>
</batch>`;
}
function getErrorInfo(err: unknown): {
    message: string;
    payload?: unknown;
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
        second: "2-digit",
    });
}
function getJobStatusBadgeClass(status: string): string {
    const normalized = status.toLowerCase();
    if (normalized === "completed" ||
        normalized === "done" ||
        normalized === "succeeded" ||
        normalized === "ok") {
        return "badge badge-success";
    }
    if (normalized === "failed" ||
        normalized === "error" ||
        normalized === "cancelled") {
        return "badge badge-danger";
    }
    if (normalized === "queued" ||
        normalized === "pending" ||
        normalized === "running" ||
        normalized === "processing") {
        return "badge badge-warning";
    }
    return "badge badge-neutral";
}
function extractJobs(payload: unknown): AsyncJobItem[] {
    if (Array.isArray(payload)) {
        return payload as AsyncJobItem[];
    }
    if (payload && typeof payload === "object") {
        const obj = payload as Record<string, unknown>;
        for (const key of ["jobs", "exports", "items", "data", "results"]) {
            if (Array.isArray(obj[key])) {
                return obj[key] as AsyncJobItem[];
            }
        }
    }
    return [];
}
function extractSingleJob(payload: unknown): AsyncJobItem | null {
    if (!payload || typeof payload !== "object") {
        return null;
    }
    const obj = payload as Record<string, unknown>;
    if (typeof obj.job_id === "string") {
        return obj as unknown as AsyncJobItem;
    }
    if (obj.job && typeof obj.job === "object") {
        const nested = obj.job as Record<string, unknown>;
        if (typeof nested.job_id === "string") {
            return nested as unknown as AsyncJobItem;
        }
    }
    return null;
}
function extractFilteredRecords(payload: unknown): DomainRecord[] {
    if (Array.isArray(payload)) {
        return payload as DomainRecord[];
    }
    if (payload && typeof payload === "object") {
        const obj = payload as Record<string, unknown>;
        for (const key of ["records", "items", "rows", "results", "data"]) {
            if (Array.isArray(obj[key])) {
                return obj[key] as DomainRecord[];
            }
        }
    }
    return [];
}
export function OperationsPage({ meta, auth }: OperationsPageProps) {
    const [activeTab, setActiveTab] = useState<OperationTabId>("exports");
    // Routes from pack metadata
    const exportsRoute = meta.routes.exports ?? "";
    const xmlImportRoute = meta.routes.xmlImport ?? "";
    const fetchesRoute = meta.routes.fetches ?? "";
    const reportFilterRoute = meta.routes.reportFilter ?? "";
    const internalProbeRoute = meta.routes.internalProbe ?? "";
    // Tab 1: Exports
    const [exportFormat, setExportFormat] = useState<string>("json");
    const [exportStateFilter, setExportStateFilter] = useState<string>("");
    const [exporting, setExporting] = useState<boolean>(false);
    const [exportError, setExportError] = useState<string | null>(null);
    const [exportNotice, setExportNotice] = useState<string | null>(null);
    const [jobs, setJobs] = useState<AsyncJobItem[]>([]);
    const [jobsLoading, setJobsLoading] = useState<boolean>(false);
    const [refreshingJobId, setRefreshingJobId] = useState<string | null>(null);
    const [lookupJobId, setLookupJobId] = useState<string>("");
    const [selectedJobPayload, setSelectedJobPayload] = useState<unknown>(null);
    // Tab 2: Structured Import (XML)
    const [xmlPayload, setXmlPayload] = useState<string>(() => buildSampleXml(meta));
    const [xmlContentType, setXmlContentType] = useState<"application/xml" | "application/json">("application/xml");
    const [xmlSubmitting, setXmlSubmitting] = useState<boolean>(false);
    const [xmlError, setXmlError] = useState<string | null>(null);
    const [xmlResult, setXmlResult] = useState<unknown>(null);
    // Tab 3: URL Preview
    const [previewUrl, setPreviewUrl] = useState<string>("");
    const [fetchingPreview, setFetchingPreview] = useState<boolean>(false);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [fetchResult, setFetchResult] = useState<unknown>(null);
    // Tab 4: Report Filter
    const [filterField, setFilterField] = useState<string>("title");
    const [filterState, setFilterState] = useState<string>("");
    const [filterSearch, setFilterSearch] = useState<string>("");
    const [filtering, setFiltering] = useState<boolean>(false);
    const [filterError, setFilterError] = useState<string | null>(null);
    const [filterResult, setFilterResult] = useState<unknown>(null);
    // Tab 5: Service Status (Internal Probe)
    const [probeLoading, setProbeLoading] = useState<boolean>(false);
    const [probeChecking, setProbeChecking] = useState<boolean>(false);
    const [probeError, setProbeError] = useState<string | null>(null);
    const [probeResult, setProbeResult] = useState<unknown>(null);
    const stateOptions = useMemo(() => {
        const ordered = new Set<string>(["draft", meta.interimState, meta.terminalState]);
        return Array.from(ordered).filter((value) => value.trim().length > 0);
    }, [meta.interimState, meta.terminalState]);
    const loadExportJobs = useCallback(async () => {
        if (!exportsRoute) {
            return;
        }
        setJobsLoading(true);
        setExportError(null);
        try {
            const payload = await apiFetch<unknown>(exportsRoute, { method: "GET" });
            setJobs(extractJobs(payload));
        }
        catch (err) {
            setExportError(getErrorInfo(err).message);
        }
        finally {
            setJobsLoading(false);
        }
    }, [exportsRoute]);
    const loadProbeStatus = useCallback(async () => {
        if (!internalProbeRoute) {
            return;
        }
        setProbeLoading(true);
        setProbeError(null);
        try {
            const payload = await apiFetch<unknown>(internalProbeRoute, { method: "GET" });
            setProbeResult(payload);
        }
        catch (err) {
            const info = getErrorInfo(err);
            setProbeError(info.message);
            if (info.payload !== undefined) {
                setProbeResult(info.payload);
            }
        }
        finally {
            setProbeLoading(false);
        }
    }, [internalProbeRoute]);
    useEffect(() => {
        if (activeTab === "exports" && exportsRoute) {
            void loadExportJobs();
        }
        else if (activeTab === "internalProbe" && internalProbeRoute && probeResult === null) {
            void loadProbeStatus();
        }
    }, [activeTab, exportsRoute, internalProbeRoute, loadExportJobs, loadProbeStatus, probeResult]);
    async function handleTriggerExport(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!exportsRoute) {
            setExportError("exports route is not configured in pack metadata.");
            return;
        }
        setExporting(true);
        setExportError(null);
        setExportNotice(null);
        try {
            const requestBody: Record<string, unknown> = { format: exportFormat };
            if (exportStateFilter.trim()) {
                requestBody.state = exportStateFilter.trim();
            }
            const payload = await apiFetch<unknown>(exportsRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: requestBody,
            });
            setSelectedJobPayload(payload);
            const createdJob = extractSingleJob(payload);
            if (createdJob) {
                setLookupJobId(createdJob.job_id);
                setExportNotice(`Export job ${createdJob.job_id} queued (${createdJob.status}).`);
            }
            else {
                setExportNotice("Export job request submitted.");
            }
            await loadExportJobs();
        }
        catch (err) {
            const info = getErrorInfo(err);
            setExportError(info.message);
            if (info.payload !== undefined) {
                setSelectedJobPayload(info.payload);
            }
        }
        finally {
            setExporting(false);
        }
    }
    async function handleRefreshSingleJob(jobId: string) {
        const trimmedId = jobId.trim();
        if (!trimmedId) {
            setExportError("Please provide a job ID to inspect.");
            return;
        }
        if (!exportsRoute) {
            setExportError("exports route is not configured in pack metadata.");
            return;
        }
        setRefreshingJobId(trimmedId);
        setExportError(null);
        setExportNotice(null);
        try {
            const url = `${exportsRoute}/${encodeURIComponent(trimmedId)}`;
            const payload = await apiFetch<unknown>(url, { method: "GET" });
            setSelectedJobPayload(payload);
            const updatedJob = extractSingleJob(payload);
            if (updatedJob) {
                setJobs((prev) => {
                    const exists = prev.some((item) => item.job_id === updatedJob.job_id);
                    if (!exists) {
                        return [updatedJob, ...prev];
                    }
                    return prev.map((item) => (item.job_id === updatedJob.job_id ? updatedJob : item));
                });
                setExportNotice(`Job ${updatedJob.job_id} status: ${updatedJob.status}.`);
            }
        }
        catch (err) {
            const info = getErrorInfo(err);
            setExportError(info.message);
            if (info.payload !== undefined) {
                setSelectedJobPayload(info.payload);
            }
        }
        finally {
            setRefreshingJobId(null);
        }
    }
    async function handleXmlImportSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!xmlImportRoute) {
            setXmlError("xmlImport route is not configured in pack metadata.");
            return;
        }
        if (!xmlPayload.trim()) {
            setXmlError("XML batch data cannot be empty.");
            return;
        }
        setXmlSubmitting(true);
        setXmlError(null);
        setXmlResult(null);
        try {
            const payload = xmlContentType === "application/xml"
                ? await apiFetch<unknown>(xmlImportRoute, {
                    method: "POST",
                    csrfToken: auth.csrfToken ?? null,
                    headers: { "content-type": "application/xml" },
                    body: xmlPayload,
                })
                : await apiFetch<unknown>(xmlImportRoute, {
                    method: "POST",
                    csrfToken: auth.csrfToken ?? null,
                    body: { xml: xmlPayload },
                });
            setXmlResult(payload ?? { status: "imported" });
        }
        catch (err) {
            const info = getErrorInfo(err);
            setXmlError(info.message);
            if (info.payload !== undefined) {
                setXmlResult(info.payload);
            }
        }
        finally {
            setXmlSubmitting(false);
        }
    }
    async function handleUrlPreviewSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!fetchesRoute) {
            setFetchError("fetches route is not configured in pack metadata.");
            return;
        }
        const targetUrl = previewUrl.trim();
        if (!targetUrl) {
            setFetchError("Please enter a URL to preview.");
            return;
        }
        setFetchingPreview(true);
        setFetchError(null);
        setFetchResult(null);
        try {
            const payload = await apiFetch<unknown>(fetchesRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: { url: targetUrl },
            });
            setFetchResult(payload ?? { status: "fetched", url: targetUrl });
        }
        catch (err) {
            const info = getErrorInfo(err);
            setFetchError(info.message);
            if (info.payload !== undefined) {
                setFetchResult(info.payload);
            }
        }
        finally {
            setFetchingPreview(false);
        }
    }
    async function handleReportFilterSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!reportFilterRoute) {
            setFilterError("reportFilter route is not configured in pack metadata.");
            return;
        }
        setFiltering(true);
        setFilterError(null);
        setFilterResult(null);
        try {
            const body: Record<string, unknown> = {};
            if (filterField.trim()) {
                body.field = filterField.trim();
            }
            if (filterState.trim()) {
                body.state = filterState.trim();
            }
            if (filterSearch.trim()) {
                body.search = filterSearch.trim();
                body.q = filterSearch.trim();
            }
            const payload = await apiFetch<unknown>(reportFilterRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body,
            });
            setFilterResult(payload);
        }
        catch (err) {
            const info = getErrorInfo(err);
            setFilterError(info.message);
            if (info.payload !== undefined) {
                setFilterResult(info.payload);
            }
        }
        finally {
            setFiltering(false);
        }
    }
    async function handleCheckConnectivity() {
        if (!internalProbeRoute) {
            setProbeError("internalProbe route is not configured in pack metadata.");
            return;
        }
        setProbeChecking(true);
        setProbeError(null);
        try {
            const payload = await apiFetch<unknown>(internalProbeRoute, {
                method: "POST",
                csrfToken: auth.csrfToken ?? null,
                body: {},
            });
            setProbeResult(payload);
        }
        catch (err) {
            const info = getErrorInfo(err);
            setProbeError(info.message);
            if (info.payload !== undefined) {
                setProbeResult(info.payload);
            }
        }
        finally {
            setProbeChecking(false);
        }
    }
    const filteredRecords = useMemo(() => extractFilteredRecords(filterResult), [filterResult]);
    const activeTabMeta = TABS.find((t) => t.id === activeTab) ?? TABS[0];
    function renderTabIcon(tabId: OperationTabId) {
        switch (tabId) {
            case "exports":
                return <Download size={15}/>;
            case "xmlImport":
                return <FileCode size={15}/>;
            case "fetches":
                return <Globe size={15}/>;
            case "reportFilter":
                return <Filter size={15}/>;
            case "internalProbe":
                return <Server size={15}/>;
        }
    }
    return (<div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Operations Workspace</h1>
          <p className="page-subtitle">
            Batch tools, integrations, reporting filters, and service diagnostics for{" "}
            {meta.domainTitle}
          </p>
        </div>
        <span className="badge badge-primary">
          <Wrench size={12}/>
          {activeTabMeta.label}
        </span>
      </div>

      {/* Tab Navigation Bar */}
      <section className="card">
        <div className="card-body stack-sm">
          <div className="toolbar" role="tablist" aria-label="Operations tools">
            {TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (<button key={tab.id} type="button" role="tab" aria-selected={selected} className={selected ? "btn btn-primary" : "btn btn-secondary"} onClick={() => setActiveTab(tab.id)}>
                  {renderTabIcon(tab.id)}
                  {tab.label}
                </button>);
        })}
          </div>
          <p className="text-muted text-sm">{activeTabMeta.description}</p>
        </div>
      </section>

      {/* Tab 1: Exports */}
      {activeTab === "exports" && (<div className="stack-lg">
          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <Download size={16}/>
                    Trigger Async Export
                  </h2>
                  <p className="card-subtitle mono">POST {exportsRoute || "unconfigured"}</p>
                </div>
              </div>
              <div className="card-body stack-md">
                <form className="stack-md" onSubmit={(e) => void handleTriggerExport(e)}>
                  <div className="form-grid">
                    <div className="form-group">
                      <label className="form-label" htmlFor="export-format">
                        Output Format
                      </label>
                      <select id="export-format" className="form-select" value={exportFormat} onChange={(e) => setExportFormat(e.target.value)}>
                        <option value="json">json</option>
                        <option value="csv">csv</option>
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label" htmlFor="export-state-filter">
                        State Filter (optional)
                      </label>
                      <select id="export-state-filter" className="form-select" value={exportStateFilter} onChange={(e) => setExportStateFilter(e.target.value)}>
                        <option value="">All states</option>
                        {stateOptions.map((st) => (<option key={st} value={st}>
                            {st}
                          </option>))}
                      </select>
                    </div>
                  </div>

                  <div className="row-wrap">
                    <button type="submit" className="btn btn-primary" disabled={exporting || !exportsRoute}>
                      <Download size={15}/>
                      {exporting ? "Queuing Export..." : "Start Export Job"}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => void loadExportJobs()} disabled={jobsLoading || !exportsRoute}>
                      <RefreshCw size={15}/>
                      {jobsLoading ? "Loading..." : "Refresh Jobs"}
                    </button>
                  </div>
                </form>

                {exportError && (<div className="alert alert-error">
                    <AlertCircle size={16}/>
                    <span>{exportError}</span>
                  </div>)}

                {exportNotice && (<div className="alert alert-success">
                    <CheckCircle2 size={16}/>
                    <span>{exportNotice}</span>
                  </div>)}
              </div>
            </section>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <Search size={16}/>
                    Inspect Single Export Job
                  </h2>
                  <p className="card-subtitle mono">
                    GET {exportsRoute ? `${exportsRoute}/:jobId` : "unconfigured"}
                  </p>
                </div>
              </div>
              <div className="card-body stack-md">
                <form className="toolbar" onSubmit={(e) => {
                e.preventDefault();
                void handleRefreshSingleJob(lookupJobId);
            }}>
                  <div className="search-input-wrap">
                    <Search size={15} className="search-input-icon"/>
                    <input type="text" className="form-input mono" value={lookupJobId} onChange={(e) => setLookupJobId(e.target.value)} placeholder="Enter job_id to poll status..." aria-label="Export job ID"/>
                  </div>
                  <button type="submit" className="btn btn-secondary" disabled={refreshingJobId !== null || !exportsRoute}>
                    <RefreshCw size={15}/>
                    {refreshingJobId ? "Checking..." : "Check Status"}
                  </button>
                </form>

                {selectedJobPayload !== null ? (<div className="stack-sm">
                    <span className="form-label">Job Detail JSON</span>
                    <pre className="json-preview">
                      {JSON.stringify(selectedJobPayload, null, 2)}
                    </pre>
                  </div>) : (<div className="empty-state" style={{ padding: "20px 12px" }}>
                    Trigger an export or click Refresh Status on a job below to view its payload.
                  </div>)}
              </div>
            </section>
          </div>

          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Export Jobs Queue</h2>
                <p className="card-subtitle mono">GET {exportsRoute || "unconfigured"}</p>
              </div>
              <span className="badge badge-neutral">{jobs.length} jobs</span>
            </div>

            {jobsLoading && jobs.length === 0 ? (<div className="loading-state">Loading export jobs...</div>) : jobs.length === 0 ? (<div className="empty-state">No export jobs recorded for this tenant yet.</div>) : (<div className="table-wrapper">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Job ID</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Attempts</th>
                      <th>Updated</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((job) => (<tr key={job.job_id}>
                        <td className="mono">{job.job_id}</td>
                        <td className="mono">{job.job_type}</td>
                        <td>
                          <span className={getJobStatusBadgeClass(job.status)}>{job.status}</span>
                        </td>
                        <td className="mono">{job.attempts ?? 0}</td>
                        <td className="text-sm text-muted">
                          {formatDate(job.updated_at ?? job.created_at)}
                        </td>
                        <td>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                        setLookupJobId(job.job_id);
                        void handleRefreshSingleJob(job.job_id);
                    }} disabled={refreshingJobId === job.job_id}>
                            <RefreshCw size={13}/>
                            {refreshingJobId === job.job_id ? "Refreshing..." : "Refresh Status"}
                          </button>
                        </td>
                      </tr>))}
                  </tbody>
                </table>
              </div>)}
          </section>
        </div>)}

      {/* Tab 2: Structured Import */}
      {activeTab === "xmlImport" && (<section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <FileCode size={16}/>
                Structured XML Batch Import
              </h2>
              <p className="card-subtitle mono">POST {xmlImportRoute || "unconfigured"}</p>
            </div>
            <span className="badge badge-neutral">{xmlContentType}</span>
          </div>
          <div className="card-body stack-md">
            <form className="stack-md" onSubmit={(e) => void handleXmlImportSubmit(e)}>
              <div className="form-group">
                <label className="form-label" htmlFor="xml-batch-input">
                  XML Batch Payload
                </label>
                <textarea id="xml-batch-input" className="form-textarea mono-input" style={{ minHeight: 210 }} value={xmlPayload} onChange={(e) => setXmlPayload(e.target.value)} spellCheck={false} required/>
              </div>

              <div className="row-between row-wrap">
                <div className="row-wrap">
                  <label className="form-label" htmlFor="xml-content-type">
                    Request Encoding:
                  </label>
                  <select id="xml-content-type" className="form-select" style={{ width: 220 }} value={xmlContentType} onChange={(e) => setXmlContentType(e.target.value as "application/xml" | "application/json")}>
                    <option value="application/xml">Raw XML (application/xml)</option>
                    <option value="application/json">JSON envelope ({`{ xml }`})</option>
                  </select>
                </div>

                <div className="row-wrap">
                  <button type="button" className="btn btn-secondary" onClick={() => {
                setXmlPayload(buildSampleXml(meta));
                setXmlError(null);
            }}>
                    Reset Sample XML
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={xmlSubmitting || !xmlImportRoute}>
                    <Send size={15}/>
                    {xmlSubmitting ? "Importing..." : "Submit XML Batch"}
                  </button>
                </div>
              </div>
            </form>

            {xmlError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{xmlError}</span>
              </div>)}

            {xmlResult !== null && (<div className="stack-sm">
                {!xmlError && (<div className="alert alert-success">
                    <CheckCircle2 size={16}/>
                    <span>Structured import completed.</span>
                  </div>)}
                <span className="form-label">Import Response JSON</span>
                <pre className="json-preview">{JSON.stringify(xmlResult, null, 2)}</pre>
              </div>)}
          </div>
        </section>)}

      {/* Tab 3: URL Preview */}
      {activeTab === "fetches" && (<section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <Globe size={16}/>
                External URL Preview
              </h2>
              <p className="card-subtitle mono">POST {fetchesRoute || "unconfigured"}</p>
            </div>
          </div>
          <div className="card-body stack-md">
            <form className="toolbar" onSubmit={(e) => void handleUrlPreviewSubmit(e)}>
              <div className="search-input-wrap">
                <Globe size={15} className="search-input-icon"/>
                <input type="text" className="form-input" value={previewUrl} onChange={(e) => setPreviewUrl(e.target.value)} placeholder="https://example.edu/campus-notice.json" aria-label="URL to preview" required/>
              </div>
              <button type="submit" className="btn btn-primary" disabled={fetchingPreview || !fetchesRoute}>
                <Send size={15}/>
                {fetchingPreview ? "Fetching..." : "Fetch Preview"}
              </button>
            </form>

            {fetchError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{fetchError}</span>
              </div>)}

            {fetchResult !== null ? (<div className="stack-sm">
                {!fetchError && (<div className="alert alert-success">
                    <CheckCircle2 size={16}/>
                    <span>URL preview retrieved.</span>
                  </div>)}
                <span className="form-label">Preview Response JSON</span>
                <pre className="json-preview">{JSON.stringify(fetchResult, null, 2)}</pre>
              </div>) : (<div className="empty-state" style={{ padding: "24px 12px" }}>
                Enter a resource URL above to retrieve its preview metadata and response snippet.
              </div>)}
          </div>
        </section>)}

      {/* Tab 4: Report Filter */}
      {activeTab === "reportFilter" && (<div className="stack-lg">
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">
                  <Filter size={16}/>
                  Report Filter Criteria
                </h2>
                <p className="card-subtitle mono">POST {reportFilterRoute || "unconfigured"}</p>
              </div>
            </div>
            <div className="card-body stack-md">
              <form className="stack-md" onSubmit={(e) => void handleReportFilterSubmit(e)}>
                <div className="grid-3">
                  <div className="form-group">
                    <label className="form-label" htmlFor="report-filter-field">
                      Field
                    </label>
                    <input id="report-filter-field" type="text" list="report-filter-field-options" className="form-input" value={filterField} onChange={(e) => setFilterField(e.target.value)} placeholder="e.g. title, summary, record_tag"/>
                    <datalist id="report-filter-field-options">
                      <option value="title"/>
                      <option value="summary"/>
                      <option value="state"/>
                      <option value="visibility"/>
                      <option value="record_tag"/>
                      <option value="owner_user_id"/>
                    </datalist>
                  </div>

                  <div className="form-group">
                    <label className="form-label" htmlFor="report-filter-state">
                      Workflow State
                    </label>
                    <select id="report-filter-state" className="form-select" value={filterState} onChange={(e) => setFilterState(e.target.value)}>
                      <option value="">Any state</option>
                      {stateOptions.map((st) => (<option key={st} value={st}>
                          {st}
                        </option>))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label" htmlFor="report-filter-search">
                      Search Term
                    </label>
                  <input id="report-filter-search" type="text" className="form-input" value={filterSearch} onChange={(e) => setFilterSearch(e.target.value)} maxLength={256} placeholder="Search by keyword"/>
                  </div>
                </div>

                <div className="row-wrap">
                  <button type="submit" className="btn btn-primary" disabled={filtering || !reportFilterRoute}>
                    <Filter size={15}/>
                    {filtering ? "Filtering..." : "Run Report Filter"}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => {
                setFilterField("title");
                setFilterState("");
                setFilterSearch("");
            }}>
                    Reset Criteria
                  </button>
                </div>
              </form>

              {filterError && (<div className="alert alert-error">
                  <AlertCircle size={16}/>
                  <span>{filterError}</span>
                </div>)}
            </div>
          </section>

          {filterResult !== null && (<section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Filtered Records &amp; Component Metadata</h2>
                  <p className="card-subtitle">Raw report filter payload and matched rows</p>
                </div>
                <span className="badge badge-primary">{filteredRecords.length} matched</span>
              </div>
              <div className="card-body stack-md">
                {filteredRecords.length > 0 && (<div className="table-wrapper">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Record ID</th>
                          <th>Title</th>
                          <th>State</th>
                          <th>Tenant</th>
                          <th>Quota</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRecords.map((rec, index) => {
                        const recId = rec.record_id ?? `row-${index}`;
                        const detailHref = rec.record_id
                            ? `/app/${meta.domainSlug}/${meta.objectPlural}/${encodeURIComponent(rec.record_id)}`
                            : null;
                        return (<tr key={recId}>
                              <td className="mono">
                                {detailHref ? <Link to={detailHref}>{rec.record_id}</Link> : recId}
                              </td>
                              <td>{rec.title ?? "—"}</td>
                              <td>
                                <span className="badge badge-neutral">{rec.state ?? "—"}</span>
                              </td>
                              <td className="mono">{rec.tenant_id ?? "—"}</td>
                              <td className="mono">
                                {typeof rec.quota_remaining === "number"
                                ? rec.quota_remaining
                                : "—"}
                              </td>
                            </tr>);
                    })}
                      </tbody>
                    </table>
                  </div>)}

                <div className="stack-sm">
                  <span className="form-label">Response &amp; Component Metadata JSON</span>
                  <pre className="json-preview">{JSON.stringify(filterResult, null, 2)}</pre>
                </div>
              </div>
            </section>)}
        </div>)}

      {/* Tab 5: Service Status */}
      {activeTab === "internalProbe" && (<section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <Activity size={16}/>
                Internal Service Connectivity
              </h2>
              <p className="card-subtitle mono">
                POST / GET {internalProbeRoute || "unconfigured"}
              </p>
            </div>
            <span className={probeError ? "badge badge-danger" : "badge badge-success"}>
              {probeChecking || probeLoading
                ? "Checking..."
                : probeError
                    ? "Error"
                    : probeResult !== null
                        ? "Responded"
                        : "Idle"}
            </span>
          </div>
          <div className="card-body stack-md">
            <div className="row-wrap">
              <button type="button" className="btn btn-primary" onClick={() => void handleCheckConnectivity()} disabled={probeChecking || !internalProbeRoute}>
                <Activity size={15}/>
                {probeChecking ? "Checking Connectivity..." : "Check Connectivity"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => void loadProbeStatus()} disabled={probeLoading || !internalProbeRoute}>
                <RefreshCw size={15}/>
                {probeLoading ? "Loading Status..." : "View Latest Status"}
              </button>
            </div>

            {probeError && (<div className="alert alert-error">
                <AlertCircle size={16}/>
                <span>{probeError}</span>
              </div>)}

            {probeResult !== null ? (<div className="stack-sm">
                <span className="form-label">Connectivity Probe Payload</span>
                <pre className="json-preview">{JSON.stringify(probeResult, null, 2)}</pre>
              </div>) : (<div className="empty-state" style={{ padding: "24px 12px" }}>
                Run a connectivity check or refresh to view the latest internal service status.
              </div>)}
          </div>
        </section>)}
    </div>);
}
export default OperationsPage;
