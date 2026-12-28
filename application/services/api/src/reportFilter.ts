// Only values from this table can become SQL identifiers.
const columns = new Map<string, string>([
    ["title", "title"], ["summary", "summary"], ["state", "state"],
    ["notes", "notes"], ["visibility", "visibility"],
    ["record_id", "record_id"], ["recordId", "record_id"],
    ["record_tag", "record_tag"], ["recordTag", "record_tag"],
    ["owner_user_id", "owner_user_id"], ["ownerUserId", "owner_user_id"],
]);

const lengths = new Map<string, number>([
    ["field", 64], ["state", 64], ["search", 256], ["q", 256],
    ["tenantId", 128], ["tenant_id", 128],
]);

type Filter = {
    column: string | null;
    state: string;
    search: string;
    tenant: string;
    limit: number;
};

export function parseReportFilter(input: unknown): Filter | { reason: string } {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        return { reason: "invalid_body" };
    }
    const text = new Map<string, string>();
    let limit = 100;
    for (const [key, value] of Object.entries(input)) {
        if (key === "limit") {
            if (typeof value === "number") {
                limit = value;
            } else if (typeof value === "string" && /^[0-9]{1,3}$/.test(value)) {
                limit = Number(value);
            } else {
                return { reason: "invalid_limit" };
            }
            if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
                return { reason: "invalid_limit" };
            }
            continue;
        }
        const max = lengths.get(key);
        if (!max) return { reason: "unsupported_parameter" };
        if (typeof value !== "string" || value.length > max || value.includes("\0")) {
            return { reason: "invalid_value" };
        }
        text.set(key, value.trim());
    }
    // The web form submits both search and q with the same value.
    for (const [key, alias] of [["search", "q"], ["tenantId", "tenant_id"]]) {
        if (text.has(key) && text.has(alias) && text.get(key) !== text.get(alias)) {
            return { reason: "conflicting_aliases" };
        }
    }
    const field = text.get("field") ?? "";
    const column = columns.get(field) ?? null;
    if (field && field.toLowerCase() !== "all" && !column) {
        return { reason: "unsupported_field" };
    }
    return {
        column, limit,
        search: text.get("search") ?? text.get("q") ?? "",
        state: text.get("state") ?? "",
        tenant: text.get("tenantId") ?? text.get("tenant_id") ?? "",
    };
}
