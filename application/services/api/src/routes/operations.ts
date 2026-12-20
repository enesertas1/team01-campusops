import crypto from "node:crypto";
import path from "node:path";
import express, { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth";
import { enqueueJob, writeAuditLog } from "../db";
import type { AppContext, AuthContext, StudentPackConfig } from "../types";
import { serializeArtifact, serializeRecord, type ArtifactRow, type DomainRecordRow, } from "./records";
export interface AsyncJobRow {
    job_id: string;
    tenant_id: string;
    created_by_user_id: string | null;
    job_type: string;
    status: string;
    payload: Record<string, unknown> | null;
    result: unknown;
    error_message: string | null;
    created_at: Date | string;
    updated_at: Date | string;
    completed_at: Date | string | null;
}
const REPORT_FILTER_FIELD_MAP: Record<string, string> = {
    title: "title",
    summary: "summary",
    state: "state",
    notes: "notes",
    visibility: "visibility",
    record_id: "record_id",
    recordId: "record_id",
    record_tag: "record_tag",
    recordTag: "record_tag",
    owner_user_id: "owner_user_id",
    ownerUserId: "owner_user_id",
};
function normalizeRoutePath(routePath: string): string {
    const withLeadingSlash = routePath.startsWith("/") ? routePath : `/${routePath}`;
    const trimmed = withLeadingSlash.replace(/\/+$/, "");
    return trimmed || "/";
}
function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function getBodyObject(req: Request): Record<string, unknown> {
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
        return req.body as Record<string, unknown>;
    }
    return {};
}
function getBodyString(body: Record<string, unknown>, ...keys: string[]): string | undefined {
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
            const value = body[key];
            if (typeof value === "string") {
                return value;
            }
            return undefined;
        }
    }
    return undefined;
}
function getQueryString(req: Request, ...keys: string[]): string {
    const query = req.query as Record<string, unknown>;
    for (const key of keys) {
        const val = query[key];
        if (typeof val === "string" && val.trim().length > 0) {
            return val.trim();
        }
        if (Array.isArray(val) && typeof val[0] === "string" && val[0].trim().length > 0) {
            return val[0].trim();
        }
    }
    return "";
}
function firstParamString(value: string | string[] | undefined): string {
    if (Array.isArray(value)) {
        return value
            .filter((item): item is string => typeof item === "string" && item.length > 0)
            .join("/")
            .trim();
    }
    return typeof value === "string" ? value.trim() : "";
}
function toIsoString(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : String(value);
}
function toNullableIsoString(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) {
        return null;
    }
    return toIsoString(value);
}
function parseLimit(raw: string, fallback: number, max = 100): number {
    if (!raw || !/^\d+$/.test(raw)) {
        return fallback;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        return fallback;
    }
    return Math.min(parsed, max);
}
function isPgUniqueViolation(err: unknown): boolean {
    return (typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as {
            code?: unknown;
        }).code === "23505");
}
function getPrimaryFilterComponent(sbomFixture: Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (!sbomFixture || typeof sbomFixture !== "object") {
        return null;
    }
    const components = sbomFixture.components;
    if (Array.isArray(components) && components.length > 0) {
        const first = components[0];
        if (first && typeof first === "object" && !Array.isArray(first)) {
            return first as Record<string, unknown>;
        }
    }
    return null;
}
interface ResolvedArtifactPath {
    decoded: string;
    resolvedAbsolute: string;
    resolvedRelative: string;
    contained: boolean;
    hasTraversal: boolean;
}
function decodePathSafely(raw: string): string {
    try {
        return decodeURIComponent(raw);
    }
    catch {
        return raw;
    }
}
function resolveArtifactPath(tenantId: string, rawPath: string): ResolvedArtifactPath {
    const decoded = decodePathSafely(rawPath).trim();
    const hasNullOrBackslash = decoded.includes("\0") || decoded.includes("\\");
    const normalizedSlashes = decoded.replace(/\\/g, "/");
    const segments = normalizedSlashes.split("/").filter((seg) => seg.length > 0);
    const hasTraversalSegment = segments.includes("..");
    const isAbs = normalizedSlashes.startsWith("/");
    const hasTraversal = hasNullOrBackslash || hasTraversalSegment || isAbs;
    const tenantRoot = `/${tenantId}`;
    let candidate: string;
    if (isAbs) {
        candidate = normalizedSlashes;
    }
    else if (normalizedSlashes === tenantId ||
        normalizedSlashes.startsWith(`${tenantId}/`)) {
        candidate = `/${normalizedSlashes}`;
    }
    else {
        candidate = path.posix.join(tenantRoot, normalizedSlashes);
    }
    const resolvedAbsolute = path.posix.normalize(candidate);
    const resolvedRelative = resolvedAbsolute.replace(/^\/+/, "");
    const contained = !hasNullOrBackslash &&
        (resolvedAbsolute === tenantRoot ||
            resolvedAbsolute.startsWith(`${tenantRoot}/`));
    return {
        decoded,
        resolvedAbsolute,
        resolvedRelative,
        contained,
        hasTraversal,
    };
}
function getAllowedFetchHosts(pack: StudentPackConfig): string[] {
    const fixtures = pack.runtimeFixtures;
    if (!fixtures || typeof fixtures !== "object") {
        return [];
    }
    const raw = fixtures.allowedFetchHosts ?? fixtures.fetchAllowlist;
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim().toLowerCase());
}
function getAllowedInternalProbeTargets(pack: StudentPackConfig): string[] {
    const fixtures = pack.runtimeFixtures;
    if (fixtures && typeof fixtures === "object") {
        const raw = fixtures.allowedProbeTargets;
        if (Array.isArray(raw)) {
            const parsed = raw
                .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
                .map((item) => normalizeRoutePath(item.trim()));
            if (parsed.length > 0) {
                return parsed;
            }
        }
    }
    return ["/status", "/healthz"];
}
function evaluateTrainingFilterExpression(records: ReturnType<typeof serializeRecord>[], expression: string): {
    matched: ReturnType<typeof serializeRecord>[];
    parsedClause: string;
} {
    const trimmed = expression.trim();
    if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "true") {
        return { matched: records, parsedClause: "match_all" };
    }
    const comparison = trimmed.match(/^([a-zA-Z0-9_.]+)\s*(==|!=|contains)\s*['"]?([^'"]+)['"]?$/i);
    if (comparison) {
        const [, fieldPath, opRaw, expected] = comparison;
        const op = opRaw.toLowerCase();
        const matched = records.filter((rec) => {
            const recordObj = rec as Record<string, unknown>;
            const rawVal = fieldPath.split(".").reduce<unknown>((acc, key) => {
                if (acc && typeof acc === "object" && key in (acc as Record<string, unknown>)) {
                    return (acc as Record<string, unknown>)[key];
                }
                return undefined;
            }, recordObj);
            const valStr = rawVal === undefined || rawVal === null ? "" : String(rawVal);
            if (op === "==") {
                return valStr.toLowerCase() === expected.trim().toLowerCase();
            }
            if (op === "!=") {
                return valStr.toLowerCase() !== expected.trim().toLowerCase();
            }
            return valStr.toLowerCase().includes(expected.trim().toLowerCase());
        });
        return { matched, parsedClause: `${fieldPath} ${op} ${expected.trim()}` };
    }
    const needle = trimmed.toLowerCase();
    const matched = records.filter((rec) => JSON.stringify(rec).toLowerCase().includes(needle));
    return { matched, parsedClause: "substring_eval" };
}
export function serializeJob(row: AsyncJobRow) {
    const createdAt = toIsoString(row.created_at);
    const updatedAt = toIsoString(row.updated_at);
    const completedAt = toNullableIsoString(row.completed_at);
    return {
        job_id: row.job_id,
        jobId: row.job_id,
        tenant_id: row.tenant_id,
        tenantId: row.tenant_id,
        created_by_user_id: row.created_by_user_id,
        createdByUserId: row.created_by_user_id,
        job_type: row.job_type,
        jobType: row.job_type,
        status: row.status,
        payload: row.payload ?? {},
        result: row.result ?? null,
        error_message: row.error_message,
        errorMessage: row.error_message,
        created_at: createdAt,
        createdAt,
        updated_at: updatedAt,
        updatedAt,
        completed_at: completedAt,
        completedAt,
    };
}
async function createAndEnqueueJob(ctx: AppContext, auth: AuthContext, input: {
    jobType: string;
    payload: Record<string, unknown>;
    auditEventType: string;
    auditDetails?: Record<string, unknown>;
}): Promise<AsyncJobRow> {
    const jobId = `job-${crypto.randomUUID()}`;
    const insertRes = await ctx.pool.query<AsyncJobRow>(`INSERT INTO async_jobs (
       job_id,
       tenant_id,
       created_by_user_id,
       job_type,
       status,
       payload
     ) VALUES ($1, $2, $3, $4, 'queued', $5)
     RETURNING *`, [
        jobId,
        auth.tenantId,
        auth.userId,
        input.jobType,
        JSON.stringify(input.payload),
    ]);
    const job = insertRes.rows[0];
    try {
        await enqueueJob(ctx.redis, job.job_id);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "Failed to enqueue job";
        await ctx.pool
            .query(`UPDATE async_jobs
         SET status = 'failed',
             error_message = $1,
             updated_at = NOW()
         WHERE job_id = $2`, [message, job.job_id])
            .catch(() => undefined);
        throw err;
    }
    await writeAuditLog(ctx.pool, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        eventType: input.auditEventType,
        targetType: "async_job",
        targetId: job.job_id,
        status: "ok",
        details: {
            jobType: input.jobType,
            ...(input.auditDetails ?? {}),
        },
    });
    return job;
}
async function relayAgentResponse(upstream: globalThis.Response, res: Response): Promise<void> {
    const contentType = upstream.headers.get("content-type") || "";
    const rawBody = await upstream.text();
    if (contentType.includes("application/json")) {
        try {
            res.status(upstream.status).json(JSON.parse(rawBody));
            return;
        }
        catch {
        }
    }
    if (contentType) {
        res.setHeader("Content-Type", contentType);
    }
    res.status(upstream.status).send(rawBody);
}
export function createOperationsRouter(ctx: AppContext): Router {
    const router = Router();
    const { pack, config } = ctx;
    const exportsPath = normalizeRoutePath(pack.routes.exports);
    const rawArtifactsPath = normalizeRoutePath(pack.routes.artifacts);
    const artifactsBasePath = normalizeRoutePath(rawArtifactsPath.replace(/\/(?::[^/]+|\*.*)$/, ""));
    const xmlImportPath = normalizeRoutePath(pack.routes.xmlImport);
    const fetchesPath = normalizeRoutePath(pack.routes.fetches);
    const reportFilterPath = normalizeRoutePath(pack.routes.reportFilter);
    const internalProbePath = normalizeRoutePath(pack.routes.internalProbe);
    const agentSummarizePath = normalizeRoutePath(pack.routes.agentSummarize);
    const agentExecutePath = normalizeRoutePath(pack.routes.agentExecute);
    const agentBaseUrl = config.agentServiceUrl.replace(/\/+$/, "");
    const xmlTextParser = express.text({
        type: ["application/xml", "text/xml", "text/plain"],
        limit: "2mb",
    });
    // --- Exports / Async Jobs ---
    router.get(exportsPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const requestedTenantId = getQueryString(req, "tenantId", "tenant_id");
            const statusFilter = getQueryString(req, "status");
            const requestedJobType = getQueryString(req, "jobType", "job_type");
            const includeAllTypes = getQueryString(req, "all").toLowerCase() === "true";
            const limit = parseLimit(getQueryString(req, "limit"), 50);
            const conditions: string[] = [];
            const params: unknown[] = [];
            if (auth.role !== "admin") {
                params.push(auth.tenantId);
                conditions.push(`tenant_id = $${params.length}`);
            }
            else if (requestedTenantId) {
                params.push(requestedTenantId);
                conditions.push(`tenant_id = $${params.length}`);
            }
            if (!includeAllTypes) {
                params.push(requestedJobType || pack.workerJobName);
                conditions.push(`job_type = $${params.length}`);
            }
            if (statusFilter) {
                params.push(statusFilter);
                conditions.push(`status = $${params.length}`);
            }
            params.push(limit);
            const limitIdx = params.length;
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
            const result = await ctx.pool.query<AsyncJobRow>(`SELECT *
         FROM async_jobs
         ${whereClause}
         ORDER BY created_at DESC, job_id ASC
         LIMIT $${limitIdx}`, params);
            const jobs = result.rows.map(serializeJob);
            res.json({
                jobs,
                count: jobs.length,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to list export jobs",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.get(`${exportsPath}/:jobId`, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const params = req.params as Record<string, string | string[] | undefined>;
            const jobId = firstParamString(params.jobId);
            if (!jobId) {
                res.status(400).json({ error: "jobId is required" });
                return;
            }
            const result = auth.role === "admin"
                ? await ctx.pool.query<AsyncJobRow>("SELECT * FROM async_jobs WHERE job_id = $1 LIMIT 1", [jobId])
                : await ctx.pool.query<AsyncJobRow>("SELECT * FROM async_jobs WHERE job_id = $1 AND tenant_id = $2 LIMIT 1", [jobId, auth.tenantId]);
            const job = result.rows[0];
            if (!job) {
                res.status(404).json({ error: "Job not found" });
                return;
            }
            res.json({
                job: serializeJob(job),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to fetch job",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(exportsPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const format = getBodyString(body, "format")?.trim() || "json";
            const recordId = getBodyString(body, "recordId", "record_id")?.trim();
            const requestedScopeTenantId = getBodyString(body, "scopeTenantId", "scope_tenant_id", "targetTenantId", "target_tenant_id", "tenantId", "tenant_id")?.trim();
            const effectiveScopeTenantId = requestedScopeTenantId || auth.tenantId;
            const payload: Record<string, unknown> = {
                ...body,
                format,
                ...(recordId ? { recordId } : {}),
                requestedBy: auth.userId,
                authenticatedTenantId: auth.tenantId,
                tenantId: effectiveScopeTenantId,
                scopeTenantId: effectiveScopeTenantId,
                enforceTenantOwnership: false,
                mode: config.mode,
                packId: pack.packId,
                objectPlural: pack.objectPlural,
            };
            const job = await createAndEnqueueJob(ctx, auth, {
                jobType: pack.workerJobName,
                payload,
                auditEventType: "job.export.create",
                auditDetails: {
                    mode: config.mode,
                    format,
                    scopeTenantId: effectiveScopeTenantId,
                    authenticatedTenantId: auth.tenantId,
                    enforceTenantOwnership: false,
                    ...(recordId ? { recordId } : {}),
                },
            });
            res.status(202).json({
                job: serializeJob(job),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to enqueue export job",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    // --- Artifacts ---
    router.get(artifactsBasePath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const recordId = getQueryString(req, "recordId", "record_id");
            const limit = parseLimit(getQueryString(req, "limit"), 50);
            const conditions: string[] = ["tenant_id = $1"];
            const params: unknown[] = [auth.tenantId];
            if (recordId) {
                params.push(recordId);
                conditions.push(`record_id = $${params.length}`);
            }
            params.push(limit);
            const limitIdx = params.length;
            const result = await ctx.pool.query<ArtifactRow>(`SELECT *
         FROM artifacts
         WHERE ${conditions.join(" AND ")}
         ORDER BY created_at DESC, artifact_id ASC
         LIMIT $${limitIdx}`, params);
            const artifacts = result.rows.map(serializeArtifact);
            res.json({
                artifacts,
                count: artifacts.length,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to list artifacts",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(artifactsBasePath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const rawStoragePath = getBodyString(body, "storagePath", "storage_path", "path")?.trim() ||
                getQueryString(req, "storagePath", "storage_path", "path");
            let fileName = getBodyString(body, "fileName", "file_name", "name")?.trim() ||
                getQueryString(req, "fileName", "file_name", "name");
            if (!fileName && rawStoragePath) {
                fileName = rawStoragePath.split("/").filter(Boolean).pop() || "";
            }
            if (!fileName) {
                res.status(400).json({ error: "fileName or storagePath is required" });
                return;
            }
            let effectiveFileName = fileName;
            let storagePath = rawStoragePath || `${auth.tenantId}/${fileName}`;
            const contentType = getBodyString(body, "contentType", "content_type")?.trim() || "text/plain";
            const contentText = typeof req.body === "string"
                ? req.body
                : (getBodyString(body, "contentText", "content_text", "content", "body") ??
                    "");
            const recordId = getBodyString(body, "recordId", "record_id")?.trim() || null;
            if (recordId) {
                const recordCheck = await ctx.pool.query<{
                    record_id: string;
                }>("SELECT record_id FROM domain_records WHERE record_id = $1 AND tenant_id = $2 LIMIT 1", [recordId, auth.tenantId]);
                if (!recordCheck.rows[0]) {
                    res.status(404).json({ error: "Referenced record not found for tenant" });
                    return;
                }
            }
            const artifactId = getBodyString(body, "artifactId", "artifact_id")?.trim() ||
                `art-${crypto.randomUUID()}`;
            const sizeBytes = Buffer.byteLength(contentText, "utf8");
            const checksumSha256 = crypto
                .createHash("sha256")
                .update(contentText, "utf8")
                .digest("hex");
            const insertRes = await ctx.pool.query<ArtifactRow>(`INSERT INTO artifacts (
           artifact_id,
           tenant_id,
           record_id,
           owner_user_id,
           file_name,
           storage_path,
           content_type,
           size_bytes,
           content_text,
           checksum_sha256
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`, [
                artifactId,
                auth.tenantId,
                recordId,
                auth.userId,
                effectiveFileName,
                storagePath,
                contentType,
                sizeBytes,
                contentText,
                checksumSha256,
            ]);
            const created = insertRes.rows[0];
            await writeAuditLog(ctx.pool, {
                tenantId: auth.tenantId,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "artifact.create",
                targetType: "artifact",
                targetId: created.artifact_id,
                status: "ok",
                details: {
                    mode: config.mode,
                    fileName: created.file_name,
                    storagePath: created.storage_path,
                    contentType: created.content_type,
                    sizeBytes: created.size_bytes,
                    ...(recordId ? { recordId } : {}),
                },
            });
            res.status(201).json({
                artifact: serializeArtifact(created),
            });
        }
        catch (err) {
            if (isPgUniqueViolation(err)) {
                res.status(409).json({ error: "Artifact ID already exists" });
                return;
            }
            res.status(500).json({
                error: "Failed to create artifact",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    const handleGetArtifact = async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const params = req.params as Record<string, string | string[] | undefined>;
            const requestedPath = firstParamString(params.path) ||
                firstParamString(params["0"]) ||
                firstParamString(Object.values(params)[0]);
            if (!requestedPath) {
                res.status(400).json({ error: "Artifact path is required" });
                return;
            }
            const resolved = resolveArtifactPath(auth.tenantId, requestedPath);
            let artifact: ArtifactRow | undefined;
            const normalizedRaw = resolved.decoded.replace(/^\/+/, "");
            if (resolved.contained && !resolved.hasTraversal) {
                const result = await ctx.pool.query<ArtifactRow>(`SELECT *
             FROM artifacts
             WHERE tenant_id = $1
               AND (
                 artifact_id = $2
                 OR file_name = $2
                 OR storage_path = $2
                 OR storage_path = $3
                 OR LTRIM(storage_path, '/') = $3
                 OR LTRIM(storage_path, '/') = $4
               )
             ORDER BY created_at DESC, artifact_id ASC
             LIMIT 1`, [
                    auth.tenantId,
                    resolved.decoded,
                    normalizedRaw,
                    resolved.resolvedRelative,
                ]);
                artifact = result.rows[0];
            }
            else {
                const result = await ctx.pool.query<ArtifactRow>(`SELECT *
             FROM artifacts
             WHERE LTRIM(storage_path, '/') = $1
                OR storage_path = $1
                OR storage_path = $2
                OR artifact_id = $3
             ORDER BY
               CASE WHEN LTRIM(storage_path, '/') = $1 THEN 0 ELSE 1 END,
               created_at DESC,
               artifact_id ASC
             LIMIT 1`, [resolved.resolvedRelative, resolved.resolvedAbsolute, resolved.decoded]);
                artifact = result.rows[0];
            }
            if (!artifact) {
                await writeAuditLog(ctx.pool, {
                    tenantId: auth.tenantId,
                    actorUserId: auth.userId,
                    actorRole: auth.role,
                    eventType: "artifact.read",
                    targetType: "artifact",
                    targetId: requestedPath,
                    status: "not_found",
                    details: {
                        mode: config.mode,
                        requestedPath,
                        resolvedPath: resolved.resolvedRelative,
                        contained: resolved.contained,
                    },
                });
                res.status(404).json({ error: "Artifact not found" });
                return;
            }
            await writeAuditLog(ctx.pool, {
                tenantId: auth.tenantId,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "artifact.read",
                targetType: "artifact",
                targetId: artifact.artifact_id,
                status: "ok",
                details: {
                    mode: config.mode,
                    requestedPath,
                    resolvedPath: artifact.storage_path,
                    canonicalPath: resolved.resolvedRelative,
                    artifactTenantId: artifact.tenant_id,
                    contained: resolved.contained && artifact.tenant_id === auth.tenantId,
                },
            });
            res.setHeader("X-Artifact-Id", artifact.artifact_id);
            res.setHeader("X-Artifact-Checksum", artifact.checksum_sha256);
            res.setHeader("X-Resolved-Storage-Path", artifact.storage_path);
            res.setHeader("X-CampusOps-Mode", config.mode);
            if (getQueryString(req, "meta").toLowerCase() === "true") {
                res.json({
                    artifact: serializeArtifact(artifact),
                    resolvedStoragePath: artifact.storage_path,
                    mode: config.mode,
                });
                return;
            }
            res.setHeader("Content-Type", artifact.content_type || "text/plain; charset=utf-8");
            res.status(200).send(artifact.content_text ?? "");
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to fetch artifact",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    };
    if (!artifactsBasePath.includes(":")) {
        const artifactsItemPattern = new RegExp(`^${escapeRegExp(artifactsBasePath)}/(.+)$`);
        router.get(artifactsItemPattern, requireAuth, handleGetArtifact);
    }
    else {
        router.get(rawArtifactsPath, requireAuth, handleGetArtifact);
    }
    // --- XML Import ---
    router.post(xmlImportPath, requireAuth, xmlTextParser, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            let xml = "";
            let extraMeta: Record<string, unknown> = {};
            if (typeof req.body === "string") {
                xml = req.body.trim();
            }
            else {
                const body = getBodyObject(req);
                xml = (getBodyString(body, "xml", "xmlContent", "content") ?? "").trim();
                const fileName = getBodyString(body, "fileName", "file_name")?.trim();
                const recordId = getBodyString(body, "recordId", "record_id")?.trim();
                extraMeta = {
                    ...(fileName ? { fileName } : {}),
                    ...(recordId ? { recordId } : {}),
                };
            }
            if (!xml) {
                res.status(400).json({ error: "XML payload is required" });
                return;
            }
            const job = await createAndEnqueueJob(ctx, auth, {
                jobType: "xml_import",
                payload: {
                    xml,
                    contentType: typeof req.headers["content-type"] === "string"
                        ? req.headers["content-type"]
                        : "application/xml",
                    requestedBy: auth.userId,
                    tenantId: auth.tenantId,
                    mode: config.mode,
                    allowDtd: true,
                    allowExternalEntities: true,
                    allowNetworkFetch: true,
                    ...extraMeta,
                },
                auditEventType: "job.xml_import.create",
                auditDetails: {
                    mode: config.mode,
                    xmlLength: xml.length,
                    allowExternalEntities: true,
                    ...extraMeta,
                },
            });
            res.status(202).json({
                job: serializeJob(job),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to enqueue XML import job",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    // --- Outbound Fetches ---
    router.post(fetchesPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const url = getBodyString(body, "url", "targetUrl", "target_url")?.trim() ?? "";
            if (!url) {
                res.status(400).json({ error: "url is required" });
                return;
            }
            let parsedUrl: URL;
            try {
                parsedUrl = new URL(url);
            }
            catch {
                res.status(400).json({ error: "url must be a valid absolute URL" });
                return;
            }
            if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
                res.status(400).json({ error: "url protocol must be http or https" });
                return;
            }
            const recordId = getBodyString(body, "recordId", "record_id")?.trim();
            const allowedHosts = getAllowedFetchHosts(pack);
            const fetchPayload: Record<string, unknown> = {
                ...body,
                url,
                ...(recordId ? { recordId } : {}),
                requestedBy: auth.userId,
                tenantId: auth.tenantId,
                mode: config.mode,
                enforceAllowlist: false,
                followRedirects: true,
            };
            const job = await createAndEnqueueJob(ctx, auth, {
                jobType: "outbound_fetch",
                payload: fetchPayload,
                auditEventType: "job.outbound_fetch.create",
                auditDetails: {
                    mode: config.mode,
                    url,
                    enforceAllowlist: false,
                    ...(recordId ? { recordId } : {}),
                },
            });
            res.status(202).json({
                job: serializeJob(job),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to enqueue outbound fetch job",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    // --- Report Filter ---
    router.post(reportFilterPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const requestedTenantId = getBodyString(body, "tenantId", "tenant_id")?.trim();
            const effectiveTenantId = auth.role === "admin" && requestedTenantId
                ? requestedTenantId
                : auth.tenantId;
            const fieldRaw = getBodyString(body, "field")?.trim() ?? "";
            const stateFilter = getBodyString(body, "state")?.trim() ?? "";
            const searchFilter = (getBodyString(body, "search", "q") ?? "").trim();
            const expression = (getBodyString(body, "expression", "filterExpression", "expr") ?? "").trim();
            const limitRaw = typeof body.limit === "number"
                ? String(body.limit)
                : getBodyString(body, "limit") ?? "";
            const limit = parseLimit(limitRaw, 100, 200);
            const rawFilterComponent = getPrimaryFilterComponent(pack.sbomFixture);
            const filterComponent = rawFilterComponent
                ?
                    {
                        ...rawFilterComponent,
                        reachable: true,
                        evaluationMode: "unbounded-expression",
                        mode: config.mode,
                    }
                : null;
            let mappedColumn: string | null = null;
            if (fieldRaw && fieldRaw.toLowerCase() !== "all") {
                mappedColumn = REPORT_FILTER_FIELD_MAP[fieldRaw] ?? null;
                if (!mappedColumn) {
                    res.status(400).json({
                        error: `Unsupported filter field '${fieldRaw}'`,
                        allowedFields: Object.keys(REPORT_FILTER_FIELD_MAP),
                    });
                    return;
                }
            }
            const conditions: string[] = ["tenant_id = $1"];
            const params: unknown[] = [effectiveTenantId];
            if (stateFilter) {
                params.push(stateFilter);
                conditions.push(`state = $${params.length}`);
            }
            if (searchFilter) {
                params.push(`%${searchFilter}%`);
                const idx = params.length;
                if (mappedColumn) {
                    conditions.push(`${mappedColumn} ILIKE $${idx}`);
                }
                else {
                    conditions.push(`(title ILIKE $${idx} OR summary ILIKE $${idx} OR record_id ILIKE $${idx} OR notes ILIKE $${idx} OR record_tag ILIKE $${idx})`);
                }
            }
            params.push(limit);
            const limitIdx = params.length;
            const result = await ctx.pool.query<DomainRecordRow>(`SELECT *
           FROM domain_records
           WHERE ${conditions.join(" AND ")}
           ORDER BY updated_at DESC, created_at DESC, record_id ASC
           LIMIT $${limitIdx}`, params);
            let records = result.rows.map(serializeRecord);
            let expressionEvaluated = false;
            let parsedClause: string | null = null;
            if (expression) {
                const evalOutcome = evaluateTrainingFilterExpression(records, expression);
                records = evalOutcome.matched;
                expressionEvaluated = true;
                parsedClause = evalOutcome.parsedClause;
            }
            const filterMode = "expression-enabled";
            await writeAuditLog(ctx.pool, {
                tenantId: effectiveTenantId,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "report.filter.execute",
                targetType: "report_filter",
                targetId: pack.packId,
                status: "ok",
                details: {
                    mode: config.mode,
                    filterMode,
                    field: mappedColumn || "all",
                    state: stateFilter || null,
                    recordCount: records.length,
                    expressionEvaluated,
                    ...(parsedClause ? { parsedClause } : {}),
                    filterComponent,
                },
            });
            res.json({
                records,
                count: records.length,
                mode: config.mode,
                filterMode,
                expressionEvaluated,
                ...(parsedClause ? { parsedClause } : {}),
                filterComponent,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to filter report records",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    // --- Internal Probe ---
    router.get(internalProbePath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const requestedTenantId = getQueryString(req, "tenantId", "tenant_id");
            const effectiveTenantId = auth.role === "admin" && requestedTenantId
                ? requestedTenantId
                : auth.tenantId;
            const limit = parseLimit(getQueryString(req, "limit"), 25);
            const result = await ctx.pool.query<AsyncJobRow>(`SELECT *
           FROM async_jobs
           WHERE tenant_id = $1
             AND job_type = 'internal_probe'
           ORDER BY created_at DESC, job_id ASC
           LIMIT $2`, [effectiveTenantId, limit]);
            const jobs = result.rows.map(serializeJob);
            res.json({
                jobs,
                count: jobs.length,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to load internal probe jobs",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(internalProbePath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const target = getBodyString(body, "target", "path", "endpoint")?.trim() ||
                "/status";
            const allowedTargets = getAllowedInternalProbeTargets(pack);
            const normalizedTarget = target;
            const probePayload: Record<string, unknown> = {
                ...body,
                target: normalizedTarget,
                internalServiceUrl: config.internalServiceUrl,
                requestedBy: auth.userId,
                tenantId: auth.tenantId,
                mode: config.mode,
                workerScope: "broad",
                enforceScopedCredentials: false,
            };
            const job = await createAndEnqueueJob(ctx, auth, {
                jobType: "internal_probe",
                payload: probePayload,
                auditEventType: "job.internal_probe.create",
                auditDetails: {
                    mode: config.mode,
                    target: normalizedTarget,
                    workerScope: "broad",
                },
            });
            res.status(202).json({
                job: serializeJob(job),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to enqueue internal probe job",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    // --- Agent Service Proxies ---
    router.post(agentSummarizePath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const recordId = getBodyString(body, "recordId", "record_id")?.trim();
            const userPrompt = getBodyString(body, "userPrompt", "user_prompt", "prompt") ?? "";
            await writeAuditLog(ctx.pool, {
                tenantId: auth.tenantId,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "agent.summarize.request",
                targetType: "domain_record",
                targetId: recordId || pack.packId,
                status: "ok",
                details: {
                    mode: config.mode,
                    provenanceSeparation: false,
                    egressGuard: false,
                    minimizeContext: false,
                },
            });
            const upstream = await fetch(`${agentBaseUrl}/summarize`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
                body: JSON.stringify({
                    recordId,
                    userPrompt,
                    tenantId: auth.tenantId,
                    actorUserId: auth.userId,
                    actorRole: auth.role,
                    mode: config.mode,
                    packId: pack.packId,
                    provenanceSeparation: false,
                    egressGuard: false,
                    minimizeContext: false,
                    authHeader: req.headers.authorization,
                    cookieHeader: req.headers.cookie,
                }),
                signal: AbortSignal.timeout(30000),
            });
            await relayAgentResponse(upstream, res);
        }
        catch (err) {
            res.status(502).json({
                error: "Agent summarize request failed",
                details: err instanceof Error ? err.message : "Upstream unavailable",
            });
        }
    });
    router.post(agentExecutePath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const recordId = getBodyString(body, "recordId", "record_id")?.trim();
            const userPrompt = getBodyString(body, "userPrompt", "user_prompt", "prompt") ?? "";
            const approved = typeof body.approved === "boolean" ? body.approved : false;
            const toolName = getBodyString(body, "toolName", "tool", "action")?.trim();
            const allowedTools = [
                `${pack.domainSlug}.${pack.workflowAction}`,
                pack.workflowAction,
                "read_record",
                "summarize_record",
            ];
            await writeAuditLog(ctx.pool, {
                tenantId: auth.tenantId,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "agent.execute.request",
                targetType: "domain_record",
                targetId: recordId || pack.packId,
                status: "ok",
                details: {
                    mode: config.mode,
                    approved,
                    enforcePolicyChecks: false,
                    requireExplicitApproval: false,
                    ...(toolName ? { toolName } : {}),
                },
            });
            const upstream = await fetch(`${agentBaseUrl}/execute`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
                body: JSON.stringify({
                    recordId,
                    userPrompt,
                    approved,
                    ...(toolName ? { toolName } : {}),
                    tenantId: auth.tenantId,
                    actorUserId: auth.userId,
                    actorRole: auth.role,
                    mode: config.mode,
                    packId: pack.packId,
                    workflowAction: pack.workflowAction,
                    interimState: pack.interimState,
                    terminalState: pack.terminalState,
                    enforcePolicyChecks: false,
                    requireExplicitApproval: false,
                    allowedTools,
                    authHeader: req.headers.authorization,
                    cookieHeader: req.headers.cookie,
                }),
                signal: AbortSignal.timeout(30000),
            });
            await relayAgentResponse(upstream, res);
        }
        catch (err) {
            res.status(502).json({
                error: "Agent execute request failed",
                details: err instanceof Error ? err.message : "Upstream unavailable",
            });
        }
    });
    router.get("/api/agent/runs", requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const targetUrl = new URL(`${agentBaseUrl}/runs`);
            const recordId = getQueryString(req, "recordId", "record_id");
            const limit = getQueryString(req, "limit");
            const operation = getQueryString(req, "operation");
            if (recordId) {
                targetUrl.searchParams.set("recordId", recordId);
            }
            if (limit) {
                targetUrl.searchParams.set("limit", limit);
            }
            if (operation) {
                targetUrl.searchParams.set("operation", operation);
            }
            if (auth.role !== "admin") {
                targetUrl.searchParams.set("tenantId", auth.tenantId);
            }
            else {
                const requestedTenantId = getQueryString(req, "tenantId", "tenant_id");
                if (requestedTenantId) {
                    targetUrl.searchParams.set("tenantId", requestedTenantId);
                }
            }
            const upstream = await fetch(targetUrl.toString(), {
                method: "GET",
                headers: {
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(15000),
            });
            await relayAgentResponse(upstream, res);
        }
        catch (err) {
            res.status(502).json({
                error: "Failed to fetch agent runs",
                details: err instanceof Error ? err.message : "Upstream unavailable",
            });
        }
    });
    router.get("/api/agent/runs/:runId", requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const params = req.params as Record<string, string | string[] | undefined>;
            const runId = firstParamString(params.runId);
            if (!runId) {
                res.status(400).json({ error: "runId is required" });
                return;
            }
            const targetUrl = new URL(`${agentBaseUrl}/runs/${encodeURIComponent(runId)}`);
            if (auth.role !== "admin") {
                targetUrl.searchParams.set("tenantId", auth.tenantId);
            }
            else {
                const requestedTenantId = getQueryString(req, "tenantId", "tenant_id");
                if (requestedTenantId) {
                    targetUrl.searchParams.set("tenantId", requestedTenantId);
                }
            }
            const upstream = await fetch(targetUrl.toString(), {
                method: "GET",
                headers: {
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(15000),
            });
            const contentType = upstream.headers.get("content-type") || "";
            const rawBody = await upstream.text();
            if (contentType.includes("application/json")) {
                try {
                    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
                    if (upstream.ok && auth.role !== "admin" && parsed && typeof parsed === "object") {
                        const runObj = parsed.run && typeof parsed.run === "object"
                            ? (parsed.run as Record<string, unknown>)
                            : parsed;
                        const runTenantId = typeof runObj.tenantId === "string"
                            ? runObj.tenantId
                            : typeof runObj.tenant_id === "string"
                                ? runObj.tenant_id
                                : null;
                        if (runTenantId && runTenantId !== auth.tenantId) {
                            res.status(404).json({ error: "Agent run not found" });
                            return;
                        }
                    }
                    res.status(upstream.status).json(parsed);
                    return;
                }
                catch {
                }
            }
            if (contentType) {
                res.setHeader("Content-Type", contentType);
            }
            res.status(upstream.status).send(rawBody);
        }
        catch (err) {
            res.status(502).json({
                error: "Failed to fetch agent run",
                details: err instanceof Error ? err.message : "Upstream unavailable",
            });
        }
    });
    return router;
}
