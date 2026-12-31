import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "dist");
const INDEX_HTML_PATH = path.join(DIST_DIR, "index.html");
const PORT = Number(process.env.PORT || 4173);
const HOST = "0.0.0.0";
const startedAt = Date.now();
const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".map": "application/json; charset=utf-8",
};
const ASSET_EXTENSIONS = new Set(Object.keys(MIME_TYPES).filter((ext) => ext !== ".html"));
function getContentType(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_TYPES[ext] || "application/octet-stream";
}
function resolveDistFile(urlPathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(urlPathname);
    }
    catch {
        return null;
    }
    const normalized = path.posix.normalize(decoded);
    const relativePath = normalized.replace(/^\/+/, "");
    const resolved = path.resolve(DIST_DIR, relativePath);
    if (resolved !== DIST_DIR && !resolved.startsWith(`${DIST_DIR}${path.sep}`)) {
        return null;
    }
    return resolved;
}
function sendBuffer(res, statusCode, headers, body, method) {
    res.writeHead(statusCode, {
        ...headers,
        "content-length": String(body.length),
    });
    res.end(method === "HEAD" ? undefined : body);
}
// Only the script tags of the built page receive the nonce, and each response gets a new one.
function contentSecurityPolicy(nonce) {
    return [
        "default-src 'none'",
        `script-src 'nonce-${nonce}' 'strict-dynamic'`,
        "style-src 'self'",
        "img-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
    ].join("; ");
}
function serveFile(res, filePath, cacheControl, method) {
    try {
        const contentType = getContentType(filePath);
        let body = fs.readFileSync(filePath);
        const headers = {
            "content-type": contentType,
            "cache-control": cacheControl,
            "x-content-type-options": "nosniff",
        };
        if (contentType.startsWith("text/html")) {
            const nonce = crypto.randomBytes(16).toString("base64");
            body = Buffer.from(body.toString("utf8").replaceAll("<script ", `<script nonce="${nonce}" `), "utf8");
            headers["content-security-policy"] = contentSecurityPolicy(nonce);
            headers["cache-control"] = "no-store";
        }
        sendBuffer(res, 200, headers, body, method);
    }
    catch (err) {
        const payload = Buffer.from(JSON.stringify({ error: "file_read_error", message: String(err?.message || err) }), "utf8");
        sendBuffer(res, 500, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
        }, payload, method);
    }
}
const server = http.createServer((req, res) => {
    const method = (req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
        const payload = Buffer.from(JSON.stringify({ error: "method_not_allowed" }), "utf8");
        sendBuffer(res, 405, {
            "content-type": "application/json; charset=utf-8",
            allow: "GET, HEAD",
            "cache-control": "no-store",
        }, payload, method);
        return;
    }
    const parsedUrl = new URL(req.url || "/", "http://web.local");
    const pathname = parsedUrl.pathname;
    if (pathname === "/healthz") {
        const payload = Buffer.from(JSON.stringify({
            status: "ok",
            service: "web",
            mode: "local",
            uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        }), "utf8");
        sendBuffer(res, 200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
        }, payload, method);
        return;
    }
    const isStaticAsset = pathname.startsWith("/static/");
    const candidatePath = resolveDistFile(pathname);
    if (candidatePath && fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        const cacheControl = isStaticAsset
            ? "public, max-age=120"
            : pathname === "/" || pathname.endsWith(".html")
                ? "no-cache"
                : "public, max-age=60";
        serveFile(res, candidatePath, cacheControl, method);
        return;
    }
    const ext = path.extname(pathname).toLowerCase();
    if (isStaticAsset || (ext && ASSET_EXTENSIONS.has(ext))) {
        const payload = Buffer.from(JSON.stringify({ error: "asset_not_found", path: pathname }), "utf8");
        sendBuffer(res, 404, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
        }, payload, method);
        return;
    }
    if (fs.existsSync(INDEX_HTML_PATH)) {
        serveFile(res, INDEX_HTML_PATH, "no-cache", method);
        return;
    }
    const fallback = Buffer.from("CampusOps web bundle not found.", "utf8");
    sendBuffer(res, 503, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
    }, fallback, method);
});
server.listen(PORT, HOST, () => {
    console.log(JSON.stringify({
        event: "web_started",
        host: HOST,
        port: PORT,
        distDir: DIST_DIR,
        mode: "local",
    }));
});
function shutdown(signal) {
    console.log(JSON.stringify({ event: "web_shutdown", signal }));
    server.close(() => process.exit(0));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
