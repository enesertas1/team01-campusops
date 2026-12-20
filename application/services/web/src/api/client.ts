const TOKEN_STORAGE_KEY = "campusops_jwt";
let currentCsrfToken: string | null = null;
export interface ApiFetchOptions extends Omit<RequestInit, "body"> {
    body?: unknown;
    token?: string | null;
    csrfToken?: string | null;
    useBearer?: boolean;
}
export class ApiError extends Error {
    readonly status: number;
    readonly statusText: string;
    readonly data: unknown;
    constructor(status: number, statusText: string, message: string, data: unknown) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.statusText = statusText;
        this.data = data;
    }
}
export function getToken(): string | null {
    try {
        return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    }
    catch {
        return null;
    }
}
export function setToken(token: string | null): void {
    try {
        if (token && token.trim().length > 0) {
            window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
        }
        else {
            window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
        }
    }
    catch {
    }
}
export function getCsrfToken(): string | null {
    return currentCsrfToken;
}
export function setCsrfToken(token: string | null): void {
    currentCsrfToken = token && token.trim().length > 0 ? token.trim() : null;
}
export function expandRoute(template: string, params: Record<string, string | number>): string {
    if (!template) {
        return "";
    }
    let resolved = template;
    for (const [key, value] of Object.entries(params)) {
        const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const encodedValue = encodeURIComponent(String(value));
        resolved = resolved
            .replace(new RegExp(`:${escapedKey}(?=/|$|\\?)`, "g"), encodedValue)
            .replace(new RegExp(`\\{${escapedKey}\\}`, "g"), encodedValue);
    }
    return resolved;
}
function isRawBodyInit(value: unknown): value is FormData | Blob | URLSearchParams | ArrayBuffer {
    return (value instanceof FormData ||
        value instanceof Blob ||
        value instanceof URLSearchParams ||
        value instanceof ArrayBuffer);
}
function extractErrorMessage(data: unknown, fallback: string): string {
    if (typeof data === "string" && data.trim().length > 0) {
        return data.trim();
    }
    if (data && typeof data === "object") {
        const record = data as Record<string, unknown>;
        for (const key of ["message", "error", "detail"]) {
            const candidate = record[key];
            if (typeof candidate === "string" && candidate.trim().length > 0) {
                return candidate.trim();
            }
        }
    }
    return fallback;
}
export async function apiFetch<T = unknown>(url: string, options: ApiFetchOptions = {}): Promise<T> {
    const { body, token, csrfToken, useBearer = true, headers: rawHeaders, credentials, ...rest } = options;
    const headers = new Headers(rawHeaders);
    if (!headers.has("accept")) {
        headers.set("accept", "application/json");
    }
    const effectiveToken = token !== undefined ? token : useBearer ? getToken() : null;
    if (effectiveToken && !headers.has("authorization")) {
        headers.set("authorization", `Bearer ${effectiveToken}`);
    }
    const effectiveCsrf = csrfToken !== undefined ? csrfToken : currentCsrfToken;
    if (effectiveCsrf && !headers.has("x-csrf-token")) {
        headers.set("x-csrf-token", effectiveCsrf);
    }
    let serializedBody: BodyInit | undefined;
    if (body !== undefined && body !== null) {
        if (isRawBodyInit(body)) {
            serializedBody = body;
        }
        else if (typeof body === "string") {
            serializedBody = body;
            if (!headers.has("content-type")) {
                headers.set("content-type", "application/json");
            }
        }
        else {
            serializedBody = JSON.stringify(body);
            if (!headers.has("content-type")) {
                headers.set("content-type", "application/json");
            }
        }
    }
    const response = await fetch(url, {
        ...rest,
        headers,
        body: serializedBody,
        credentials: credentials ?? "include",
    });
    if (response.status === 204) {
        return undefined as T;
    }
    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText.length > 0) {
        try {
            parsed = JSON.parse(rawText) as unknown;
        }
        catch {
            parsed = rawText;
        }
    }
    if (!response.ok) {
        const fallback = response.statusText || `HTTP ${response.status}`;
        const message = extractErrorMessage(parsed, fallback);
        throw new ApiError(response.status, response.statusText, message, parsed);
    }
    return parsed as T;
}
