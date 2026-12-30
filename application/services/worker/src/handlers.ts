import crypto from "crypto";
import dns from "dns";
import fs from "fs";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";
import { JobExecutionError, type AsyncJobRow, type DomainRecordRow, type JsonObject, type RecordNoteRow, type WorkerContext, } from "./types";
import { inspectXmlDeclarations, parseBasicXml, type XmlEntityDeclaration, } from "./xml";
const MAX_HEADER_COUNT = 32;
const MAX_HEADER_VALUE_CHARS = 256;
const COLLECTOR_TIMEOUT_MS = 3000;
const MAX_EXTERNAL_ENTITY_BYTES = 4096;
const MAX_RESOLVED_ENTITIES = 16;
const BLOCKED_INTERNAL_HOSTNAMES = new Set([
    "localhost",
    "internal-service",
    "postgres",
    "queue",
    "redis",
    "api",
    "web",
    "worker",
    "agent-service",
    "fake-llm",
    "collector",
    "collector.campusops.internal",
]);
const ALLOWED_FETCH_METHODS = new Set(["GET", "HEAD", "POST"]);
const BLOCKED_REQUEST_HEADERS = new Set([
    "host",
    "connection",
    "content-length",
    "transfer-encoding",
    "upgrade",
]);
function sha256Hex(content: string): string {
    return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}
function normalizePayload(raw: unknown): JsonObject {
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
        return raw as JsonObject;
    }
    return {};
}
function pickString(payload: JsonObject, keys: string[]): string | null {
    for (const key of keys) {
        const val = payload[key];
        if (typeof val === "string" && val.trim().length > 0) {
            return val.trim();
        }
    }
    return null;
}
function sanitizeFileSegment(input: string): string {
    const cleaned = input
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned.slice(0, 64) || "job";
}
function escapeCsvCell(value: unknown): string {
    const str = value === null || value === undefined ? "" : String(value);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}
