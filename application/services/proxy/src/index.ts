import fs from "fs";
import http, { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "http";
import https from "https";
interface PackMeta {
    packId: string;
    domainSlug: string;
    domainTitle: string;
    httpPortDefault: number;
    routes: Record<string, string>;
}
interface CacheEntry {
    statusCode: number;
    headers: Record<string, string | string[]>;
    body: Buffer;
    expiresAt: number;
    storedAt: number;
}
const PORT = Number(process.env.PORT || 8080);
const API_UPSTREAM = new URL(process.env.API_UPSTREAM || "http://api:3000");
const WEB_UPSTREAM = new URL(process.env.WEB_UPSTREAM || "http://web:4173");
const PACK_CONFIG_PATH = process.env.PACK_CONFIG_PATH || "/config/pack.student.json";
const MAX_CACHE_ENTRIES = 256;
const MAX_CACHE_BODY_BYTES = 2 * 1024 * 1024;
const STATIC_DEFAULT_TTL_MS = 120000;
const PUBLIC_DEFAULT_TTL_MS = 30000;
const MAX_TTL_MS = 300000;
const UPSTREAM_TIMEOUT_MS = 30000;
const HOP_BY_HOP_HEADERS = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
]);
const startedAt = Date.now();
const responseCache = new Map<string, CacheEntry>();
function loadPackMeta(): PackMeta {
    try {
        if (fs.existsSync(PACK_CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(PACK_CONFIG_PATH, "utf8")) as Partial<PackMeta>;
            const httpPortDefault = typeof parsed.httpPortDefault === "number" &&
                Number.isFinite(parsed.httpPortDefault) &&
                parsed.httpPortDefault > 0
                ? parsed.httpPortDefault
                : PORT;
            return {
                packId: parsed.packId || "UNKNOWN",
                domainSlug: parsed.domainSlug || "campusops",
                domainTitle: parsed.domainTitle || "CampusOps",
                httpPortDefault,
                routes: parsed.routes && typeof parsed.routes === "object" ? parsed.routes : {},
            };
        }
    }
    catch (err) {
        console.warn("[proxy] Failed to read pack config:", err);
    }
    return {
        packId: "UNKNOWN",
        domainSlug: "campusops",
        domainTitle: "CampusOps",
        httpPortDefault: PORT,
        routes: {},
    };
}
const packMeta = loadPackMeta();
function isRecoverOrAuthPath(pathname: string): boolean {
    const recoverLink = packMeta.routes.recoverLink;
    if (recoverLink && (pathname === recoverLink || pathname.startsWith(`${recoverLink}/`))) {
        return true;
    }
    return pathname === "/auth" || pathname.startsWith("/auth/");
}
function isApiPath(pathname: string): boolean {
    if (isRecoverOrAuthPath(pathname)) {
        return true;
    }
    return (pathname === "/api" ||
        pathname.startsWith("/api/") ||
        pathname === "/graphql" ||
        pathname.startsWith("/graphql/"));
}
function isStaticPath(pathname: string): boolean {
    return pathname.startsWith("/static/");
}
function parseMaxAgeMs(cacheControl: string | undefined, fallbackMs: number): number {
    if (!cacheControl)
        return fallbackMs;
    const match = /max-age=(\d+)/i.exec(cacheControl);
    if (!match)
        return fallbackMs;
    const seconds = Number(match[1]);
    if (!Number.isFinite(seconds) || seconds <= 0)
        return 0;
    return Math.min(seconds * 1000, MAX_TTL_MS);
}
function canServeFromCache(method: string, pathname: string, reqHeaders: IncomingHttpHeaders): boolean {
    if (method !== "GET" && method !== "HEAD")
        return false;
    const reqCc = String(reqHeaders["cache-control"] || "").toLowerCase();
    if (reqCc.includes("no-cache") || reqCc.includes("no-store"))
        return false;
    if (isStaticPath(pathname))
        return true;
    // A request carrying ANY credential (bearer token or session cookie) must never be
    // served from, or allowed to populate, the shared cache: a cookie-authenticated API
    // response can be per-user even when the upstream forgets to mark it private.
    if (reqHeaders["authorization"] || hasHeaderValue(reqHeaders["cookie"]))
        return false;
    return true;
}
function computeCacheTtlMs(pathname: string, statusCode: number, reqHeaders: IncomingHttpHeaders, resHeaders: IncomingHttpHeaders): number {
    if (statusCode !== 200)
        return 0;
    const resCc = String(resHeaders["cache-control"] || "").toLowerCase();
    if (resCc.includes("no-store") || resCc.includes("private") || resCc.includes("max-age=0")) {
        return 0;
    }
    if (resHeaders["set-cookie"]) {
        return 0;
    }
    if (isStaticPath(pathname)) {
        return parseMaxAgeMs(resCc, STATIC_DEFAULT_TTL_MS);
    }
    if (!resCc.includes("public")) {
        return 0;
    }
    if (reqHeaders["authorization"]) {
        return 0;
    }
    return parseMaxAgeMs(resCc, PUBLIC_DEFAULT_TTL_MS);
}
function makeCacheKey(pathnameWithQuery: string, reqHeaders: IncomingHttpHeaders): string {
    const acceptEncoding = String(reqHeaders["accept-encoding"] || "");
    return `${pathnameWithQuery}|ae:${acceptEncoding}`;
}
function hasHeaderValue(value: string | string[] | undefined): boolean {
    if (typeof value === "string") {
        return value.trim().length > 0;
    }
    if (Array.isArray(value)) {
        return value.some((entry) => entry.trim().length > 0);
    }
    return false;
}
function getCacheEntry(key: string): CacheEntry | undefined {
    const entry = responseCache.get(key);
    if (!entry)
        return undefined;
    if (Date.now() >= entry.expiresAt) {
        responseCache.delete(key);
        return undefined;
    }
    // Refresh LRU recency
    responseCache.delete(key);
    responseCache.set(key, entry);
    return entry;
}
function setCacheEntry(key: string, entry: CacheEntry): void {
    if (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = responseCache.keys().next().value;
        if (oldestKey !== undefined) {
            responseCache.delete(oldestKey);
        }
    }
    responseCache.set(key, entry);
}
function stripHopByHopHeaders(headers: IncomingHttpHeaders): Record<string, string | string[]> {
    const cleaned: Record<string, string | string[]> = {};
    const connectionHeader = String(headers["connection"] || "")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
    for (const [key, value] of Object.entries(headers)) {
        if (value === undefined)
            continue;
        const lower = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(lower) || connectionHeader.includes(lower)) {
            continue;
        }
        cleaned[key] = value;
    }
    return cleaned;
}
function handleHealthz(_req: IncomingMessage, res: ServerResponse): void {
    const payload = JSON.stringify({
        status: "ok",
        service: "proxy",
        mode: "local",
        packId: packMeta.packId,
        domainSlug: packMeta.domainSlug,
        upstreams: {
            api: API_UPSTREAM.origin,
            web: WEB_UPSTREAM.origin,
        },
        cacheEntries: responseCache.size,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
    res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "content-length": Buffer.byteLength(payload),
    });
    res.end(payload);
}
function proxyRequest(req: IncomingMessage, res: ServerResponse): void {
    const rawUrl = req.url || "/";
    const parsedUrl = new URL(rawUrl, "http://proxy.local");
    const pathname = parsedUrl.pathname;
    if (pathname === "/proxy/healthz" && (req.method === "GET" || req.method === "HEAD")) {
        handleHealthz(req, res);
        return;
    }
    if (pathname === "/robots.txt" && (req.method === "GET" || req.method === "HEAD")) {
        const robotsBody = [
            "User-agent: *",
            "Disallow: /api/debug/config",
            "Disallow: /api/debug/backup-manifest.sql",
            "Disallow: /api/admin/elevate",
            "Disallow: /api/admin/audit-export",
            "",
        ].join("\n");
        res.writeHead(200, {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=60",
            "content-length": Buffer.byteLength(robotsBody),
        });
        res.end(req.method === "HEAD" ? undefined : robotsBody);
        return;
    }
    const method = (req.method || "GET").toUpperCase();
    const pathnameWithQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
    const cacheEligible = canServeFromCache(method, pathname, req.headers);
    const cacheKey = makeCacheKey(pathnameWithQuery, req.headers);
    if (cacheEligible) {
        const cached = getCacheEntry(cacheKey);
        if (cached) {
            const outHeaders: Record<string, string | string[]> = {
                ...cached.headers,
                "content-length": String(cached.body.length),
                "x-proxy-cache": "HIT",
            };
            res.writeHead(cached.statusCode, outHeaders);
            res.end(method === "HEAD" ? undefined : cached.body);
            return;
        }
    }
    const target = isApiPath(pathname) ? API_UPSTREAM : WEB_UPSTREAM;
    const forwardHeaders = stripHopByHopHeaders(req.headers);
    const clientIp = req.socket.remoteAddress || "127.0.0.1";
    const existingXff = req.headers["x-forwarded-for"];
    forwardHeaders["x-forwarded-for"] = existingXff
        ? `${existingXff}, ${clientIp}`
        : clientIp;
    if (!hasHeaderValue(forwardHeaders["x-forwarded-proto"])) {
        forwardHeaders["x-forwarded-proto"] = "http";
    }
    if (!hasHeaderValue(forwardHeaders["x-forwarded-host"]) && req.headers.host) {
        forwardHeaders["x-forwarded-host"] = req.headers.host;
    }
    forwardHeaders["host"] = target.host;
    const transport = target.protocol === "https:" ? https : http;
    const upstreamReq = transport.request({
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === "https:" ? 443 : 80),
        method,
        path: pathnameWithQuery,
        headers: forwardHeaders,
        timeout: UPSTREAM_TIMEOUT_MS,
    }, (upstreamRes) => {
        const statusCode = upstreamRes.statusCode || 502;
        const cleanedResHeaders = stripHopByHopHeaders(upstreamRes.headers);
        const ttlMs = method === "GET" && cacheEligible
            ? computeCacheTtlMs(pathname, statusCode, req.headers, upstreamRes.headers)
            : 0;
        const contentLengthHeader = Number(upstreamRes.headers["content-length"]);
        const withinBufferLimit = !Number.isFinite(contentLengthHeader) ||
            contentLengthHeader <= MAX_CACHE_BODY_BYTES;
        if (ttlMs > 0 && withinBufferLimit) {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            let streamingBypass = false;
            upstreamRes.on("data", (chunk: Buffer) => {
                if (streamingBypass) {
                    res.write(chunk);
                    return;
                }
                totalBytes += chunk.length;
                if (totalBytes <= MAX_CACHE_BODY_BYTES) {
                    chunks.push(chunk);
                }
                else {
                    streamingBypass = true;
                    res.writeHead(statusCode, {
                        ...cleanedResHeaders,
                        "x-proxy-cache": "BYPASS",
                    });
                    for (const buffered of chunks) {
                        res.write(buffered);
                    }
                    chunks.length = 0;
                    res.write(chunk);
                }
            });
            upstreamRes.on("end", () => {
                if (streamingBypass) {
                    res.end();
                    return;
                }
                const body = Buffer.concat(chunks);
                setCacheEntry(cacheKey, {
                    statusCode,
                    headers: cleanedResHeaders,
                    body,
                    storedAt: Date.now(),
                    expiresAt: Date.now() + ttlMs,
                });
                res.writeHead(statusCode, {
                    ...cleanedResHeaders,
                    "content-length": String(body.length),
                    "x-proxy-cache": "MISS",
                });
                res.end(body);
            });
            upstreamRes.on("error", (err) => {
                if (!res.headersSent) {
                    const payload = JSON.stringify({
                        error: "bad_gateway",
                        upstream: target.origin,
                        detail: err.message,
                    });
                    res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
                    res.end(payload);
                }
                else {
                    res.destroy(err);
                }
            });
        }
        else {
            res.writeHead(statusCode, {
                ...cleanedResHeaders,
                "x-proxy-cache": "BYPASS",
            });
            upstreamRes.pipe(res);
        }
    });
    upstreamReq.on("timeout", () => {
        upstreamReq.destroy(new Error("Upstream request timed out"));
    });
    upstreamReq.on("error", (err) => {
        if (!res.headersSent) {
            const payload = JSON.stringify({
                error: "bad_gateway",
                upstream: target.origin,
                detail: err.message,
            });
            res.writeHead(502, {
                "content-type": "application/json; charset=utf-8",
                "cache-control": "no-store",
                "content-length": Buffer.byteLength(payload),
            });
            res.end(payload);
        }
        else {
            res.destroy(err);
        }
    });
    req.pipe(upstreamReq);
}
const server = http.createServer(proxyRequest);
server.listen(PORT, "0.0.0.0", () => {
    console.log(JSON.stringify({
        event: "proxy_started",
        port: PORT,
        mode: "local",
        packId: packMeta.packId,
        apiUpstream: API_UPSTREAM.origin,
        webUpstream: WEB_UPSTREAM.origin,
    }));
});
function shutdown(signal: string): void {
    console.log(JSON.stringify({ event: "proxy_shutdown", signal }));
    server.close(() => process.exit(0));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
