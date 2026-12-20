import express, { Request, Response } from "express";
interface CollectedEvent {
    id: number;
    receivedAt: string;
    channel: "collect" | "sink";
    method: string;
    path: string;
    originalUrl: string;
    query: Record<string, unknown>;
    headers: Record<string, string | string[] | undefined>;
    body: unknown;
    sourceIp: string;
}
const PORT = Number(process.env.PORT || 3006);
const MAX_EVENTS = 500;
const startedAt = Date.now();
let nextEventId = 1;
const events: CollectedEvent[] = [];
function recordEvent(req: Request, channel: "collect" | "sink"): CollectedEvent {
    let body: unknown = req.body;
    if (Buffer.isBuffer(body)) {
        const raw = body.toString("utf8");
        const contentType = String(req.headers["content-type"] || "").toLowerCase();
        if (contentType.includes("application/json") && raw.trim().length > 0) {
            try {
                body = JSON.parse(raw);
            }
            catch {
                body = raw;
            }
        }
        else {
            body = raw;
        }
    }
    const event: CollectedEvent = {
        id: nextEventId,
        receivedAt: new Date().toISOString(),
        channel,
        method: req.method,
        path: req.originalUrl.split("?")[0] || req.path,
        originalUrl: req.originalUrl,
        query: req.query as Record<string, unknown>,
        headers: { ...req.headers },
        body,
        sourceIp: req.ip || req.socket.remoteAddress || "unknown",
    };
    nextEventId += 1;
    events.push(event);
    if (events.length > MAX_EVENTS) {
        events.shift();
    }
    console.log(JSON.stringify({
        event: "collector_recorded",
        id: event.id,
        channel: event.channel,
        method: event.method,
        path: event.path,
        sourceIp: event.sourceIp,
    }));
    return event;
}
const app = express();
app.disable("x-powered-by");
// Capture raw body for any content type so malformed JSON or XML never causes 400
app.use(express.raw({ type: "*/*", limit: "1mb" }));
app.get("/healthz", (_req: Request, res: Response) => {
    res.status(200).json({
        status: "ok",
        service: "collector",
        hostAlias: "collector.campusops.internal",
        mode: "local",
        eventCount: events.length,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
});
app.post("/collect", (req: Request, res: Response) => {
    const recorded = recordEvent(req, "collect");
    res.status(201).json({
        ok: true,
        recorded: true,
        eventId: recorded.id,
        eventCount: events.length,
    });
});
app.get("/events", (req: Request, res: Response) => {
    const channelFilter = typeof req.query.channel === "string" ? req.query.channel : undefined;
    const pathContains = typeof req.query.pathContains === "string" ? req.query.pathContains : undefined;
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
    let filtered = events;
    if (channelFilter) {
        filtered = filtered.filter((e) => e.channel === channelFilter);
    }
    if (pathContains) {
        filtered = filtered.filter((e) => e.path.includes(pathContains));
    }
    if (limitRaw !== undefined && Number.isFinite(limitRaw) && limitRaw > 0) {
        filtered = filtered.slice(-Math.floor(limitRaw));
    }
    res.status(200).json({
        count: filtered.length,
        totalStored: events.length,
        events: filtered,
    });
});
app.post("/reset", (_req: Request, res: Response) => {
    const clearedCount = events.length;
    events.length = 0;
    nextEventId = 1;
    console.log(JSON.stringify({ event: "collector_reset", clearedCount }));
    res.status(200).json({
        ok: true,
        clearedCount,
        eventCount: 0,
    });
});
// Catch-all recorder for /sink and /sink/* across all HTTP methods
app.use("/sink", (req: Request, res: Response) => {
    const recorded = recordEvent(req, "sink");
    res.status(200).json({
        ok: true,
        recorded: true,
        channel: "sink",
        eventId: recorded.id,
        method: recorded.method,
        path: recorded.path,
    });
});
const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(JSON.stringify({
        event: "collector_started",
        port: PORT,
        mode: "local",
        hostAlias: "collector.campusops.internal",
    }));
});
function shutdown(signal: string): void {
    console.log(JSON.stringify({ event: "collector_shutdown", signal }));
    server.close(() => process.exit(0));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
