import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { PoolClient } from "pg";
import { requireAuth } from "../auth";
import { writeAuditLog } from "../db";
import type { AppContext, AuthContext } from "../types";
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
export interface WorkflowTransitionRow {
    transition_id: string | number;
    record_id: string;
    tenant_id: string;
    actor_user_id: string;
    workflow_name: string;
    action: string;
    from_state: string;
    to_state: string;
    decision_source: string;
    comment: string;
    created_at: Date | string;
}
export interface QuotaLedgerRow {
    ledger_id: string | number;
    record_id: string;
    tenant_id: string;
    actor_user_id: string;
    delta: number;
    balance_after: number;
    quota_unit: string;
    reason: string;
    request_key: string | null;
    created_at: Date | string;
}
export interface ArtifactRow {
    artifact_id: string;
    tenant_id: string;
    record_id: string | null;
    owner_user_id: string | null;
    file_name: string;
    storage_path: string;
    content_type: string;
    size_bytes: number;
    content_text: string | null;
    checksum_sha256: string;
    created_at: Date | string;
}
export interface TransitionRecordInput {
    recordId: string;
    toState?: string;
    action?: string;
    comment?: string;
    decisionSource?: string;
    source?: string;
}
export type TransitionRecordResult = {
    ok: true;
    record: DomainRecordRow;
    transition: WorkflowTransitionRow;
} | {
    ok: false;
    status: 400 | 403 | 404 | 409;
    error: string;
};
export interface AddRecordNoteInput {
    recordId: string;
    body: string;
    contentFormat?: string;
    isInternal?: boolean;
    source?: string;
}
export type AddRecordNoteResult = {
    ok: true;
    note: RecordNoteRow;
} | {
    ok: false;
    status: 400 | 404;
    error: string;
};
const ALLOWED_VISIBILITIES = new Set(["tenant", "private"]);
function normalizeRoutePath(routePath: string): string {
    const withLeadingSlash = routePath.startsWith("/") ? routePath : `/${routePath}`;
    const trimmed = withLeadingSlash.replace(/\/+$/, "");
    return trimmed || "/";
}
function getBodyObject(req: Request): Record<string, unknown> {
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
        return req.body as Record<string, unknown>;
    }
    return {};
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
function firstParamString(value: string | string[] | undefined): string {
    if (Array.isArray(value)) {
        return (value[0] || "").trim();
    }
    return typeof value === "string" ? value.trim() : "";
}
function getRouteRecordId(req: Request): string {
    const params = req.params as Record<string, string | string[] | undefined>;
    const direct = firstParamString(params.id) ||
        firstParamString(params.recordId) ||
        firstParamString(params.record_id);
    if (direct) {
        return direct;
    }
    for (const value of Object.values(params)) {
        const candidate = firstParamString(value);
        if (candidate) {
            return candidate;
        }
    }
    const body = getBodyObject(req);
    const fromBody = getBodyString(body, "recordId", "record_id");
    return fromBody ? fromBody.trim() : "";
}
function toIsoString(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : String(value);
}
function toNumericId(value: string | number): number | string {
    if (typeof value === "number") {
        return value;
    }
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : value;
}
function isPgUniqueViolation(err: unknown): boolean {
    return (typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as {
            code?: unknown;
        }).code === "23505");
}
function parseNonNegativeInt(raw: unknown, defaultValue: number): number | null {
    if (raw === undefined || raw === null || raw === "") {
        return defaultValue;
    }
    if (typeof raw === "number") {
        return Number.isInteger(raw) && raw >= 0 ? raw : null;
    }
    if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
        const parsed = Number.parseInt(raw.trim(), 10);
        return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
    }
    return null;
}
function parsePositiveInt(raw: unknown, defaultValue: number): number | null {
    if (raw === undefined || raw === null || raw === "") {
        return defaultValue;
    }
    if (typeof raw === "number") {
        return Number.isInteger(raw) && raw > 0 ? raw : null;
    }
    if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
        const parsed = Number.parseInt(raw.trim(), 10);
        return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
    }
    return null;
}
async function insertAuditLogInTx(client: PoolClient, entry: {
    tenantId?: string | null;
    actorUserId?: string | null;
    actorRole?: string | null;
    eventType: string;
    targetType?: string | null;
    targetId?: string | null;
    status?: string;
    details?: Record<string, unknown>;
}): Promise<void> {
    await client.query(`INSERT INTO audit_logs (
       tenant_id,
       actor_user_id,
       actor_role,
       service_name,
       event_type,
       target_type,
       target_id,
       status,
       details
     ) VALUES ($1, $2, $3, 'api', $4, $5, $6, $7, $8)`, [
        entry.tenantId ?? null,
        entry.actorUserId ?? null,
        entry.actorRole ?? null,
        entry.eventType,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.status ?? "ok",
        JSON.stringify(entry.details ?? {}),
    ]);
}
export function serializeRecord(row: DomainRecordRow) {
    const createdAt = toIsoString(row.created_at);
    const updatedAt = toIsoString(row.updated_at);
    return {
        record_id: row.record_id,
        recordId: row.record_id,
        tenant_id: row.tenant_id,
        tenantId: row.tenant_id,
        owner_user_id: row.owner_user_id,
        ownerUserId: row.owner_user_id,
        title: row.title,
        summary: row.summary,
        state: row.state,
        quota_remaining: row.quota_remaining,
        quotaRemaining: row.quota_remaining,
        visibility: row.visibility,
        notes: row.notes,
        record_tag: row.record_tag,
        recordTag: row.record_tag,
        metadata: row.metadata ?? {},
        created_at: createdAt,
        createdAt,
        updated_at: updatedAt,
        updatedAt,
    };
}
export function serializeNote(row: RecordNoteRow) {
    const noteId = toNumericId(row.note_id);
    const createdAt = toIsoString(row.created_at);
    return {
        note_id: noteId,
        noteId,
        record_id: row.record_id,
        recordId: row.record_id,
        tenant_id: row.tenant_id,
        tenantId: row.tenant_id,
        author_user_id: row.author_user_id,
        authorUserId: row.author_user_id,
        body: row.body,
        content_format: row.content_format,
        contentFormat: row.content_format,
        is_internal: row.is_internal,
        isInternal: row.is_internal,
        created_at: createdAt,
        createdAt,
    };
}
export function serializeTransition(row: WorkflowTransitionRow) {
    const transitionId = toNumericId(row.transition_id);
    const createdAt = toIsoString(row.created_at);
    return {
        transition_id: transitionId,
        transitionId,
        record_id: row.record_id,
        recordId: row.record_id,
        tenant_id: row.tenant_id,
        tenantId: row.tenant_id,
        actor_user_id: row.actor_user_id,
        actorUserId: row.actor_user_id,
        workflow_name: row.workflow_name,
        workflowName: row.workflow_name,
        action: row.action,
        from_state: row.from_state,
        fromState: row.from_state,
        to_state: row.to_state,
        toState: row.to_state,
        decision_source: row.decision_source,
        decisionSource: row.decision_source,
        comment: row.comment,
        created_at: createdAt,
        createdAt,
    };
}
export function serializeLedgerEntry(row: QuotaLedgerRow) {
    const ledgerId = toNumericId(row.ledger_id);
    const createdAt = toIsoString(row.created_at);
    return {
        ledger_id: ledgerId,
        ledgerId,
        record_id: row.record_id,
        recordId: row.record_id,
        tenant_id: row.tenant_id,
        tenantId: row.tenant_id,
        actor_user_id: row.actor_user_id,
        actorUserId: row.actor_user_id,
        delta: row.delta,
        balance_after: row.balance_after,
        balanceAfter: row.balance_after,
        quota_unit: row.quota_unit,
        quotaUnit: row.quota_unit,
        reason: row.reason,
        request_key: row.request_key,
        requestKey: row.request_key,
        created_at: createdAt,
        createdAt,
    };
}
export function serializeArtifact(row: ArtifactRow) {
    const createdAt = toIsoString(row.created_at);
    return {
        artifact_id: row.artifact_id,
        artifactId: row.artifact_id,
        tenant_id: row.tenant_id,
        tenantId: row.tenant_id,
        record_id: row.record_id,
        recordId: row.record_id,
        owner_user_id: row.owner_user_id,
        ownerUserId: row.owner_user_id,
        file_name: row.file_name,
        fileName: row.file_name,
        storage_path: row.storage_path,
        storagePath: row.storage_path,
        content_type: row.content_type,
        contentType: row.content_type,
        size_bytes: row.size_bytes,
        sizeBytes: row.size_bytes,
        content_text: row.content_text,
        contentText: row.content_text,
        checksum_sha256: row.checksum_sha256,
        checksumSha256: row.checksum_sha256,
        created_at: createdAt,
        createdAt,
    };
}
export async function readRecordNotes(ctx: AppContext, auth: AuthContext, recordId: string) {
    const result = await ctx.pool.query<RecordNoteRow>(`
        SELECT n.* FROM record_notes n
        JOIN domain_records r ON r.record_id = n.record_id AND r.tenant_id = n.tenant_id
        WHERE r.record_id = $1 AND campusops_record_allowed(r, $2, $3,
            CASE WHEN n.is_internal THEN 'internal_note' ELSE 'read' END)
        ORDER BY n.created_at, n.note_id`, [recordId, auth.tenantId, auth.userId]);
    return result.rows;
}
export async function addRecordNoteInDb(ctx: AppContext, auth: AuthContext, input: AddRecordNoteInput): Promise<AddRecordNoteResult> {
    const bodyText = input.body.trim();
    if (!bodyText) {
        return { ok: false, status: 400, error: "Note body is required" };
    }
    const contentFormat = input.contentFormat?.trim() || "text/plain";
    const isInternal = Boolean(input.isInternal);
    const noteRes = await ctx.pool.query<RecordNoteRow>(`
        INSERT INTO record_notes (record_id, tenant_id, author_user_id, body, content_format, is_internal)
        SELECT r.record_id, r.tenant_id, $3, $4, $5, $6
        FROM domain_records r
        WHERE r.record_id = $1 AND campusops_record_allowed(r, $2, $3,
            CASE WHEN $6::boolean THEN 'internal_note' ELSE 'note' END)
        RETURNING *`, [input.recordId, auth.tenantId, auth.userId, bodyText, contentFormat, isInternal]);
    const note = noteRes.rows[0];
    if (!note) {
        return { ok: false, status: 404, error: "Record not found" };
    }
    await writeAuditLog(ctx.pool, {
        tenantId: note.tenant_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        eventType: "record.note.create",
        targetType: "record_note",
        targetId: String(note.note_id),
        status: "ok",
        details: {
            recordId: note.record_id,
            contentFormat,
            isInternal,
            ...(input.source ? { source: input.source } : {}),
        },
    });
    return { ok: true, note };
}
// Submit: draft -> interim. Revise: interim -> draft. Approve: interim -> terminal.
// Approval needs a separate permission. The terminal state has no outgoing step.
export function workflowTargets(pack: AppContext["pack"], state: string, canApprove: boolean): string[] {
    if (state === "draft") {
        return [pack.interimState];
    }
    if (state === pack.interimState) {
        return canApprove ? [pack.terminalState, "draft"] : ["draft"];
    }
    return [];
}
export async function transitionRecordInDb(ctx: AppContext, auth: AuthContext, input: TransitionRecordInput): Promise<TransitionRecordResult> {
    const client = await ctx.pool.connect();
    try {
        await client.query("BEGIN");
        const recordRes = await client.query<DomainRecordRow & { can_transition: boolean; can_approve: boolean }>(`
            SELECT r.*, campusops_record_allowed(r, $2, $3, 'transition') AS can_transition,
                campusops_record_allowed(r, $2, $3, 'approve') AS can_approve
            FROM domain_records r
            WHERE r.record_id = $1 AND campusops_record_allowed(r, $2, $3, 'read')
            FOR UPDATE`, [input.recordId, auth.tenantId, auth.userId]);
        const current = recordRes.rows[0];
        if (!current) {
            await client.query("ROLLBACK");
            return { ok: false, status: 404, error: "Record not found" };
        }
        const fromState = current.state;
        const explicitToState = input.toState?.trim();
        const action = input.action?.trim() || ctx.pack.workflowAction || "transition";
        const comment = input.comment?.trim() || "";
        const decisionSource = input.decisionSource?.trim() || "user";
        const logDeniedTransition = async (reason: string, attemptedToState: string | null): Promise<void> => {
            await writeAuditLog(ctx.pool, {
                tenantId: current.tenant_id,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "record.transition",
                targetType: "domain_record",
                targetId: current.record_id,
                status: "denied",
                details: {
                    workflowName: ctx.pack.workflowName,
                    action,
                    fromState,
                    toState: attemptedToState,
                    decisionSource,
                    reason,
                    ...(input.source ? { source: input.source } : {}),
                },
            }).catch(() => undefined);
        };
        // The server owns the workflow. The requested state must be an allowed step for this user.
        const nextState = explicitToState ||
            (fromState === "draft" ? ctx.pack.interimState : ctx.pack.terminalState);
        const isApproval = fromState === ctx.pack.interimState && nextState === ctx.pack.terminalState;
        if (!current.can_transition || (isApproval && !current.can_approve)) {
            await client.query("ROLLBACK");
            await logDeniedTransition("role_not_allowed", nextState);
            return { ok: false, status: 403, error: "Your role cannot perform this workflow step" };
        }
        if (!workflowTargets(ctx.pack, fromState, current.can_approve).includes(nextState)) {
            await client.query("ROLLBACK");
            await logDeniedTransition("invalid_transition", nextState);
            return {
                ok: false,
                status: 409,
                error: `Transition from '${fromState}' to '${nextState}' is not allowed`,
            };
        }
        const updatedRes = await client.query<DomainRecordRow>(`UPDATE domain_records
           SET state = $1,
               updated_at = NOW()
           WHERE record_id = $2
           RETURNING *`, [nextState, current.record_id]);
        const updatedRecord = updatedRes.rows[0];
        if (!updatedRecord) {
            await client.query("ROLLBACK");
            return {
                ok: false,
                status: 409,
                error: "Record state changed concurrently",
            };
        }
        const transitionRes = await client.query<WorkflowTransitionRow>(`INSERT INTO workflow_transitions (
         record_id,
         tenant_id,
         actor_user_id,
         workflow_name,
         action,
         from_state,
         to_state,
         decision_source,
         comment
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`, [
            current.record_id,
            current.tenant_id,
            auth.userId,
            ctx.pack.workflowName,
            action,
            fromState,
            nextState,
            decisionSource,
            comment,
        ]);
        const transition = transitionRes.rows[0];
        await insertAuditLogInTx(client, {
            tenantId: current.tenant_id,
            actorUserId: auth.userId,
            actorRole: auth.role,
            eventType: "record.transition",
            targetType: "domain_record",
            targetId: current.record_id,
            status: "ok",
            details: {
                workflowName: ctx.pack.workflowName,
                action,
                fromState,
                toState: nextState,
                decisionSource,
                transitionId: toNumericId(transition.transition_id),
                ...(input.source ? { source: input.source } : {}),
            },
        });
        await client.query("COMMIT");
        return { ok: true, record: updatedRecord, transition };
    }
    catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
    }
    finally {
        client.release();
    }
}
export function createRecordsRouter(ctx: AppContext): Router {
    const router = Router();
    const { pack } = ctx;
    const objectListPath = normalizeRoutePath(pack.routes.objectList);
    const objectDetailPath = normalizeRoutePath(pack.routes.objectDetail);
    const objectNotesPath = `${objectDetailPath}/notes`;
    const transitionPath = normalizeRoutePath(pack.routes.transition);
    const reservePath = normalizeRoutePath(pack.routes.reserve);
    router.get(objectListPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const requestedTenantId = getQueryString(req, "tenantId", "tenant_id");
            const filterInput = getQueryString(req, "filter");
            const stateFilter = getQueryString(req, "state");
            const searchFilter = getQueryString(req, "q", "search");
            const conditions = ["campusops_record_allowed(domain_records, $1, $2, 'read')"];
            const params: unknown[] = [auth.tenantId, auth.userId];
            if (requestedTenantId) {
                params.push(requestedTenantId);
                conditions.push(`tenant_id = $${params.length}`);
            }
            if (filterInput) {
                params.push(`%${filterInput}%`, filterInput);
                const idx = params.length;
                conditions.push(`(title ILIKE $${idx-1} OR summary ILIKE $${idx-1} OR state = $${idx})`);
            }
            if (stateFilter) {
                params.push(stateFilter);
                conditions.push(`state = $${params.length}`);
            }
            if (searchFilter) {
                params.push(`%${searchFilter}%`);
                const idx = params.length;
                conditions.push(`(title ILIKE $${idx} OR summary ILIKE $${idx} OR record_id ILIKE $${idx} OR notes ILIKE $${idx})`);
            }
            const sql = `SELECT *
                   FROM domain_records
                   WHERE ${conditions.join(" AND ")}
                   ORDER BY updated_at DESC, created_at DESC, record_id ASC`;
            const result = await ctx.pool.query<DomainRecordRow>(sql, params);
            const records = result.rows.map(serializeRecord);
            res.json({
                records,
                count: records.length,
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to list records",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(objectListPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const body = getBodyObject(req);
            const title = getBodyString(body, "title")?.trim() ?? "";
            if (!title) {
                res.status(400).json({ error: "title is required" });
                return;
            }
            const summary = getBodyString(body, "summary")?.trim() ?? "";
            const state = getBodyString(body, "state")?.trim() || "draft";
            if (state !== "draft") {
                res.status(400).json({ error: "New records must start in state 'draft'" });
                return;
            }
            const notes = getBodyString(body, "notes") ?? "";
            const visibility = getBodyString(body, "visibility")?.trim() || "tenant";
            if (!ALLOWED_VISIBILITIES.has(visibility)) {
                res.status(400).json({ error: "visibility must be 'tenant' or 'private'" });
                return;
            }
            const quotaRemaining = parseNonNegativeInt(body.quotaRemaining ?? body.quota_remaining, 0);
            if (quotaRemaining === null) {
                res.status(400).json({
                    error: "quotaRemaining must be a non-negative integer",
                });
                return;
            }
            const recordTag = getBodyString(body, "recordTag", "record_tag")?.trim() ||
                `${pack.domainSlug}:${pack.objectSingular}`;
            let metadata: Record<string, unknown> = {};
            if (body.metadata !== undefined) {
                if (body.metadata === null ||
                    typeof body.metadata !== "object" ||
                    Array.isArray(body.metadata)) {
                    res.status(400).json({ error: "metadata must be a JSON object" });
                    return;
                }
                metadata = body.metadata as Record<string, unknown>;
            }
            const suppliedRecordId = getBodyString(body, "recordId", "record_id")?.trim();
            const generateRecordId = (suffix = "") => `${pack.packId}-${pack.objectSingular.toUpperCase()}-${Date.now().toString().slice(-4)}${suffix}`;
            const insertRecord = async (recordId: string) => {
                const insertRes = await ctx.pool.query<DomainRecordRow>(`INSERT INTO domain_records (
             record_id,
             tenant_id,
             owner_user_id,
             title,
             summary,
             state,
             quota_remaining,
             visibility,
             notes,
             record_tag,
             metadata
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`, [
                    recordId,
                    auth.tenantId,
                    auth.userId,
                    title,
                    summary,
                    state,
                    quotaRemaining,
                    visibility,
                    notes,
                    recordTag,
                    JSON.stringify(metadata),
                ]);
                return insertRes.rows[0];
            };
            let created: DomainRecordRow;
            try {
                created = await insertRecord(suppliedRecordId || generateRecordId());
            }
            catch (err) {
                if (isPgUniqueViolation(err)) {
                    if (suppliedRecordId) {
                        res.status(409).json({ error: "Record ID already exists" });
                        return;
                    }
                    const retrySuffix = `-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
                    created = await insertRecord(generateRecordId(retrySuffix));
                }
                else {
                    throw err;
                }
            }
            await writeAuditLog(ctx.pool, {
                tenantId: auth.tenantId,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "record.create",
                targetType: "domain_record",
                targetId: created.record_id,
                status: "ok",
                details: {
                    title: created.title,
                    state: created.state,
                    visibility: created.visibility,
                    quotaRemaining: created.quota_remaining,
                },
            });
            res.status(201).json({
                record: serializeRecord(created),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to create record",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(objectNotesPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const recordId = getRouteRecordId(req);
            if (!recordId) {
                res.status(400).json({ error: "Record ID is required" });
                return;
            }
            const body = getBodyObject(req);
            const noteBody = getBodyString(body, "body") ?? "";
            const contentFormat = getBodyString(body, "contentFormat", "content_format");
            const rawIsInternal = body.isInternal !== undefined ? body.isInternal : body.is_internal;
            if (rawIsInternal !== undefined && typeof rawIsInternal !== "boolean") {
                res.status(400).json({ error: "isInternal must be a boolean" });
                return;
            }
            const result = await addRecordNoteInDb(ctx, auth, {
                recordId,
                body: noteBody,
                contentFormat,
                isInternal: rawIsInternal,
            });
            if (!result.ok) {
                res.status(result.status).json({ error: result.error });
                return;
            }
            res.status(201).json({
                note: serializeNote(result.note),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to create record note",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(transitionPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const recordId = getRouteRecordId(req);
            if (!recordId) {
                res.status(400).json({ error: "Record ID is required" });
                return;
            }
            const body = getBodyObject(req);
            const toState = getBodyString(body, "toState", "to_state");
            const action = getBodyString(body, "action");
            const comment = getBodyString(body, "comment");
            const decisionSource = getBodyString(body, "decisionSource", "decision_source");
            const result = await transitionRecordInDb(ctx, auth, {
                recordId,
                toState,
                action,
                comment,
                decisionSource,
            });
            if (!result.ok) {
                res.status(result.status).json({ error: result.error });
                return;
            }
            res.json({
                record: serializeRecord(result.record),
                transition: serializeTransition(result.transition),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to transition record",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.post(reservePath, requireAuth, async (req: Request, res: Response) => {
        const auth = req.auth!;
        const recordId = getRouteRecordId(req);
        if (!recordId) {
            res.status(400).json({ error: "Record ID is required" });
            return;
        }
        const body = getBodyObject(req);
        const amount = parsePositiveInt(body.amount, 1);
        if (amount === null) {
            res.status(400).json({ error: "amount must be a positive integer" });
            return;
        }
        const reason = getBodyString(body, "reason")?.trim() ||
            pack.workflowAction ||
            "quota_reservation";
        const requestKey = getBodyString(body, "requestKey", "request_key")?.trim() || null;
        try {
            // F0x: requestKey was accepted and stored on the ledger row (clearly meant as a
            // client-supplied idempotency key — the field exists in the schema, the GraphQL
            // type, and the serialized response) but was never checked before reserving, so a
            // retried or replayed request with the same requestKey deducted quota again each
            // time. Replaying one already produces its original result, with no new deduction.
            if (requestKey) {
                const priorRes = await ctx.pool.query<{ record: DomainRecordRow; entry: QuotaLedgerRow }>(`
                    SELECT row_to_json(r) AS record, row_to_json(l) AS entry
                    FROM quota_ledgers l
                    JOIN domain_records r ON r.record_id = l.record_id AND r.tenant_id = l.tenant_id
                    WHERE l.record_id = $1 AND l.tenant_id = $2 AND l.actor_user_id = $3
                      AND l.request_key = $4
                    ORDER BY l.ledger_id ASC LIMIT 1`,
                    [recordId, auth.tenantId, auth.userId, requestKey]);
                if (priorRes.rows.length) {
                    const { record: priorRecord, entry: priorEntry } = priorRes.rows[0];
                    await writeAuditLog(ctx.pool, {
                        tenantId: auth.tenantId, actorUserId: auth.userId, actorRole: auth.role,
                        eventType: "record.quota.reserve", targetType: "domain_record",
                        targetId: recordId, status: "ok",
                        details: {
                            replayed: true, requested: amount, reason, requestKey,
                            ledgerId: toNumericId(priorEntry.ledger_id),
                        },
                    }).catch(() => undefined);
                    res.json({
                        record: serializeRecord(priorRecord),
                        ledgerEntry: serializeLedgerEntry(priorEntry),
                        replayed: true,
                    });
                    return;
                }
            }
            // Bind permission, quota change and ledger insertion to one statement.
            const result = await ctx.pool.query<{ record: DomainRecordRow; entry: QuotaLedgerRow }>(`
                WITH reserved AS (
                    UPDATE domain_records r
                    SET quota_remaining = quota_remaining - $1, updated_at = NOW()
                    WHERE r.record_id = $2 AND campusops_record_allowed(r, $3, $4, 'reserve')
                      AND quota_remaining >= $1
                    RETURNING *
                ), charged AS (
                    INSERT INTO quota_ledgers (record_id, tenant_id, actor_user_id, delta,
                        balance_after, quota_unit, reason, request_key)
                    SELECT record_id, tenant_id, $4, -$1, quota_remaining, $5, $6, $7 FROM reserved
                    RETURNING *
                )
                SELECT row_to_json(reserved) AS record, row_to_json(charged) AS entry
                FROM reserved CROSS JOIN charged`,
                [amount, recordId, auth.tenantId, auth.userId, pack.quotaUnit, reason, requestKey]);
            if (!result.rows.length) {
                const { rows } = await ctx.pool.query<{ quota_remaining: number }>(`
                    SELECT quota_remaining FROM domain_records r
                    WHERE record_id = $1 AND campusops_record_allowed(r, $2, $3, 'reserve')`,
                    [recordId, auth.tenantId, auth.userId]);
                if (!rows.length) {
                    res.status(404).json({ error: "Record not found" });
                    return;
                }
                const available = rows[0].quota_remaining;
                await writeAuditLog(ctx.pool, {
                    tenantId: auth.tenantId, actorUserId: auth.userId, actorRole: auth.role,
                    eventType: "record.quota.reserve", targetType: "domain_record",
                    targetId: recordId, status: "denied",
                    details: { requested: amount, available, quotaUnit: pack.quotaUnit, reason, requestKey },
                }).catch(() => undefined);
                res.status(409).json({ error: "Insufficient quota remaining", available, requested: amount });
                return;
            }
            const { record: updatedRecord, entry: ledgerRow } = result.rows[0];
            await writeAuditLog(ctx.pool, {
                tenantId: updatedRecord.tenant_id,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "record.quota.reserve",
                targetType: "domain_record",
                targetId: recordId,
                status: "ok",
                details: {
                    delta: -amount,
                    balanceAfter: updatedRecord.quota_remaining,
                    quotaUnit: pack.quotaUnit,
                    reason,
                    requestKey,
                    ledgerId: toNumericId(ledgerRow.ledger_id),
                },
            }).catch(() => undefined);
            res.json({
                record: serializeRecord(updatedRecord),
                ledgerEntry: serializeLedgerEntry(ledgerRow),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to reserve quota",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
        return;
    });
    router.get(objectDetailPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const recordId = getRouteRecordId(req);
            if (!recordId) {
                res.status(400).json({ error: "Record ID is required" });
                return;
            }
            const recordRes = await ctx.pool.query<DomainRecordRow & { can_transition: boolean; can_approve: boolean; can_internal: boolean }>(`
                SELECT r.*, campusops_record_allowed(r, $2, $3, 'transition') AS can_transition,
                    campusops_record_allowed(r, $2, $3, 'approve') AS can_approve,
                    campusops_record_allowed(r, $2, $3, 'internal_note') AS can_internal
                FROM domain_records r
                WHERE r.record_id = $1 AND campusops_record_allowed(r, $2, $3, 'read')`,
                [recordId, auth.tenantId, auth.userId]);
            const recordRow = recordRes.rows[0];
            if (!recordRow) {
                res.status(404).json({ error: "Record not found" });
                return;
            }
            const [notes, transitionsRes, ledgerRes, artifactsRes] = await Promise.all([
                readRecordNotes(ctx, auth, recordRow.record_id),
                ctx.pool.query<WorkflowTransitionRow>(`SELECT * FROM workflow_transitions
           WHERE record_id = $1 AND tenant_id = $2
           ORDER BY created_at ASC, transition_id ASC`, [recordRow.record_id, recordRow.tenant_id]),
                ctx.pool.query<QuotaLedgerRow>(`SELECT * FROM quota_ledgers
           WHERE record_id = $1 AND tenant_id = $2
           ORDER BY created_at ASC, ledger_id ASC`, [recordRow.record_id, recordRow.tenant_id]),
                ctx.pool.query<ArtifactRow>(`SELECT * FROM artifacts
           WHERE record_id = $1 AND tenant_id = $2
           ORDER BY created_at DESC, artifact_id ASC`, [recordRow.record_id, recordRow.tenant_id]),
            ]);
            res.json({
                record: { ...serializeRecord(recordRow), canTransition: recordRow.can_transition,
                    nextStates: recordRow.can_transition
                        ? workflowTargets(pack, recordRow.state, recordRow.can_approve) : [],
                    canUseInternalNotes: recordRow.can_internal },
                notes: notes.map(serializeNote),
                transitions: transitionsRes.rows.map(serializeTransition),
                ledger: ledgerRes.rows.map(serializeLedgerEntry),
                artifacts: artifactsRes.rows.map(serializeArtifact),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to load record details",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    router.patch(objectDetailPath, requireAuth, async (req: Request, res: Response) => {
        try {
            const auth = req.auth!;
            const recordId = getRouteRecordId(req);
            if (!recordId) {
                res.status(400).json({ error: "Record ID is required" });
                return;
            }
            const body = getBodyObject(req);
            const setClauses: string[] = [];
            const params: unknown[] = [];
            const updatedFields: string[] = [];
            if (Object.prototype.hasOwnProperty.call(body, "title") && body.title !== undefined) {
                if (typeof body.title !== "string" || body.title.trim().length === 0) {
                    res.status(400).json({ error: "title must be a non-empty string" });
                    return;
                }
                params.push(body.title.trim());
                setClauses.push(`title = $${params.length}`);
                updatedFields.push("title");
            }
            if (Object.prototype.hasOwnProperty.call(body, "summary") && body.summary !== undefined) {
                if (typeof body.summary !== "string") {
                    res.status(400).json({ error: "summary must be a string" });
                    return;
                }
                params.push(body.summary.trim());
                setClauses.push(`summary = $${params.length}`);
                updatedFields.push("summary");
            }
            if (Object.prototype.hasOwnProperty.call(body, "notes") && body.notes !== undefined) {
                if (typeof body.notes !== "string") {
                    res.status(400).json({ error: "notes must be a string" });
                    return;
                }
                params.push(body.notes);
                setClauses.push(`notes = $${params.length}`);
                updatedFields.push("notes");
            }
            if (Object.prototype.hasOwnProperty.call(body, "visibility") &&
                body.visibility !== undefined) {
                if (typeof body.visibility !== "string" || !ALLOWED_VISIBILITIES.has(body.visibility.trim())) {
                    res.status(400).json({ error: "visibility must be 'tenant' or 'private'" });
                    return;
                }
                params.push(body.visibility.trim());
                setClauses.push(`visibility = $${params.length}`);
                updatedFields.push("visibility");
            }
            if (setClauses.length === 0) {
                res.status(400).json({
                    error: "At least one of title, summary, notes, or visibility must be provided",
                });
                return;
            }
            setClauses.push("updated_at = NOW()");
            params.push(recordId);
            const idParamIdx = params.length;
            const permission = updatedFields.includes("visibility") ? "visibility" : "edit";
            params.push(auth.tenantId, auth.userId, permission);
            const whereClause = `record_id = $${idParamIdx} AND
                campusops_record_allowed(domain_records, $${idParamIdx+1}, $${idParamIdx+2}, $${idParamIdx+3})`;
            const updateRes = await ctx.pool.query<DomainRecordRow>(`UPDATE domain_records
         SET ${setClauses.join(", ")}
         WHERE ${whereClause}
         RETURNING *`, params);
            const updated = updateRes.rows[0];
            if (!updated) {
                res.status(404).json({ error: "Record not found" });
                return;
            }
            await writeAuditLog(ctx.pool, {
                tenantId: updated.tenant_id,
                actorUserId: auth.userId,
                actorRole: auth.role,
                eventType: "record.update",
                targetType: "domain_record",
                targetId: updated.record_id,
                status: "ok",
                details: { updatedFields },
            });
            res.json({
                record: serializeRecord(updated),
            });
        }
        catch (err) {
            res.status(500).json({
                error: "Failed to update record",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    return router;
}
