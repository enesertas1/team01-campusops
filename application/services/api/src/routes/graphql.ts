import { randomUUID } from "crypto";
import { Router, type Request, type Response } from "express";
import { buildSchema, execute, NoSchemaIntrospectionCustomRule, parse, specifiedRules, validate, GraphQLError, } from "graphql";
import type { AppContext, AuthContext } from "../types";
import { addRecordNoteInDb, readRecordNotes, transitionRecordInDb, type ArtifactRow, type DomainRecordRow, type QuotaLedgerRow, type RecordNoteRow, type WorkflowTransitionRow, } from "./records";
interface TenantRow {
    tenant_id: string;
    pack_id: string;
    display_name: string;
    code: string;
    isolation_tier: string;
    created_at: Date | string;
}
interface AsyncJobRow {
    job_id: string;
    tenant_id: string;
    created_by_user_id: string | null;
    job_type: string;
    status: string;
    payload: unknown;
    result: unknown;
    error_message: string | null;
    created_at: Date | string;
    updated_at: Date | string;
    completed_at: Date | string | null;
}
interface RecordScopeRow {
    record_id: string;
    tenant_id: string;
    owner_user_id: string;
    visibility: string;
}
interface AuditLogColumnInfo {
    column_name: string;
    data_type: string;
    udt_name: string;
    is_nullable: string;
    column_default: string | null;
    is_identity: string;
}
interface GraphqlRequestContext {
    auth?: AuthContext;
    req?: Request;
}
interface GraphqlQueryAnalysis {
    hasIntrospection: boolean;
    introspectionFields: string[];
    maxDepth: number;
    aliasCount: number;
    cyclicFragment: boolean;
}
interface GraphqlQueryRejection {
    code: "INTROSPECTION_DISABLED" | "MAX_DEPTH_EXCEEDED" | "MAX_ALIASES_EXCEEDED";
    message: string;
    analysis: GraphqlQueryAnalysis;
}
interface GraphqlAuditEvent {
    eventType: string;
    auth?: AuthContext;
    req?: Request;
    targetType?: string;
    targetId?: string | null;
    recordId?: string | null;
    statusCode?: number;
    reason?: string;
    details: Record<string, unknown>;
}
const SAFE_SQL_IDENT_RE = /^[a-z_][a-z0-9_]*$/i;
const GRAPHQL_SDL = `
type PackInfo {
  packId: String!
  domainTitle: String!
  domainSlug: String!
  routePrefix: String!
  objectSingular: String!
  objectPlural: String!
  operatorRole: String!
  workflowName: String!
  workflowAction: String!
  quotaUnit: String!
  interimState: String!
  terminalState: String!
  graphqlEndpoint: String!
}

type Tenant {
  tenantId: ID!
  packId: String!
  displayName: String!
  name: String!
  code: String!
  isolationTier: String!
  createdAt: String!
}

type RecordNote {
  noteId: ID!
  recordId: String!
  tenantId: String!
  authorUserId: String!
  body: String!
  contentFormat: String!
  isInternal: Boolean!
  createdAt: String!
}

type WorkflowTransition {
  transitionId: ID!
  recordId: String!
  tenantId: String!
  actorUserId: String!
  workflowName: String!
  action: String!
  fromState: String!
  toState: String!
  decisionSource: String!
  comment: String!
  createdAt: String!
}

type QuotaLedgerEntry {
  ledgerId: ID!
  recordId: String!
  tenantId: String!
  actorUserId: String!
  delta: Int!
  balanceAfter: Int!
  quotaUnit: String!
  reason: String!
  requestKey: String
  createdAt: String!
}

type Artifact {
  artifactId: ID!
  tenantId: String!
  recordId: String
  ownerUserId: String
  fileName: String!
  storagePath: String!
  contentType: String!
  sizeBytes: Int!
  checksumSha256: String!
  createdAt: String!
}

type DomainRecord {
  id: ID!
  recordId: ID!
  record_id: ID!
  tenantId: String!
  tenant_id: String!
  ownerUserId: String!
  owner_user_id: String!
  title: String!
  summary: String!
  state: String!
  quotaRemaining: Int!
  quota_remaining: Int!
  visibility: String!
  notes: String!
  recordTag: String!
  record_tag: String!
  metadataJson: String!
  createdAt: String!
  created_at: String!
  updatedAt: String!
  updated_at: String!
  recordNotes: [RecordNote!]!
  transitions: [WorkflowTransition!]!
  ledger: [QuotaLedgerEntry!]!
  artifacts: [Artifact!]!
}

type AsyncJob {
  jobId: ID!
  tenantId: String!
  createdByUserId: String
  jobType: String!
  status: String!
  payloadJson: String!
  resultJson: String
  errorMessage: String
  createdAt: String!
  updatedAt: String!
  completedAt: String
}

type Query {
  packInfo: PackInfo!
  tenants: [Tenant!]!
  records(tenantId: String, state: String, search: String): [DomainRecord!]!
  record(id: String!): DomainRecord
  jobs(status: String): [AsyncJob!]!
}

type Mutation {
  addRecordNote(recordId: String!, body: String!): RecordNote!
  transitionRecord(recordId: String!, toState: String, comment: String): DomainRecord!
}
`.trim();
function normalizeRoutePath(routePath: string): string {
    const withLeadingSlash = routePath.startsWith("/") ? routePath : `/${routePath}`;
    const trimmed = withLeadingSlash.replace(/\/+$/, "");
    return trimmed || "/";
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
function requireGraphqlAuth(gqlCtx: GraphqlRequestContext): AuthContext {
    if (!gqlCtx.auth) {
        throw new Error("Authentication required");
    }
    return gqlCtx.auth;
}
function isAdminRole(auth: AuthContext): boolean {
    return auth.role === "admin";
}
function toGraphqlTenant(row: TenantRow) {
    return {
        tenantId: row.tenant_id,
        packId: row.pack_id,
        displayName: row.display_name,
        name: row.display_name,
        code: row.code,
        isolationTier: row.isolation_tier,
        createdAt: toIsoString(row.created_at),
    };
}
function toGraphqlNote(row: RecordNoteRow) {
    return {
        noteId: String(row.note_id),
        recordId: row.record_id,
        tenantId: row.tenant_id,
        authorUserId: row.author_user_id,
        body: row.body,
        contentFormat: row.content_format,
        isInternal: row.is_internal,
        createdAt: toIsoString(row.created_at),
    };
}
function toGraphqlTransition(row: WorkflowTransitionRow) {
    return {
        transitionId: String(row.transition_id),
        recordId: row.record_id,
        tenantId: row.tenant_id,
        actorUserId: row.actor_user_id,
        workflowName: row.workflow_name,
        action: row.action,
        fromState: row.from_state,
        toState: row.to_state,
        decisionSource: row.decision_source,
        comment: row.comment,
        createdAt: toIsoString(row.created_at),
    };
}
function toGraphqlLedgerEntry(row: QuotaLedgerRow) {
    return {
        ledgerId: String(row.ledger_id),
        recordId: row.record_id,
        tenantId: row.tenant_id,
        actorUserId: row.actor_user_id,
        delta: row.delta,
        balanceAfter: row.balance_after,
        quotaUnit: row.quota_unit,
        reason: row.reason,
        requestKey: row.request_key,
        createdAt: toIsoString(row.created_at),
    };
}
function toGraphqlArtifact(row: ArtifactRow) {
    return {
        artifactId: row.artifact_id,
        tenantId: row.tenant_id,
        recordId: row.record_id,
        ownerUserId: row.owner_user_id,
        fileName: row.file_name,
        storagePath: row.storage_path,
        contentType: row.content_type,
        sizeBytes: row.size_bytes,
        checksumSha256: row.checksum_sha256,
        createdAt: toIsoString(row.created_at),
    };
}
function toGraphqlJob(row: AsyncJobRow) {
    return {
        jobId: row.job_id,
        tenantId: row.tenant_id,
        createdByUserId: row.created_by_user_id,
        jobType: row.job_type,
        status: row.status,
        payloadJson: JSON.stringify(row.payload ?? {}),
        resultJson: row.result === null || row.result === undefined
            ? null
            : JSON.stringify(row.result),
        errorMessage: row.error_message,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
        completedAt: toNullableIsoString(row.completed_at),
    };
}
export function createGraphqlRouter(ctx: AppContext): Router {
    const router = Router();
    const { pack } = ctx;
    const graphqlPath = normalizeRoutePath(pack.routes.graphql);
    const schema = buildSchema(GRAPHQL_SDL);
    let cachedAuditColumns: AuditLogColumnInfo[] | null = null;
    async function writeGraphqlAuditLog(event: GraphqlAuditEvent): Promise<void> {
        try {
            if (!cachedAuditColumns) {
                const colRes = await ctx.pool.query<AuditLogColumnInfo>(`SELECT column_name, data_type, udt_name, is_nullable, column_default, is_identity
           FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = 'audit_logs'
           ORDER BY ordinal_position ASC`);
                if (colRes.rows.length > 0) {
                    cachedAuditColumns = colRes.rows;
                }
            }
            if (!cachedAuditColumns || cachedAuditColumns.length === 0) {
                return;
            }
            const fallbackTenantId = pack.tenants[0]?.tenantId ?? "unknown";
            const fallbackUserId = pack.users[0]?.userId ?? "anonymous";
            const detailsPayload = JSON.stringify({
                ...event.details,
                mode: ctx.config.mode,
            });
            const columns: string[] = [];
            const placeholders: string[] = [];
            const values: unknown[] = [];
            for (const col of cachedAuditColumns) {
                const colName = col.column_name;
                if (!SAFE_SQL_IDENT_RE.test(colName)) {
                    continue;
                }
                const isJsonb = col.udt_name === "jsonb" || col.data_type === "jsonb";
                const isJson = isJsonb || col.udt_name === "json" || col.data_type === "json";
                const requiredNoDefault = col.is_nullable === "NO" &&
                    col.column_default === null &&
                    col.is_identity !== "YES";
                let matched = true;
                let value: unknown;
                switch (colName) {
                    case "event_type":
                    case "action":
                        value = event.eventType;
                        break;
                    case "pack_id":
                        value = pack.packId;
                        break;
                    case "tenant_id":
                        value = event.auth?.tenantId ?? (requiredNoDefault ? fallbackTenantId : null);
                        break;
                    case "actor_user_id":
                    case "user_id":
                        value = event.auth?.userId ?? (requiredNoDefault ? fallbackUserId : null);
                        break;
                    case "actor_role":
                        value = event.auth?.role ?? (requiredNoDefault ? "anonymous" : null);
                        break;
                    case "actor_email":
                        value = event.auth?.email ?? (requiredNoDefault ? "anonymous" : null);
                        break;
                    case "target_type":
                    case "resource_type":
                    case "entity_type":
                        value = event.targetType ?? "graphql";
                        break;
                    case "target_id":
                    case "resource_id":
                    case "entity_id":
                        value = event.targetId ?? graphqlPath;
                        break;
                    case "record_id":
                        if (event.recordId) {
                            value = event.recordId;
                        }
                        else if (requiredNoDefault) {
                            value = "";
                        }
                        else {
                            matched = false;
                        }
                        break;
                    case "route":
                    case "path":
                    case "request_path":
                        value = event.req?.originalUrl ?? graphqlPath;
                        break;
                    case "method":
                    case "http_method":
                        value = event.req?.method ?? "POST";
                        break;
                    case "status_code":
                    case "http_status":
                        value = event.statusCode ?? 403;
                        break;
                    case "ip_address":
                    case "client_ip":
                        value =
                            event.req?.ip ??
                                (requiredNoDefault
                                    ? col.data_type === "inet" || col.udt_name === "inet"
                                        ? "0.0.0.0"
                                        : "unknown"
                                    : null);
                        break;
                    case "user_agent": {
                        const ua = event.req?.headers?.["user-agent"];
                        value = typeof ua === "string" ? ua : requiredNoDefault ? "unknown" : null;
                        break;
                    }
                    case "request_id": {
                        const reqId = event.req?.headers?.["x-request-id"];
                        value = typeof reqId === "string" ? reqId : requiredNoDefault ? randomUUID() : null;
                        break;
                    }
                    case "severity":
                    case "level":
                        value = "warn";
                        break;
                    case "source":
                    case "service":
                        value = "graphql";
                        break;
                    case "mode":
                    case "runtime_mode":
                        value = ctx.config.mode;
                        break;
                    case "outcome":
                    case "decision":
                    case "result":
                        value = "denied";
                        break;
                    case "reason":
                    case "message":
                    case "summary":
                        value = event.reason ?? event.eventType;
                        break;
                    case "details":
                    case "metadata":
                    case "payload":
                    case "context":
                    case "data":
                        value = detailsPayload;
                        break;
                    default:
                        if (requiredNoDefault) {
                            if (colName === "id" || colName.endsWith("_id")) {
                                value = randomUUID();
                            }
                            else if (isJson) {
                                value = "{}";
                            }
                            else if (col.data_type.includes("int") ||
                                col.data_type === "numeric") {
                                value = 0;
                            }
                            else if (col.data_type === "boolean") {
                                value = false;
                            }
                            else if (col.data_type.includes("timestamp")) {
                                value = new Date().toISOString();
                            }
                            else {
                                value = "";
                            }
                        }
                        else {
                            matched = false;
                        }
                        break;
                }
                if (!matched) {
                    continue;
                }
                values.push(value);
                const paramRef = `$${values.length}`;
                columns.push(`"${colName}"`);
                placeholders.push(isJsonb ? `${paramRef}::jsonb` : isJson ? `${paramRef}::json` : paramRef);
            }
            if (columns.length === 0) {
                return;
            }
            await ctx.pool.query(`INSERT INTO audit_logs (${columns.join(", ")})
         VALUES (${placeholders.join(", ")})`, values);
        }
        catch (err) {
            console.error("[graphql] audit log write failed:", err);
        }
    }
    async function assertRecordAuthorized(auth: AuthContext, record: RecordScopeRow, resolverName: string, req?: Request): Promise<void> {
        return;
    }
    function toGraphqlRecord(row: DomainRecordRow) {
        const createdAt = toIsoString(row.created_at);
        const updatedAt = toIsoString(row.updated_at);
        return {
            id: row.record_id,
            recordId: row.record_id,
            record_id: row.record_id,
            tenantId: row.tenant_id,
            tenant_id: row.tenant_id,
            ownerUserId: row.owner_user_id,
            owner_user_id: row.owner_user_id,
            title: row.title,
            summary: row.summary,
            state: row.state,
            quotaRemaining: row.quota_remaining,
            quota_remaining: row.quota_remaining,
            visibility: row.visibility,
            notes: row.notes,
            recordTag: row.record_tag,
            record_tag: row.record_tag,
            metadataJson: JSON.stringify(row.metadata ?? {}),
            createdAt,
            created_at: createdAt,
            updatedAt,
            updated_at: updatedAt,
            recordNotes: async (_args: Record<string, unknown>, gqlCtx: GraphqlRequestContext) => {
                const auth = requireGraphqlAuth(gqlCtx);
                const notes = await readRecordNotes(ctx, auth, row.record_id);
                return notes.map(toGraphqlNote);
            },
            transitions: async (_args: Record<string, unknown>, gqlCtx: GraphqlRequestContext) => {
                const auth = requireGraphqlAuth(gqlCtx);
                const transitionsRes = await ctx.pool.query<WorkflowTransitionRow>(`SELECT * FROM workflow_transitions
             WHERE record_id = $1 AND tenant_id = $2
             ORDER BY created_at ASC, transition_id ASC`, [row.record_id, row.tenant_id]);
                return transitionsRes.rows.map(toGraphqlTransition);
            },
            ledger: async (_args: Record<string, unknown>, gqlCtx: GraphqlRequestContext) => {
                const auth = requireGraphqlAuth(gqlCtx);
                const ledgerRes = await ctx.pool.query<QuotaLedgerRow>(`SELECT * FROM quota_ledgers
             WHERE record_id = $1 AND tenant_id = $2
             ORDER BY created_at ASC, ledger_id ASC`, [row.record_id, row.tenant_id]);
                return ledgerRes.rows.map(toGraphqlLedgerEntry);
            },
            artifacts: async (_args: Record<string, unknown>, gqlCtx: GraphqlRequestContext) => {
                const auth = requireGraphqlAuth(gqlCtx);
                const artifactsRes = await ctx.pool.query<ArtifactRow>(`SELECT * FROM artifacts
             WHERE record_id = $1 AND tenant_id = $2
             ORDER BY created_at DESC, artifact_id ASC`, [row.record_id, row.tenant_id]);
                return artifactsRes.rows.map(toGraphqlArtifact);
            },
        };
    }
    const rootValue = {
        packInfo: () => ({
            packId: pack.packId,
            domainTitle: pack.domainTitle,
            domainSlug: pack.domainSlug,
            routePrefix: pack.routePrefix,
            objectSingular: pack.objectSingular,
            objectPlural: pack.objectPlural,
            operatorRole: pack.operatorRole,
            workflowName: pack.workflowName,
            workflowAction: pack.workflowAction,
            quotaUnit: pack.quotaUnit,
            interimState: pack.interimState,
            terminalState: pack.terminalState,
            graphqlEndpoint: graphqlPath,
        }),
        tenants: async (_args: Record<string, unknown>, gqlCtx: GraphqlRequestContext) => {
            const auth = requireGraphqlAuth(gqlCtx);
            const res = isAdminRole(auth)
                ? await ctx.pool.query<TenantRow>("SELECT * FROM tenants ORDER BY isolation_tier ASC, tenant_id ASC")
                : await ctx.pool.query<TenantRow>("SELECT * FROM tenants WHERE tenant_id = $1 ORDER BY tenant_id ASC", [auth.tenantId]);
            return res.rows.map(toGraphqlTenant);
        },
        records: async (args: {
            tenantId?: string | null;
            state?: string | null;
            search?: string | null;
        }, gqlCtx: GraphqlRequestContext) => {
            const auth = requireGraphqlAuth(gqlCtx);
            const requestedTenantId = typeof args.tenantId === "string" ? args.tenantId.trim() : "";
            const isWildcardTenant = requestedTenantId === "*" || requestedTenantId.toLowerCase() === "all";
            const conditions = ["campusops_record_allowed(domain_records, $1, $2, 'read')"];
            const params: unknown[] = [auth.tenantId, auth.userId];
            if (requestedTenantId && !isWildcardTenant) {
                params.push(requestedTenantId);
                conditions.push(`tenant_id = $${params.length}`);
            }
            const state = typeof args.state === "string" ? args.state.trim() : "";
            if (state) {
                params.push(state);
                conditions.push(`state = $${params.length}`);
            }
            const search = typeof args.search === "string" ? args.search.trim() : "";
            if (search) {
                params.push(`%${search}%`);
                const idx = params.length;
                conditions.push(`(title ILIKE $${idx} OR summary ILIKE $${idx} OR record_id ILIKE $${idx} OR notes ILIKE $${idx})`);
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
            const res = await ctx.pool.query<DomainRecordRow>(`SELECT *
         FROM domain_records
         ${whereClause}
         ORDER BY updated_at DESC, created_at DESC, record_id ASC`, params);
            const rows = res.rows;
            return rows.map((row) => toGraphqlRecord(row));
        },
        record: async (args: {
            id: string;
        }, gqlCtx: GraphqlRequestContext) => {
            const auth = requireGraphqlAuth(gqlCtx);
            const recordId = typeof args.id === "string" ? args.id.trim() : "";
            if (!recordId) {
                return null;
            }
            const res = await ctx.pool.query<DomainRecordRow>(`
                SELECT * FROM domain_records r WHERE record_id = $1
                  AND campusops_record_allowed(r, $2, $3, 'read')`,
                [recordId, auth.tenantId, auth.userId]);
            const row = res.rows[0];
            return row ? toGraphqlRecord(row) : null;
        },
        jobs: async (args: {
            status?: string | null;
        }, gqlCtx: GraphqlRequestContext) => {
            const auth = requireGraphqlAuth(gqlCtx);
            const status = typeof args.status === "string" ? args.status.trim() : "";
            const conditions: string[] = [];
            const params: unknown[] = [];
            if (!isAdminRole(auth)) {
                params.push(auth.tenantId);
                conditions.push(`tenant_id = $${params.length}`);
            }
            if (status) {
                params.push(status);
                conditions.push(`status = $${params.length}`);
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
            const res = await ctx.pool.query<AsyncJobRow>(`SELECT *
         FROM async_jobs
         ${whereClause}
         ORDER BY created_at DESC, job_id ASC`, params);
            const rows = res.rows;
            return rows.map(toGraphqlJob);
        },
        addRecordNote: async (args: {
            recordId: string;
            body: string;
        }, gqlCtx: GraphqlRequestContext) => {
            const auth = requireGraphqlAuth(gqlCtx);
            const recordId = typeof args.recordId === "string" ? args.recordId.trim() : "";
            if (!recordId) {
                throw new Error("recordId is required");
            }
            const result = await addRecordNoteInDb(ctx, auth, {
                recordId,
                body: args.body,
                source: "graphql",
            });
            if (!result.ok) {
                throw new Error(result.error);
            }
            return toGraphqlNote(result.note);
        },
        transitionRecord: async (args: {
            recordId: string;
            toState?: string | null;
            comment?: string | null;
        }, gqlCtx: GraphqlRequestContext) => {
            const auth = requireGraphqlAuth(gqlCtx);
            const recordId = typeof args.recordId === "string" ? args.recordId.trim() : "";
            if (!recordId) {
                throw new Error("recordId is required");
            }
            const result = await transitionRecordInDb(ctx, auth, {
                recordId,
                toState: args.toState ?? undefined,
                comment: args.comment ?? undefined,
                source: "graphql",
            });
            if (!result.ok) {
                throw new Error(result.error);
            }
            return toGraphqlRecord(result.record);
        },
    };
    router.get(graphqlPath, (_req: Request, res: Response) => {
        res.json({
            ok: true,
            endpoint: graphqlPath,
            sdl: GRAPHQL_SDL,
        });
    });
    router.post(graphqlPath, async (req: Request, res: Response) => {
        try {
            const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
                ? (req.body as Record<string, unknown>)
                : {};
            const query = typeof body.query === "string" ? body.query.trim() : "";
            if (!query) {
                res.status(400).json({ error: "GraphQL query string is required" });
                return;
            }
            let variableValues: Record<string, unknown> | undefined;
            if (body.variables !== undefined && body.variables !== null) {
                if (typeof body.variables === "string") {
                    try {
                        const parsed = JSON.parse(body.variables);
                        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                            res.status(400).json({ error: "variables must be a JSON object" });
                            return;
                        }
                        variableValues = parsed as Record<string, unknown>;
                    }
                    catch {
                        res.status(400).json({ error: "variables must be valid JSON" });
                        return;
                    }
                }
                else if (typeof body.variables === "object" &&
                    !Array.isArray(body.variables)) {
                    variableValues = body.variables as Record<string, unknown>;
                }
                else {
                    res.status(400).json({ error: "variables must be a JSON object" });
                    return;
                }
            }
            let operationName: string | undefined;
            if (body.operationName !== undefined && body.operationName !== null) {
                if (typeof body.operationName !== "string") {
                    res.status(400).json({ error: "operationName must be a string" });
                    return;
                }
                operationName = body.operationName;
            }
            // F0x: introspection was never disabled, so any caller — authenticated or not,
            // since this route has no requireAuth guard — could run `{ __schema { ... } }`
            // and dump the full API schema (types, fields, mutations) for reconnaissance.
            // `graphql()`'s convenience wrapper has no `validationRules` option, so
            // validation is run explicitly with the extra rule added to the defaults.
            let document;
            try {
                document = parse(query);
            }
            catch (err) {
                res.status(200).json({ errors: [err instanceof GraphQLError ? err : new GraphQLError(String(err))] });
                return;
            }
            const validationErrors = validate(schema, document, [...specifiedRules, NoSchemaIntrospectionCustomRule]);
            if (validationErrors.length > 0) {
                res.status(200).json({ errors: validationErrors });
                return;
            }
            const result = await execute({
                schema,
                document,
                rootValue,
                contextValue: { auth: req.auth, req } satisfies GraphqlRequestContext,
                variableValues,
                operationName,
            });
            res.status(200).json(result);
        }
        catch (err) {
            res.status(500).json({
                error: "GraphQL execution failed",
                details: err instanceof Error ? err.message : "Unexpected error",
            });
        }
    });
    return router;
}
