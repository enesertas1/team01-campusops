import type { Pool } from "pg";
export type JsonObject = Record<string, unknown>;
export interface TenantMetadata {
    tenantId: string;
    displayName: string;
    code: string;
    isolationTier: string;
}
export interface PackMetadata {
    packId: string;
    domainTitle: string;
    domainSlug: string;
    objectSingular: string;
    objectPlural: string;
    workerJobName: string;
    previewJobName: string;
    quotaUnit: string;
    collectorHost: string;
    tenants: TenantMetadata[];
}
export interface FetchAllowlistConfig {
    raw: string;
    entries: string[];
    hasWildcard: boolean;
}
export interface WorkerConfig {
    mode: string;
    packConfigPath: string;
    databaseUrl: string;
    redisUrl: string;
    internalServiceUrl: string;
    internalServiceToken: string;
    internalStatusToken: string;
    collectorUrl: string;
    fetchAllowedHosts: FetchAllowlistConfig;
    // Absolute directory external XML entities may read from. Empty disables
    // file:// entity resolution entirely (the secure default).
    xmlEntityFixtureDir: string;
    queueKey: string;
    brpopTimeoutSec: number;
    sweepIntervalMs: number;
    staleQueuedSeconds: number;
    httpTimeoutMs: number;
    maxFetchPreviewBytes: number;
}
export interface AsyncJobRow {
    job_id: string;
    tenant_id: string;
    created_by_user_id: string | null;
    job_type: string;
    status: "queued" | "processing" | "completed" | "failed";
    payload: unknown;
    created_at: Date | string;
}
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
    metadata: unknown;
    created_at: Date | string;
    updated_at: Date | string;
}
export interface RecordNoteRow {
    note_id: number | string;
    author_user_id: string;
    body: string;
    content_format: string;
    is_internal: boolean;
    created_at: Date | string;
}
export type JobDispatchSource = "queue" | "sweep";
export interface WorkerContext {
    pool: Pool;
    config: WorkerConfig;
    pack: PackMetadata;
}
export class JobExecutionError extends Error {
    readonly partialResult?: JsonObject;
    constructor(message: string, partialResult?: JsonObject) {
        super(message);
        this.name = "JobExecutionError";
        this.partialResult = partialResult;
    }
}
