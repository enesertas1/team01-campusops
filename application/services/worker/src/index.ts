import Redis from "ioredis";
import { Pool } from "pg";
import { loadPackMetadata, loadWorkerConfig, logError, logInfo, logWarn, } from "./config";
import { claimAndProcessJob, parseQueueJobId, sweepStaleQueuedJobs, } from "./queue";
import type { WorkerContext } from "./types";
const ERROR_BACKOFF_MS = 1000;
function sleepAbortable(ms: number, registerCancel: (cancel: () => void) => void): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        registerCancel(() => {
            clearTimeout(timer);
            resolve();
        });
    });
}
async function main(): Promise<void> {
    const config = loadWorkerConfig();
    const pack = loadPackMetadata(config.packConfigPath);
    const pool = new Pool({
        connectionString: config.databaseUrl,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
    });
    pool.on("error", (err: Error) => {
        logError("worker_pg_pool_error", { error: err.message });
    });
    let shuttingDown = false;
    let awaitingBrpop = false;
    let cancelSleep: (() => void) | null = null;
    let activeSweep: Promise<void> | null = null;
    const redis = new Redis(config.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
        retryStrategy: (times: number) => Math.min(times * 250, 5000),
    });
    redis.on("ready", () => {
        logInfo("worker_redis_ready", { redisUrl: config.redisUrl });
    });
    redis.on("error", (err: Error) => {
        if (!shuttingDown) {
            logWarn("worker_redis_error", { error: err.message });
        }
    });
    const ctx: WorkerContext = { pool, config, pack };
    const triggerSweep = (): void => {
        if (shuttingDown || activeSweep !== null) {
            return;
        }
        activeSweep = sweepStaleQueuedJobs(ctx, () => shuttingDown)
            .then(() => undefined)
            .catch((err: unknown) => {
            if (!shuttingDown) {
                logError("worker_sweep_error", {
                    error: err instanceof Error ? err.message : String(err),
                });
            }
        })
            .finally(() => {
            activeSweep = null;
        });
    };
    const sweepTimer = setInterval(triggerSweep, config.sweepIntervalMs);
    sweepTimer.unref();
    const runQueueLoop = async (): Promise<void> => {
        logInfo("worker_started", {
            mode: config.mode,
            packId: pack.packId,
            domainSlug: pack.domainSlug,
            workerJobName: pack.workerJobName,
            previewJobName: pack.previewJobName,
            queueKey: config.queueKey,
            brpopTimeoutSec: config.brpopTimeoutSec,
            sweepIntervalMs: config.sweepIntervalMs,
            staleQueuedSeconds: config.staleQueuedSeconds,
        });
        // Run one initial stale-job sweep shortly after startup so restarts recover queued work promptly
        triggerSweep();
        while (!shuttingDown) {
            try {
                awaitingBrpop = true;
                const popped = await redis.brpop(config.queueKey, config.brpopTimeoutSec);
                awaitingBrpop = false;
                if (!popped) {
                    continue;
                }
                const [, rawPayload] = popped;
                const jobId = parseQueueJobId(rawPayload);
                if (!jobId) {
                    logWarn("worker_invalid_queue_item", {
                        rawPreview: rawPayload.slice(0, 128),
                    });
                    continue;
                }
                await claimAndProcessJob(jobId, "queue", ctx);
            }
            catch (err) {
                awaitingBrpop = false;
                if (shuttingDown) {
                    break;
                }
                logWarn("worker_queue_loop_error", {
                    error: err instanceof Error ? err.message : String(err),
                });
                await sleepAbortable(ERROR_BACKOFF_MS, (cancel) => {
                    cancelSleep = cancel;
                });
                cancelSleep = null;
            }
        }
    };
    const loopPromise = runQueueLoop();
    const shutdown = async (signal: string): Promise<void> => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        clearInterval(sweepTimer);
        logInfo("worker_shutdown_initiated", { signal });
        if (cancelSleep) {
            cancelSleep();
            cancelSleep = null;
        }
        if (awaitingBrpop) {
            redis.disconnect();
        }
        await Promise.allSettled([
            loopPromise,
            ...(activeSweep ? [activeSweep] : []),
        ]);
        try {
            redis.disconnect();
        }
        catch {
        }
        try {
            await pool.end();
        }
        catch (err) {
            logError("worker_pg_shutdown_error", {
                error: err instanceof Error ? err.message : String(err),
            });
        }
        logInfo("worker_shutdown_complete", { signal });
        process.exit(0);
    };
    process.on("SIGTERM", () => {
        void shutdown("SIGTERM");
    });
    process.on("SIGINT", () => {
        void shutdown("SIGINT");
    });
    await loopPromise;
}
if (require.main === module) {
    main().catch((err: unknown) => {
        logError("worker_fatal_error", {
            error: err instanceof Error ? err.message : String(err),
        });
        process.exit(1);
    });
}
