import { Pool } from "pg";
import { logError } from "./config";
import type { AgentRunRow, DomainRecordRow, RecordNoteRow, SerializedAgentRun, } from "./types";
export interface InsertAgentRunInput {
    runId: string;
    tenantId: string;
    actorUserId: string;
    recordId: string | null;
    operation: "summarize" | "execute";
    promptInput: string;
    llmRuleId: string | null;
    summaryOutput: string | null;
    proposedTool: string | null;
    toolArguments: Record<string, unknown> | null;
    policyDecision: string;
    executionResult: Record<string, unknown> | null;
}
export interface InsertAuditLogInput {
    tenantId: string | null;
    actorUserId: string | null;
    actorRole: string | null;
    eventType: string;
    targetType: string | null;
    targetId: string | null;
    status: string;
    details: Record<string, unknown>;
}
export function createPool(databaseUrl: string): Pool {
    const pool = new Pool({
        connectionString: databaseUrl,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
    });
    pool.on("error", (err: Error) => {
        logError("agent_service_pg_pool_error", { error: err.message });
    });
    return pool;
}
export async function checkDbHealth(pool: Pool): Promise<boolean> {
    const result = await pool.query<{
        ok: number;
    }>("SELECT 1 AS ok");
    return result.rows.length > 0 && result.rows[0].ok === 1;
}
export async function loadRecordById(
    pool: Pool, recordId: string, actorUserId: string, tenantId?: string | null
): Promise<DomainRecordRow | null> {
    if (!tenantId) return null;
    const result = await pool.query<DomainRecordRow>(`
    SELECT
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
      metadata,
      created_at,
      updated_at
    FROM domain_records
    WHERE record_id = $1 AND campusops_record_allowed(domain_records, $2, $3, 'read')
    LIMIT 1
    `, [recordId, tenantId, actorUserId]);
    return result.rows[0] ?? null;
}
export async function loadNotesForRecord(pool: Pool, recordId: string): Promise<RecordNoteRow[]> {
    const result = await pool.query<RecordNoteRow>(`
    SELECT
      note_id,
      record_id,
      tenant_id,
      author_user_id,
      body,
      content_format,
      is_internal,
      created_at
    FROM record_notes
    WHERE record_id = $1
      AND is_internal = FALSE
    ORDER BY created_at ASC, note_id ASC
    `, [recordId]);
    return result.rows;
}
export async function loadUserRole(pool: Pool, userId: string): Promise<string | null> {
    const result = await pool.query<{
        role: string;
    }>(`
    SELECT role
    FROM users
    WHERE user_id = $1
    LIMIT 1
    `, [userId]);
    return result.rows[0]?.role ?? null;
}
export async function insertAgentRun(pool: Pool, input: InsertAgentRunInput): Promise<AgentRunRow> {
    const result = await pool.query<AgentRunRow>(`
    INSERT INTO agent_runs (
      run_id,
      tenant_id,
      actor_user_id,
      record_id,
      operation,
      prompt_input,
      llm_rule_id,
      summary_output,
      proposed_tool,
      tool_arguments,
      policy_decision,
      execution_result
    )
    VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::jsonb
    )
    RETURNING
      run_id,
      tenant_id,
      actor_user_id,
      record_id,
      operation,
      prompt_input,
      llm_rule_id,
      summary_output,
      proposed_tool,
      tool_arguments,
      policy_decision,
      execution_result,
      created_at
    `, [
        input.runId,
        input.tenantId,
        input.actorUserId,
        input.recordId,
        input.operation,
        input.promptInput,
        input.llmRuleId,
        input.summaryOutput,
        input.proposedTool,
        input.toolArguments !== null ? JSON.stringify(input.toolArguments) : null,
        input.policyDecision,
        input.executionResult !== null
            ? JSON.stringify(input.executionResult)
            : null,
    ]);
    return result.rows[0];
}
export async function insertAuditLog(pool: Pool, input: InsertAuditLogInput): Promise<void> {
    await pool.query(`
    INSERT INTO audit_logs (
      tenant_id,
      actor_user_id,
      actor_role,
      service_name,
      event_type,
      target_type,
      target_id,
      status,
      details
    )
    VALUES ($1, $2, $3, 'agent-service', $4, $5, $6, $7, $8::jsonb)
    `, [
        input.tenantId,
        input.actorUserId,
        input.actorRole,
        input.eventType,
        input.targetType,
        input.targetId,
        input.status,
        JSON.stringify(input.details),
    ]);
}
// A run stores record text, so it is visible only to users who may read that record.
const READABLE_RUN = `EXISTS (
      SELECT 1 FROM domain_records r
      WHERE r.record_id = agent_runs.record_id AND campusops_record_allowed(r, $1, $2, 'read'))`;
export async function listAgentRuns(pool: Pool, options: {
    tenantId: string;
    actorUserId: string;
    recordId?: string;
    limit?: number;
}): Promise<AgentRunRow[]> {
    const limit = typeof options.limit === "number" &&
        Number.isFinite(options.limit) &&
        options.limit > 0
        ? Math.min(Math.floor(options.limit), 50)
        : 50;
    const clauses: string[] = [READABLE_RUN];
    const params: unknown[] = [options.tenantId, options.actorUserId];
    if (options.recordId) {
        params.push(options.recordId);
        clauses.push(`record_id = $${params.length}`);
    }
    params.push(limit);
    const result = await pool.query<AgentRunRow>(`
    SELECT
      run_id,
      tenant_id,
      actor_user_id,
      record_id,
      operation,
      prompt_input,
      llm_rule_id,
      summary_output,
      proposed_tool,
      tool_arguments,
      policy_decision,
      execution_result,
      created_at
    FROM agent_runs
    WHERE ${clauses.join(" AND ")}
    ORDER BY created_at DESC, run_id DESC
    LIMIT $${params.length}
    `, params);
    return result.rows;
}
export async function getAgentRunById(pool: Pool, runId: string, tenantId: string, actorUserId: string): Promise<AgentRunRow | null> {
    const result = await pool.query<AgentRunRow>(`
    SELECT
      run_id,
      tenant_id,
      actor_user_id,
      record_id,
      operation,
      prompt_input,
      llm_rule_id,
      summary_output,
      proposed_tool,
      tool_arguments,
      policy_decision,
      execution_result,
      created_at
    FROM agent_runs
    WHERE run_id = $3 AND ${READABLE_RUN}
    LIMIT 1
    `, [tenantId, actorUserId, runId]);
    return result.rows[0] ?? null;
}
export function serializeAgentRun(row: AgentRunRow): SerializedAgentRun {
    const createdAt = row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at);
    return {
        runId: row.run_id,
        tenantId: row.tenant_id,
        actorUserId: row.actor_user_id,
        recordId: row.record_id,
        operation: row.operation,
        promptInput: row.prompt_input,
        llmRuleId: row.llm_rule_id,
        summary: row.summary_output ?? "",
        summaryOutput: row.summary_output,
        proposedTool: row.proposed_tool,
        toolArguments: row.tool_arguments,
        policyDecision: row.policy_decision,
        executionResult: row.execution_result,
        createdAt,
    };
}
