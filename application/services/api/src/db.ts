import { Pool } from "pg";
import Redis from "ioredis";
export const JOBS_QUEUE_KEY = "campusops:jobs";
export interface AuditLogEntry {
    tenantId?: string | null;
    actorUserId?: string | null;
    actorRole?: string | null;
    eventType: string;
    targetType?: string | null;
    targetId?: string | null;
    status?: string;
    details?: Record<string, unknown>;
}
export function createPool(databaseUrl: string): Pool {
    return new Pool({
        connectionString: databaseUrl,
    });
}
export function createRedis(redisUrl: string): Redis {
    return new Redis(redisUrl);
}
export async function enqueueJob(redis: Redis, jobId: string): Promise<number> {
    return redis.lpush(JOBS_QUEUE_KEY, JSON.stringify({ jobId }));
}
export async function writeAuditLog(pool: Pool, entry: AuditLogEntry): Promise<void> {
    await pool.query(`INSERT INTO audit_logs (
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
