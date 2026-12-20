import express, { type Express, type NextFunction, type Request, type Response, } from "express";
import cookieParser from "cookie-parser";
import { attachAuth, createAuthRouter } from "./auth";
import { loadRuntimeConfig } from "./config";
import { createPool, createRedis } from "./db";
import { createDiagnosticsRouter } from "./routes/diagnostics";
import { createGraphqlRouter } from "./routes/graphql";
import { createMetaRouter } from "./routes/meta";
import { createOperationsRouter } from "./routes/operations";
import { createRecordsRouter } from "./routes/records";
import type { AppContext } from "./types";
export function createApp(ctx: AppContext): Express {
    const { pack, pool } = ctx;
    const app = express();
    app.disable("x-powered-by");
    app.use(cookieParser());
    app.use(express.json({ limit: "2mb" }));
    app.use(express.urlencoded({ extended: false }));
    app.use(express.text({
        type: ["application/xml", "text/xml"],
        limit: "2mb",
    }));
    app.get("/healthz", async (_req: Request, res: Response) => {
        try {
            await pool.query("SELECT 1");
            res.status(200).json({
                status: "ok",
                service: "api",
                packId: pack.packId,
                db: "ok",
            });
        }
        catch (err) {
            res.status(503).json({
                status: "error",
                service: "api",
                packId: pack.packId,
                db: "error",
                error: err instanceof Error ? err.message : "Database unavailable",
            });
        }
    });
    app.use(attachAuth(ctx));
    app.use(createMetaRouter(ctx));
    app.use(createAuthRouter(ctx));
    app.use(createDiagnosticsRouter(ctx));
    app.use(createRecordsRouter(ctx));
    app.use(createOperationsRouter(ctx));
    app.use(createGraphqlRouter(ctx));
    app.use((req: Request, res: Response) => {
        res.status(404).json({
            error: "Not Found",
            method: req.method,
            path: req.originalUrl,
        });
    });
    app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
        if (res.headersSent) {
            return;
        }
        const rawStatus = typeof err === "object" &&
            err !== null &&
            "status" in err &&
            typeof (err as {
                status?: unknown;
            }).status === "number"
            ? (err as {
                status: number;
            }).status
            : 500;
        const statusCode = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
        const message = err instanceof Error ? err.message : "Internal server error";
        res.status(statusCode).json({
            error: statusCode >= 500 ? "Internal server error" : message,
            ...(statusCode >= 500 ? { details: message } : {}),
        });
    });
    return app;
}
function startServer(): void {
    const { config, pack } = loadRuntimeConfig();
    const pool = createPool(config.databaseUrl);
    const redis = createRedis(config.redisUrl);
    pool.on("error", (err) => {
        console.error("[api] PostgreSQL pool error:", err instanceof Error ? err.message : err);
    });
    redis.on("error", (err) => {
        console.error("[api] Redis error:", err instanceof Error ? err.message : err);
    });
    const ctx: AppContext = {
        config,
        pack,
        pool,
        redis,
    };
    const app = createApp(ctx);
    const server = app.listen(config.port, "0.0.0.0", () => {
        console.log(`[api] CampusOps API listening on http://0.0.0.0:${config.port} (pack=${pack.packId}, mode=${config.campusopsMode})`);
    });
    let shuttingDown = false;
    const shutdown = async (signal: string): Promise<void> => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        console.log(`[api] Received ${signal}, shutting down...`);
        const forceTimer = setTimeout(() => {
            console.error("[api] Forced exit after shutdown timeout");
            process.exit(1);
        }, 10000);
        forceTimer.unref();
        try {
            await new Promise<void>((resolve, reject) => {
                server.close((err) => {
                    if (err) {
                        reject(err);
                        return;
                    }
                    resolve();
                });
            });
        }
        catch (err) {
            console.error("[api] Error closing HTTP server:", err);
        }
        await Promise.allSettled([
            pool.end().catch((err) => {
                console.error("[api] Error closing PostgreSQL pool:", err);
            }),
            redis.quit().catch(() => {
                redis.disconnect();
            }),
        ]);
        clearTimeout(forceTimer);
        process.exit(0);
    };
    process.on("SIGINT", () => {
        void shutdown("SIGINT");
    });
    process.on("SIGTERM", () => {
        void shutdown("SIGTERM");
    });
}
if (require.main === module) {
    startServer();
}
