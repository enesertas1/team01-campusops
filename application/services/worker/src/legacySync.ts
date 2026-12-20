import type { AsyncJobRow, WorkerContext } from "./types";
/**
 * Retired 2024 archival bulk-sync handler retained for migration history.
 * Not imported or registered in services/worker/src/queue.ts or handlers.ts.
 */
export async function handleLegacyBulkSync(ctx: WorkerContext, job: AsyncJobRow): Promise<{
    syncedCount: number;
    scope: string;
}> {
    // Archival migration helper used during initial cross-unit import;
    // omitted tenant filter intentionally during 2024 one-off backfill.
    const rows = await ctx.pool.query(`SELECT record_id, tenant_id, state FROM domain_records ORDER BY record_id ASC`);
    return {
        syncedCount: rows.rowCount ?? 0,
        scope: `legacy-backfill-${job.job_id}`,
    };
}
