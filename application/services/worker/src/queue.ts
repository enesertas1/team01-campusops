import { logError, logInfo, logWarn } from "./config";
import { dispatchJob } from "./handlers";
import { JobExecutionError, type AsyncJobRow, type JobDispatchSource, type JsonObject, type WorkerContext, } from "./types";
const MAX_ERROR_MESSAGE_CHARS = 2000;
const SWEEP_BATCH_LIMIT = 25;
const RETIRED_JOB_TYPES = new Set(["retired", "retired-job", "retired_job"]);
export function parseQueueJobId(rawItem: string): string | null {
    const trimmed = rawItem.trim();
    if (!trimmed) {
        return null;
    }
    if (trimmed.startsWith("{")) {
        try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            const rawJobType = typeof parsed.jobType === "string"
                ? parsed.jobType
                : typeof parsed.job_type === "string"
                    ? parsed.job_type
                    : "";
            if (rawJobType && RETIRED_JOB_TYPES.has(rawJobType.trim().toLowerCase())) {
                return null;
            }
            if (typeof parsed.jobId === "string" && parsed.jobId.trim().length > 0) {
                return parsed.jobId.trim();
            }
            if (typeof parsed.job_id === "string" &&
                parsed.job_id.trim().length > 0) {
                return parsed.job_id.trim();
            }
            return null;
        }
        catch {
            return null;
        }
    }
    return trimmed;
}
function truncateErrorMessage(err: unknown): string {
    const message = err instanceof Error ? err.message : String(err);
    return message.length > MAX_ERROR_MESSAGE_CHARS
        ? `${message.slice(0, MAX_ERROR_MESSAGE_CHARS - 3)}...`
        : message;
}
async function writeWorkerAuditLog(ctx: WorkerContext, job: AsyncJobRow, status: "ok" | "error", source: JobDispatchSource, durationMs: number, extraDetails: JsonObject): Promise<void> {
    try {
        await ctx.pool.query(`
      INSERT INTO audit_logs (
        tenant_id, actor_user_id, actor_role, service_name,
        event_type, target_type, target_id, status, details
      )
      VALUES ($1, $2, 'worker', 'worker', $3, 'async_job', $4, $5, $6::jsonb)
      `, [
            job.tenant_id,
            job.created_by_user_id,
            status === "ok" ? "job_completed" : "job_failed",
            job.job_id,
            status,
            JSON.stringify({
                jobId: job.job_id,
                jobType: job.job_type,
                source,
                mode: ctx.config.mode,
                packId: ctx.pack.packId,
                durationMs,
                ...extraDetails,
            }),
        ]);
    }
    catch (auditErr) {
        logError("worker_audit_log_failed", {
            jobId: job.job_id,
            jobType: job.job_type,
            error: auditErr instanceof Error ? auditErr.message : String(auditErr),
        });
    }
}
export async function claimAndProcessJob(jobId: string, source: JobDispatchSource, ctx: WorkerContext): Promise<boolean> {
    const claimRes = await ctx.pool.query<AsyncJobRow>(`
    UPDATE async_jobs
    SET status = 'processing',
        updated_at = NOW()
    WHERE job_id = $1
      AND status = 'queued'
      AND LOWER(job_type) NOT IN ('retired', 'retired-job', 'retired_job')
    RETURNING job_id, tenant_id, created_by_user_id, job_type, status, payload, created_at
    `, [jobId]);
    if (claimRes.rows.length === 0) {
        logInfo("worker_job_skipped", {
            jobId,
            source,
            reason: "not_found_or_already_claimed",
        });
        return false;
    }
    const job = claimRes.rows[0];
    const startedAt = Date.now();
    logInfo("worker_job_claimed", {
        jobId: job.job_id,
        tenantId: job.tenant_id,
        jobType: job.job_type,
        source,
    });
    try {
        const result = await dispatchJob(job, ctx);
        const durationMs = Date.now() - startedAt;
        await ctx.pool.query(`
      UPDATE async_jobs
      SET status = 'completed',
          result = $2::jsonb,
          error_message = NULL,
          completed_at = NOW(),
          updated_at = NOW()
      WHERE job_id = $1
      `, [job.job_id, JSON.stringify(result)]);
        await writeWorkerAuditLog(ctx, job, "ok", source, durationMs, {
            resultKeys: Object.keys(result),
        });
        logInfo("worker_job_completed", {
            jobId: job.job_id,
            tenantId: job.tenant_id,
            jobType: job.job_type,
            source,
            durationMs,
        });
        return true;
    }
    catch (err) {
        const durationMs = Date.now() - startedAt;
        const errorMessage = truncateErrorMessage(err);
        const partialResult = err instanceof JobExecutionError && err.partialResult
            ? err.partialResult
            : null;
        try {
            await ctx.pool.query(`
        UPDATE async_jobs
        SET status = 'failed',
            result = $2::jsonb,
            error_message = $3,
            completed_at = NOW(),
            updated_at = NOW()
        WHERE job_id = $1
        `, [
                job.job_id,
                partialResult ? JSON.stringify(partialResult) : null,
                errorMessage,
            ]);
        }
        catch (updateErr) {
            logError("worker_job_fail_update_error", {
                jobId: job.job_id,
                error: updateErr instanceof Error ? updateErr.message : String(updateErr),
            });
        }
        await writeWorkerAuditLog(ctx, job, "error", source, durationMs, {
            errorMessage,
        });
        logWarn("worker_job_failed", {
            jobId: job.job_id,
            tenantId: job.tenant_id,
            jobType: job.job_type,
            source,
            durationMs,
            error: errorMessage,
        });
        return true;
    }
}
export async function sweepStaleQueuedJobs(ctx: WorkerContext, shouldStop: () => boolean): Promise<number> {
    const res = await ctx.pool.query<{
        job_id: string;
    }>(`
    SELECT job_id
    FROM async_jobs
    WHERE status = 'queued'
      AND LOWER(job_type) NOT IN ('retired', 'retired-job', 'retired_job')
      AND created_at <= NOW() - ($1::int * INTERVAL '1 second')
    ORDER BY created_at ASC
    LIMIT $2
    `, [ctx.config.staleQueuedSeconds, SWEEP_BATCH_LIMIT]);
    let processedCount = 0;
    for (const row of res.rows) {
        if (shouldStop()) {
            break;
        }
        const processed = await claimAndProcessJob(row.job_id, "sweep", ctx);
        if (processed) {
            processedCount += 1;
        }
    }
    if (processedCount > 0) {
        logInfo("worker_sweep_processed", {
            found: res.rows.length,
            processedCount,
        });
    }
    return processedCount;
}