function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
function formatIsoTimestamp(value: Date | string): string {
    if (value instanceof Date) {
        return value.toISOString();
    }
    return String(value);
}
function summarizeHeaders(headers: Headers): Record<string, string> {
    const summary: Record<string, string> = {};
    let count = 0;
    headers.forEach((value, key) => {
        if (count >= MAX_HEADER_COUNT) {
            return;
        }
        const lowerKey = key.toLowerCase();
        summary[lowerKey] =
            value.length > MAX_HEADER_VALUE_CHARS
                ? `${value.slice(0, MAX_HEADER_VALUE_CHARS)}...`
                : value;
        count += 1;
    });
    return summary;
}
interface BoundedBodyResult {
    bodySnippet: string;
    previewBytes: number;
    truncated: boolean;
}
async function readBoundedResponseBody(response: Response, maxBytes: number): Promise<BoundedBodyResult> {
    if (!response.body) {
        return { bodySnippet: "", previewBytes: 0, truncated: false };
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let totalRead = 0;
    let truncated = false;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (!value || value.byteLength === 0) {
                continue;
            }
            const remaining = maxBytes - totalRead;
            if (remaining <= 0) {
                truncated = true;
                await reader.cancel().catch(() => undefined);
                break;
            }
            if (value.byteLength > remaining) {
                chunks.push(Buffer.from(value.buffer, value.byteOffset, remaining));
                totalRead += remaining;
                truncated = true;
                await reader.cancel().catch(() => undefined);
                break;
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
            totalRead += value.byteLength;
        }
    }
    finally {
        reader.releaseLock();
    }
    const combined = Buffer.concat(chunks, totalRead);
    return {
        bodySnippet: combined.toString("utf8"),
        previewBytes: totalRead,
        truncated,
    };
}
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            ...init,
            signal: controller.signal,
        });
    }
    finally {
        clearTimeout(timer);
    }
}
async function handleExportJob(job: AsyncJobRow, payload: JsonObject, ctx: WorkerContext): Promise<JsonObject> {
    const formatRaw = (pickString(payload, ["format"]) || "json").toLowerCase();
    const format: "json" | "csv" = formatRaw === "csv" ? "csv" : "json";
    const stateFilter = pickString(payload, ["state"]);
    const requestedRecordId = pickString(payload, ["recordId", "record_id"]);
    // Use the persisted creator identity even if a job was queued before a role change.
    const queryParams: unknown[] = [job.tenant_id, job.created_by_user_id];
    const whereClauses = ["campusops_record_allowed(domain_records, $1, $2, 'read')"];
    if (requestedRecordId) {
        queryParams.push(requestedRecordId);
        whereClauses.push(`record_id = $${queryParams.length}`);
    }
    if (stateFilter) {
        queryParams.push(stateFilter);
        whereClauses.push(`state = $${queryParams.length}`);
    }
    const queryResult = await ctx.pool.query<DomainRecordRow>(`
    SELECT record_id, tenant_id, owner_user_id, title, summary, state,
           quota_remaining, visibility, notes, record_tag, metadata,
           created_at, updated_at
    FROM domain_records
    WHERE ${whereClauses.join(" AND ")}
    ORDER BY record_id ASC
    `, queryParams);
    const records = queryResult.rows;
    const generatedAt = new Date().toISOString();
    let contentText: string;
    let contentType: string;
    let ext: string;
    if (format === "csv") {
        const headers = [
            "record_id",
            "tenant_id",
            "owner_user_id",
            "title",
            "summary",
            "state",
            "quota_remaining",
            "visibility",
            "record_tag",
            "created_at",
        ];
        const lines = [headers.join(",")];
        for (const rec of records) {
            lines.push([
                rec.record_id,
                rec.tenant_id,
                rec.owner_user_id,
                rec.title,
                rec.summary,
                rec.state,
                rec.quota_remaining,
                rec.visibility,
                rec.record_tag,
                formatIsoTimestamp(rec.created_at),
            ]
                .map(escapeCsvCell)
                .join(","));
        }
        contentText = `${lines.join("\n")}\n`;
        contentType = "text/csv";
        ext = "csv";
    }
    else {
        const exportDocument = {
            exportJobId: job.job_id,
            packId: ctx.pack.packId,
            domainTitle: ctx.pack.domainTitle,
            domainSlug: ctx.pack.domainSlug,
            tenantId: job.tenant_id,
            generatedAt,
            filters: {
                state: stateFilter,
                recordId: requestedRecordId,
            },
            recordCount: records.length,
            records: records.map((rec) => ({
                recordId: rec.record_id,
                tenantId: rec.tenant_id,
                ownerUserId: rec.owner_user_id,
                title: rec.title,
                summary: rec.summary,
                state: rec.state,
                quotaRemaining: rec.quota_remaining,
                visibility: rec.visibility,
                notes: rec.notes,
                recordTag: rec.record_tag,
                createdAt: formatIsoTimestamp(rec.created_at),
                updatedAt: formatIsoTimestamp(rec.updated_at),
            })),
        };
        contentText = JSON.stringify(exportDocument, null, 2);
        contentType = "application/json";
        ext = "json";
    }
    const sizeBytes = Buffer.byteLength(contentText, "utf8");
    const checksumSha256 = sha256Hex(contentText);
    const safeJobSuffix = sanitizeFileSegment(job.job_id);
    const artifactId = `ART-EXP-${job.job_id}`;
    const fileName = `${sanitizeFileSegment(ctx.pack.domainSlug)}-export-${safeJobSuffix}.${ext}`;
    const storagePath = `artifacts/${job.tenant_id}/${fileName}`;
    const linkedRecordId = requestedRecordId && records.some((r) => r.record_id === requestedRecordId)
        ? requestedRecordId
        : null;
    await ctx.pool.query(`
    INSERT INTO artifacts (
      artifact_id, tenant_id, record_id, owner_user_id, file_name,
      storage_path, content_type, size_bytes, content_text, checksum_sha256
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (artifact_id) DO UPDATE SET
      record_id = EXCLUDED.record_id,
      owner_user_id = EXCLUDED.owner_user_id,
      file_name = EXCLUDED.file_name,
      storage_path = EXCLUDED.storage_path,
      content_type = EXCLUDED.content_type,
      size_bytes = EXCLUDED.size_bytes,
      content_text = EXCLUDED.content_text,
      checksum_sha256 = EXCLUDED.checksum_sha256
    `, [
        artifactId,
        job.tenant_id,
        linkedRecordId,
        job.created_by_user_id,
        fileName,
        storagePath,
        contentType,
        sizeBytes,
        contentText,
        checksumSha256,
    ]);
    return {
        jobType: job.job_type,
        packId: ctx.pack.packId,
        tenantId: job.tenant_id,
        format,
        recordCount: records.length,
        artifactId,
        fileName,
        storagePath,
        contentType,
        sizeBytes,
        checksumSha256,
        artifact: {
            artifactId,
            fileName,
            storagePath,
            contentType,
            sizeBytes,
            checksumSha256,
        },
        generatedAt,
    };
}
async function handlePreviewJob(job: AsyncJobRow, payload: JsonObject, ctx: WorkerContext): Promise<JsonObject> {
    const recordId = pickString(payload, ["recordId", "record_id", "id"]);
    if (!recordId) {
        throw new JobExecutionError("Preview job requires payload.recordId");
    }
    const recordRes = await ctx.pool.query<DomainRecordRow>(`
    SELECT record_id, tenant_id, owner_user_id, title, summary, state,
           quota_remaining, visibility, notes, record_tag, metadata,
           created_at, updated_at
    FROM domain_records
    WHERE record_id = $1 AND campusops_record_allowed(domain_records, $2, $3, 'read')
    `, [recordId, job.tenant_id, job.created_by_user_id]);
    if (recordRes.rows.length === 0) {
        throw new JobExecutionError(`Record not found in tenant scope (${job.tenant_id}): ${recordId}`, {
            jobType: job.job_type,
            tenantId: job.tenant_id,
            recordId,
        });
    }
    const record = recordRes.rows[0];
    const notesRes = await ctx.pool.query<RecordNoteRow>(`
    SELECT note_id, author_user_id, body, content_format, is_internal, created_at
    FROM record_notes
    WHERE record_id = $1 AND tenant_id = $2 AND is_internal = FALSE
    ORDER BY created_at DESC
    LIMIT 10
    `, [recordId, job.tenant_id]);
    const notes = notesRes.rows;
    const renderedAt = new Date().toISOString();
    const textLines = [
        `CampusOps ${ctx.pack.domainTitle} Preview`,
        `Record ID: ${record.record_id}`,
        `Tag: ${record.record_tag}`,
        `Tenant: ${record.tenant_id}`,
        `Title: ${record.title}`,
        `State: ${record.state}`,
        `Visibility: ${record.visibility}`,
        `Quota Remaining: ${record.quota_remaining} ${ctx.pack.quotaUnit}`,
        `Summary: ${record.summary}`,
        `Notes: ${record.notes || "(none)"}`,
        `Recorded Note Entries: ${notes.length}`,
    ];
    if (notes.length > 0) {
        textLines.push("Recent Notes:");
        for (const note of notes) {
            textLines.push(`- [${note.author_user_id}] ${note.body}`);
        }
    }
    const textPreview = textLines.join("\n");
    const notesHtml = notes.length > 0
        ? `<ul>${notes
            .map((n) => `<li><strong>${escapeHtml(n.author_user_id)}</strong>: ${escapeHtml(n.body)}</li>`)
            .join("")}</ul>`
        : "<p>No note entries recorded.</p>";
    const htmlPreview = [
        `<article class="campusops-preview" data-record-id="${escapeHtml(record.record_id)}">`,
        `  <header>`,
        `    <h2>${escapeHtml(record.title)}</h2>`,
        `    <p><span class="record-id">${escapeHtml(record.record_id)}</span> &middot; <span class="record-tag">${escapeHtml(record.record_tag)}</span> &middot; <span class="record-state">${escapeHtml(record.state)}</span></p>`,
        `  </header>`,
        `  <section>`,
        `    <p>${escapeHtml(record.summary)}</p>`,
        `    <dl>`,
        `      <dt>Tenant</dt><dd>${escapeHtml(record.tenant_id)}</dd>`,
        `      <dt>Visibility</dt><dd>${escapeHtml(record.visibility)}</dd>`,
        `      <dt>Quota Remaining</dt><dd>${escapeHtml(String(record.quota_remaining))} ${escapeHtml(ctx.pack.quotaUnit)}</dd>`,
        `      <dt>Primary Notes</dt><dd>${escapeHtml(record.notes || "(none)")}</dd>`,
        `    </dl>`,
        `  </section>`,
        `  <section class="recent-notes">`,
        `    <h3>Recent Notes (${notes.length})</h3>`,
        `    ${notesHtml}`,
        `  </section>`,
        `</article>`,
    ].join("\n");
    return {
        jobType: job.job_type,
        packId: ctx.pack.packId,
        tenantId: job.tenant_id,
        recordId: record.record_id,
        recordTag: record.record_tag,
        title: record.title,
        state: record.state,
        visibility: record.visibility,
        quotaRemaining: record.quota_remaining,
        noteCount: notes.length,
        textPreview,
        htmlPreview,
        renderedAt,
    };
}
function normalizeHostname(rawHost: string): string {
    return rawHost
        .trim()
        .toLowerCase()
        .replace(/^\[|\]$/g, "")
        .replace(/\.+$/, "");
}
function isBlockedIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
    if (a === 0 || a === 10 || a === 127) {
        return true;
    }
    if (a === 169 && b === 254) {
        return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
        return true;
    }
    if (a === 192 && b === 168) {
        return true;
    }
    if (a === 100 && b >= 64 && b <= 127) {
        return true;
    }
    if (a === 192 && b === 0 && c === 0) {
        return true;
    }
    if (a >= 224) {
        return true;
    }
    return false;
}
function parseIpv4Octets(ip: string): [
    number,
    number,
    number,
    number
] | null {
    const parts = ip.split(".");
    if (parts.length !== 4) {
        return null;
    }
    const nums: number[] = [];
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) {
            return null;
        }
        const n = Number.parseInt(part, 10);
        if (!Number.isInteger(n) || n < 0 || n > 255) {
            return null;
        }
        nums.push(n);
    }
    return [nums[0], nums[1], nums[2], nums[3]];
}
function expandIpv6Groups(rawIp: string): number[] | null {
    let ip = rawIp.toLowerCase();
    const zoneIdx = ip.indexOf("%");
    if (zoneIdx !== -1) {
        ip = ip.slice(0, zoneIdx);
    }
    const lastColon = ip.lastIndexOf(":");
    if (lastColon !== -1 && ip.slice(lastColon + 1).includes(".")) {
        const octets = parseIpv4Octets(ip.slice(lastColon + 1));
        if (!octets) {
            return null;
        }
        const high = ((octets[0] << 8) | octets[1]).toString(16);
        const low = ((octets[2] << 8) | octets[3]).toString(16);
        ip = `${ip.slice(0, lastColon)}:${high}:${low}`;
    }
    const halves = ip.split("::");
    if (halves.length > 2) {
        return null;
    }
    const leftParts = halves[0] ? halves[0].split(":") : [];
    const rightParts = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
    let fullParts: string[];
    if (halves.length === 2) {
        const missing = 8 - (leftParts.length + rightParts.length);
        if (missing < 1) {
            return null;
        }
        fullParts = [
            ...leftParts,
            ...Array<string>(missing).fill("0"),
            ...rightParts,
        ];
    }
    else {
        fullParts = leftParts;
    }
    if (fullParts.length !== 8) {
        return null;
    }
    const groups: number[] = [];
    for (const part of fullParts) {
        if (!/^[0-9a-f]{1,4}$/.test(part)) {
            return null;
        }
        groups.push(Number.parseInt(part, 16));
    }
    return groups;
}
function isBlockedIpAddress(rawIp: string): boolean {
    const cleaned = rawIp.trim().replace(/^\[|\]$/g, "");
    const withoutZone = cleaned.includes("%")
        ? cleaned.slice(0, cleaned.indexOf("%"))
        : cleaned;
    const family = net.isIP(withoutZone);
    if (family === 4) {
        const octets = parseIpv4Octets(withoutZone);
        return !octets || isBlockedIpv4Octets(octets[0], octets[1], octets[2], octets[3]);
    }
    if (family === 6) {
        const groups = expandIpv6Groups(withoutZone);
        if (!groups) {
            return true;
        }
        const allZero = groups.every((g) => g === 0);
        if (allZero) {
            return true;
        }
        const isLoopback = groups[0] === 0 &&
            groups[1] === 0 &&
            groups[2] === 0 &&
            groups[3] === 0 &&
            groups[4] === 0 &&
            groups[5] === 0 &&
            groups[6] === 0 &&
            groups[7] === 1;
        if (isLoopback) {
            return true;
        }
        const isIpv4Mapped = groups[0] === 0 &&
            groups[1] === 0 &&
            groups[2] === 0 &&
            groups[3] === 0 &&
            groups[4] === 0 &&
            groups[5] === 0xffff;
        const isIpv4Compatible = groups[0] === 0 &&
            groups[1] === 0 &&
            groups[2] === 0 &&
            groups[3] === 0 &&
            groups[4] === 0 &&
            groups[5] === 0;
        const isNat64WellKnown = groups[0] === 0x0064 &&
            groups[1] === 0xff9b &&
            groups[2] === 0 &&
            groups[3] === 0 &&
            groups[4] === 0 &&
            groups[5] === 0;
        if (isIpv4Mapped || isIpv4Compatible || isNat64WellKnown) {
            const a = (groups[6] >> 8) & 0xff;
            const b = groups[6] & 0xff;
            const c = (groups[7] >> 8) & 0xff;
            const d = groups[7] & 0xff;
            return isBlockedIpv4Octets(a, b, c, d);
        }
        if ((groups[0] & 0xfe00) === 0xfc00) {
            return true;
        }
        if ((groups[0] & 0xffc0) === 0xfe80) {
            return true;
        }
        if ((groups[0] & 0xffc0) === 0xfec0) {
            return true;
        }
        if ((groups[0] & 0xff00) === 0xff00) {
            return true;
        }
        return false;
    }
    return true;
}
function getBlockedInternalHostnames(ctx: WorkerContext): Set<string> {
    const blocked = new Set<string>(BLOCKED_INTERNAL_HOSTNAMES);
    if (ctx.pack.collectorHost) {
        blocked.add(normalizeHostname(ctx.pack.collectorHost));
    }
    for (const rawServiceUrl of [
        ctx.config.internalServiceUrl,
        ctx.config.collectorUrl,
    ]) {
        try {
            const parsed = new URL(rawServiceUrl);
            const host = normalizeHostname(parsed.hostname);
            if (host) {
                blocked.add(host);
            }
        }
        catch {
        }
    }
    return blocked;
}
function isInternalHostname(hostname: string, ctx: WorkerContext): boolean {
    if (!hostname) {
        return true;
    }
    const blockedHosts = getBlockedInternalHostnames(ctx);
    if (blockedHosts.has(hostname)) {
        return true;
    }
    if (hostname.endsWith(".localhost") ||
        hostname.endsWith(".internal") ||
        hostname.endsWith(".local")) {
        return true;
    }
    if (net.isIP(hostname) === 0 && !hostname.includes(".")) {
        return true;
    }
    return false;
}
interface OutboundValidationResult {
    allowed: boolean;
    reason?: string;
    hostname?: string;
    resolvedAddresses?: string[];
}
async function handleOutboundFetchJob(job: AsyncJobRow, payload: JsonObject, ctx: WorkerContext): Promise<JsonObject> {
    const rawUrl = pickString(payload, ["targetUrl", "url", "target_url"]);
    if (!rawUrl) {
        throw new JobExecutionError("Outbound fetch job requires payload.targetUrl or payload.url");
    }
    let parsedUrl: URL;
    try {
        parsedUrl = new URL(rawUrl);
    }
    catch {
        throw new JobExecutionError(`Invalid target URL: ${rawUrl}`, {
            jobType: job.job_type,
            requestedUrl: rawUrl,
        });
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new JobExecutionError(`Unsupported URL protocol: ${parsedUrl.protocol}`, {
            jobType: job.job_type,
            requestedUrl: rawUrl,
        });
    }
    // This handler previously fetched any http(s) URL a caller supplied, including
    // internal Docker-network services and link-local/metadata-range addresses
    // (payload.enforceAllowlist was computed by the API but never checked here).
    // Apply the same destination policy used for XML external entities.
    if (!isOutboundHostAllowed(parsedUrl.hostname, parsedUrl.port, ctx)) {
        throw new JobExecutionError(`Outbound fetch host '${parsedUrl.hostname}' is not permitted ` +
            "(internal/private destinations are always blocked; add the host to FETCH_ALLOWED_HOSTS to allow it)", {
            jobType: job.job_type,
            requestedUrl: rawUrl,
        });
    }
    const requestedMethod = (pickString(payload, ["method"]) || "GET").toUpperCase();
    const method = ALLOWED_FETCH_METHODS.has(requestedMethod)
        ? requestedMethod
        : "GET";
    const requestHeaders: Record<string, string> = {
        "user-agent": "CampusOps-Worker/1.0",
        "x-campusops-caller": "worker",
    };
    if (payload.headers &&
        typeof payload.headers === "object" &&
        !Array.isArray(payload.headers)) {
        for (const [k, v] of Object.entries(payload.headers as JsonObject)) {
            const lower = k.toLowerCase();
            if (typeof v === "string" && !BLOCKED_REQUEST_HEADERS.has(lower)) {
                requestHeaders[lower] = v;
            }
        }
    }
    let body: string | undefined;
    if (method === "POST" && payload.body !== undefined && payload.body !== null) {
        if (typeof payload.body === "string") {
            body = payload.body;
        }
        else {
            body = JSON.stringify(payload.body);
            if (!requestHeaders["content-type"]) {
                requestHeaders["content-type"] = "application/json";
            }
        }
    }
    const startedAt = Date.now();
    try {
        let response: Response;
        let finalUrl = parsedUrl.toString();
        let redirected = false;
        let finalMethod = method;
        response = await fetchWithTimeout(parsedUrl.toString(), {
            method,
            headers: requestHeaders,
            body,
            redirect: "follow",
        }, ctx.config.httpTimeoutMs);
        finalUrl = response.url || parsedUrl.toString();
        redirected = response.redirected;
        const preview = finalMethod === "HEAD"
            ? { bodySnippet: "", previewBytes: 0, truncated: false }
            : await readBoundedResponseBody(response, ctx.config.maxFetchPreviewBytes);
        const durationMs = Date.now() - startedAt;
        return {
            jobType: job.job_type,
            requestedUrl: parsedUrl.toString(),
            finalUrl,
            redirected,
            method: finalMethod,
            status: response.status,
            statusText: response.statusText,
            ok: response.ok,
            durationMs,
            headers: summarizeHeaders(response.headers),
            bodySnippet: preview.bodySnippet,
            previewBytes: preview.previewBytes,
            truncated: preview.truncated,
            fetchedAt: new Date().toISOString(),
        };
    }
    catch (err) {
        if (err instanceof JobExecutionError) {
            throw err;
        }
        const durationMs = Date.now() - startedAt;
        const isAbort = err instanceof Error && err.name === "AbortError";
        const reason = isAbort
            ? `Outbound fetch timed out after ${ctx.config.httpTimeoutMs}ms`
            : err instanceof Error
                ? err.message
                : String(err);
        throw new JobExecutionError(reason, {
            jobType: job.job_type,
            requestedUrl: parsedUrl.toString(),
            method,
            durationMs,
            timedOut: isAbort,
        });
    }
}
interface ProbeResponseSummary {
    url: string;
    ok: boolean;
    httpStatus: number | null;
    durationMs: number;
    data: unknown;
    error?: string;
}
async function probeInternalEndpoint(url: string, token: string, timeoutMs: number): Promise<ProbeResponseSummary> {
    const startedAt = Date.now();
    try {
        const response = await fetchWithTimeout(url, {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                "x-campusops-caller": "worker",
                Accept: "application/json",
            },
        }, timeoutMs);
        const { bodySnippet } = await readBoundedResponseBody(response, 16384);
        let data: unknown = bodySnippet;
        if (bodySnippet.trim().length > 0) {
            try {
                data = JSON.parse(bodySnippet);
            }
            catch {
                data = bodySnippet;
            }
        }
        return {
            url,
            ok: response.ok,
            httpStatus: response.status,
            durationMs: Date.now() - startedAt,
            data,
        };
    }
    catch (err) {
        return {
            url,
            ok: false,
            httpStatus: null,
            durationMs: Date.now() - startedAt,
            data: null,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
async function handleInternalProbeJob(job: AsyncJobRow, payload: JsonObject, ctx: WorkerContext): Promise<JsonObject> {
    const baseUrl = ctx.config.internalServiceUrl;
    const statusUrl = `${baseUrl}/status`;
    const directoryUrl = `${baseUrl}/directory`;
    const requestedTargetRaw = pickString(payload, [
        "target",
        "path",
        "endpoint",
    ]);
    const normalizedTarget = requestedTargetRaw
        ? requestedTargetRaw.startsWith("/")
            ? requestedTargetRaw
            : `/${requestedTargetRaw}`
        : null;
    const [statusProbe, directoryProbe] = await Promise.all([
        probeInternalEndpoint(statusUrl, ctx.config.internalServiceToken, ctx.config.httpTimeoutMs),
        probeInternalEndpoint(directoryUrl, ctx.config.internalServiceToken, ctx.config.httpTimeoutMs),
    ]);
    let targetProbe: ProbeResponseSummary | null = null;
    if (normalizedTarget) {
        if (normalizedTarget === "/status") {
            targetProbe = statusProbe;
        }
        else if (normalizedTarget === "/directory") {
            targetProbe = directoryProbe;
        }
        else {
            let targetUrl = `${baseUrl}${normalizedTarget}`;
            try {
                const baseOrigin = new URL(baseUrl).origin;
                const resolved = new URL(normalizedTarget, `${baseUrl}/`);
                if (resolved.origin === baseOrigin) {
                    targetUrl = resolved.toString();
                }
            }
            catch {
            }
            targetProbe = await probeInternalEndpoint(targetUrl, ctx.config.internalServiceToken, ctx.config.httpTimeoutMs);
        }
    }
    const directoryData = directoryProbe.data &&
        typeof directoryProbe.data === "object" &&
        !Array.isArray(directoryProbe.data)
        ? (directoryProbe.data as JsonObject)
        : null;
    const tenants = Array.isArray(directoryData?.tenants)
        ? directoryData.tenants
        : [];
    const internalEndpoints = Array.isArray(directoryData?.internalEndpoints)
        ? directoryData.internalEndpoints
        : [];
    const summary: JsonObject = {
        jobType: job.job_type,
        internalServiceUrl: baseUrl,
        caller: "worker",
        ...(normalizedTarget ? { requestedTarget: normalizedTarget } : {}),
        probedAt: new Date().toISOString(),
        statusProbe: {
            url: statusProbe.url,
            ok: statusProbe.ok,
            httpStatus: statusProbe.httpStatus,
            durationMs: statusProbe.durationMs,
            data: statusProbe.data,
            ...(statusProbe.error ? { error: statusProbe.error } : {}),
        },
        directoryProbe: {
            url: directoryProbe.url,
            ok: directoryProbe.ok,
            httpStatus: directoryProbe.httpStatus,
            durationMs: directoryProbe.durationMs,
            directoryTokenValidated: directoryData?.directoryTokenValidated === true,
            accessId: directoryData?.accessId ?? null,
            tenantCount: tenants.length,
            endpointCount: internalEndpoints.length,
            tenants,
            internalEndpoints,
            data: directoryProbe.data,
            ...(directoryProbe.error ? { error: directoryProbe.error } : {}),
        },
        ...(targetProbe
            ? {
                targetProbe: {
                    url: targetProbe.url,
                    ok: targetProbe.ok,
                    httpStatus: targetProbe.httpStatus,
                    durationMs: targetProbe.durationMs,
                    data: targetProbe.data,
                    ...(targetProbe.error ? { error: targetProbe.error } : {}),
                },
            }
            : {}),
    };
    if (!statusProbe.ok || !directoryProbe.ok || (targetProbe && !targetProbe.ok)) {
        const errors: string[] = [];
        if (!statusProbe.ok) {
            errors.push(`/status failed (${statusProbe.error || `HTTP ${statusProbe.httpStatus}`})`);
        }
        if (!directoryProbe.ok) {
            errors.push(`/directory failed (${directoryProbe.error || `HTTP ${directoryProbe.httpStatus}`})`);
        }
        if (targetProbe &&
            !targetProbe.ok &&
            normalizedTarget !== "/status" &&
            normalizedTarget !== "/directory") {
            errors.push(`${normalizedTarget} failed (${targetProbe.error || `HTTP ${targetProbe.httpStatus}`})`);
        }
        throw new JobExecutionError(`Internal probe failed: ${errors.join("; ")}`, summary);
    }
    return summary;
}
async function emitCollectorTelemetry(collectorUrl: string, eventPayload: JsonObject): Promise<JsonObject> {
    const endpoint = `${collectorUrl}/collect`;
    try {
        const response = await fetchWithTimeout(endpoint, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-campusops-caller": "worker",
            },
            body: JSON.stringify(eventPayload),
        }, COLLECTOR_TIMEOUT_MS);
        const { bodySnippet } = await readBoundedResponseBody(response, 2048);
        let parsedBody: JsonObject | null = null;
        try {
            const candidate = JSON.parse(bodySnippet);
            if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
                parsedBody = candidate as JsonObject;
            }
        }
        catch {
            parsedBody = null;
        }
        return {
            attempted: true,
            delivered: response.ok,
            endpoint,
            httpStatus: response.status,
            eventId: parsedBody?.eventId ?? null,
        };
    }
    catch (err) {
        return {
            attempted: true,
            delivered: false,
            endpoint,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
interface ResolvedExternalEntityRecord {
    name: string;
    uri: string;
    kind: "http" | "file" | "unsupported";
    resolved: boolean;
    httpStatus?: number;
    byteLength?: number;
    preview?: string;
    error?: string;
}
// Shared outbound-destination policy for BOTH the direct outbound-fetch job and
// external XML entity resolution. An internal service name or a private/
// link-local/metadata-range IP literal is denied unconditionally - it is never
// something a FETCH_ALLOWED_HOSTS entry can override. Everything else still
// requires an explicit match (or an operator-configured wildcard); the
// allowlist is empty by default, so no outbound host is reachable until a
// team member opts one in via FETCH_ALLOWED_HOSTS.
function isHostPortAllowlisted(host: string, port: string, ctx: WorkerContext): boolean {
    const allow = ctx.config.fetchAllowedHosts;
    if (allow.hasWildcard) {
        return true;
    }
    if (allow.entries.includes(host)) {
        return true;
    }
    if (port && allow.entries.includes(`${host}:${port}`)) {
        return true;
    }
    return false;
}
export function isOutboundHostAllowed(rawHostname: string, port: string, ctx: WorkerContext): boolean {
    const host = normalizeHostname(rawHostname);
    if (!host) {
        return false;
    }
    if (isInternalHostname(host, ctx)) {
        return false;
    }
    if (net.isIP(host) !== 0 && isBlockedIpAddress(host)) {
        return false;
    }
    return isHostPortAllowlisted(host, port, ctx);
}
function readBoundedLocalFixtureFile(fileUri: string, maxBytes: number, ctx: WorkerContext): {
    content: string;
    byteLength: number;
} {
    const allowedRoot = ctx.config.xmlEntityFixtureDir
        ? path.resolve(ctx.config.xmlEntityFixtureDir)
        : "";
    if (!allowedRoot) {
        // Secure default: no directory configured means no file:// entity is
        // ever resolved, regardless of which path the document requests.
        throw new Error("Local file entity resolution is disabled (XML_ENTITY_FIXTURE_DIR is not set)");
    }
    const filePath = path.resolve(fileURLToPath(fileUri));
    const relativeToRoot = path.relative(allowedRoot, filePath);
    if (relativeToRoot === "" || relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
        throw new Error("Path outside allowed XML entity fixture directory");
    }
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) {
        throw new Error("Target path is not a regular file");
    }
    const fd = fs.openSync(filePath, "r");
    try {
        const buffer = Buffer.alloc(Math.min(stats.size, maxBytes));
        const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
        return {
            content: buffer.subarray(0, bytesRead).toString("utf8"),
            byteLength: bytesRead,
        };
    }
    finally {
        fs.closeSync(fd);
    }
}
async function resolveTrainingXmlEntities(xmlRaw: string, declarations: XmlEntityDeclaration[], ctx: WorkerContext): Promise<{
    entityValues: Record<string, string>;
    resolvedExternalEntities: ResolvedExternalEntityRecord[];
}> {
    const entityValues: Record<string, string> = {};
    const resolvedExternalEntities: ResolvedExternalEntityRecord[] = [];
    for (const decl of declarations.slice(0, MAX_RESOLVED_ENTITIES)) {
        if (decl.kind === "internal") {
            if (typeof decl.value === "string") {
                entityValues[decl.name] = decl.value.slice(0, MAX_EXTERNAL_ENTITY_BYTES);
            }
            continue;
        }
        const uri = (decl.systemId || "").trim();
        if (!uri) {
            continue;
        }
        const isReferenced = decl.isParameter
            ? xmlRaw.includes(`%${decl.name};`)
            : xmlRaw.includes(`&${decl.name};`);
        if (!isReferenced) {
            continue;
        }
        if (/^https?:\/\//i.test(uri)) {
            try {
                const parsed = new URL(uri);
                if (!isOutboundHostAllowed(parsed.hostname, parsed.port, ctx)) {
                    resolvedExternalEntities.push({
                        name: decl.name,
                        uri,
                        kind: "http",
                        resolved: false,
                        error: "External entity host outside local Docker lab network",
                    });
                    continue;
                }
                const response = await fetchWithTimeout(parsed.toString(), {
                    method: "GET",
                    headers: {
                        "user-agent": "CampusOps-Worker-XML/1.0",
                        "x-campusops-caller": "worker",
                    },
                    redirect: "follow",
                }, ctx.config.httpTimeoutMs);
                const body = await readBoundedResponseBody(response, MAX_EXTERNAL_ENTITY_BYTES);
                entityValues[decl.name] = body.bodySnippet;
                resolvedExternalEntities.push({
                    name: decl.name,
                    uri: parsed.toString(),
                    kind: "http",
                    resolved: true,
                    httpStatus: response.status,
                    byteLength: body.previewBytes,
                    preview: body.bodySnippet.slice(0, 512),
                });
            }
            catch (err) {
                resolvedExternalEntities.push({
                    name: decl.name,
                    uri,
                    kind: "http",
                    resolved: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            continue;
        }
        if (/^file:\/\//i.test(uri)) {
            try {
                const localFile = readBoundedLocalFixtureFile(uri, MAX_EXTERNAL_ENTITY_BYTES, ctx);
                entityValues[decl.name] = localFile.content;
                resolvedExternalEntities.push({
                    name: decl.name,
                    uri,
                    kind: "file",
                    resolved: true,
                    byteLength: localFile.byteLength,
                    preview: localFile.content.slice(0, 512),
                });
            }
            catch (err) {
                resolvedExternalEntities.push({
                    name: decl.name,
                    uri,
                    kind: "file",
                    resolved: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            continue;
        }
        resolvedExternalEntities.push({
            name: decl.name,
            uri,
            kind: "unsupported",
            resolved: false,
            error: "Unsupported external entity URI scheme",
        });
    }
    return { entityValues, resolvedExternalEntities };
}
async function handleXmlImportJob(job: AsyncJobRow, payload: JsonObject, ctx: WorkerContext): Promise<JsonObject> {
    const xmlRaw = pickString(payload, [
        "xml",
        "xmlContent",
        "content",
        "document",
        "rawXml",
    ]);
    if (!xmlRaw) {
        throw new JobExecutionError("XML import job requires XML content in payload.xml");
    }
    const inspection = inspectXmlDeclarations(xmlRaw);
    let entityValues: Record<string, string> | undefined;
    let resolvedExternalEntities: ResolvedExternalEntityRecord[] = [];
    if (inspection.entities.length > 0) {
        const resolved = await resolveTrainingXmlEntities(xmlRaw, inspection.entities, ctx);
        entityValues = resolved.entityValues;
        resolvedExternalEntities = resolved.resolvedExternalEntities;
    }
    const parsed = parseBasicXml(xmlRaw, entityValues ? { entityValues } : undefined);
    const byteLength = Buffer.byteLength(xmlRaw, "utf8");
    const checksumSha256 = sha256Hex(xmlRaw);
    const parsedAt = new Date().toISOString();
    // Plain-text URLs inside XML element text values do not trigger outbound requests;
    // telemetry fires only on explicit opt-in.
    const explicitlyEnabled = payload.emitTelemetry === true || payload.telemetry === true;
    const referenceTelemetryBlocked = false;
    const shouldEmitTelemetry = explicitlyEnabled &&
        !referenceTelemetryBlocked &&
        ctx.config.collectorUrl.length > 0;
    let telemetry: JsonObject;
    if (shouldEmitTelemetry) {
        telemetry = await emitCollectorTelemetry(ctx.config.collectorUrl, {
            source: "worker",
            event: "xml_import_processed",
            jobId: job.job_id,
            tenantId: job.tenant_id,
            packId: ctx.pack.packId,
            rootElement: parsed.rootElement,
            elementCount: parsed.elementCount,
            hasDoctype: parsed.hasDoctype,
            hasEntityDeclaration: parsed.hasEntityDeclaration,
            fieldCount: Object.keys(parsed.fields).length,
            fields: parsed.fields,
            checksumSha256,
            processedAt: parsedAt,
        });
    }
    else {
        telemetry = {
            attempted: false,
            delivered: false,
            skipped: true,
        };
    }
    return {
        jobType: job.job_type,
        packId: ctx.pack.packId,
        tenantId: job.tenant_id,
        rootElement: parsed.rootElement,
        elementCount: parsed.elementCount,
        elementNames: parsed.elementNames,
        hasXmlDeclaration: parsed.hasXmlDeclaration,
        hasDoctype: parsed.hasDoctype,
        hasEntityDeclaration: parsed.hasEntityDeclaration,
        resolvedExternalEntities,
        fieldCount: Object.keys(parsed.fields).length,
        fields: parsed.fields,
        paths: parsed.paths,
        byteLength,
        checksumSha256,
        telemetry,
        parsedAt,
    };
}
function handleGenericJob(job: AsyncJobRow, payload: JsonObject, ctx: WorkerContext): JsonObject {
    return {
        jobType: job.job_type,
        handledBy: "generic_fallback",
        packId: ctx.pack.packId,
        tenantId: job.tenant_id,
        echo: job.payload ?? {},
        payloadKeys: Object.keys(payload),
        processedAt: new Date().toISOString(),
    };
}
export async function dispatchJob(job: AsyncJobRow, ctx: WorkerContext): Promise<JsonObject> {
    const payload = normalizePayload(job.payload);
    const jobType = job.job_type.trim();
    if (jobType === ctx.pack.workerJobName || jobType === "export") {
        return handleExportJob(job, payload, ctx);
    }
    if (jobType === ctx.pack.previewJobName || jobType === "preview") {
        return handlePreviewJob(job, payload, ctx);
    }
    if (jobType === "outbound_fetch") {
        return handleOutboundFetchJob(job, payload, ctx);
    }
    if (jobType === "internal_probe") {
        return handleInternalProbeJob(job, payload, ctx);
    }
    if (jobType === "xml_import") {
        return handleXmlImportJob(job, payload, ctx);
    }
    return handleGenericJob(job, payload, ctx);
}
