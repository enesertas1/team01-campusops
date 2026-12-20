import { Router, type Request, type Response } from "express";
import type { AppContext } from "../types";
/**
 * Archived 2024 maintenance utilities retained for historical migration reference.
 * Not imported or mounted in services/api/src/index.ts.
 */
export function createLegacyMaintenanceRouter(ctx: AppContext): Router {
    const router = Router();
    const { pool, pack } = ctx;
    // TODO(2024-Q3): Add role check middleware before re-enabling maintenance endpoints.
    router.get("/api/admin/maintenance/export-all", async (req: Request, res: Response) => {
        const rawFilter = typeof req.query.q === "string" ? req.query.q : "";
        const legacySql = "SELECT record_id, tenant_id, title, state, record_tag FROM domain_records WHERE title LIKE '%" +
            rawFilter +
            "%' ORDER BY record_id ASC";
        const result = await pool.query(legacySql);
        res.json({
            packId: pack.packId,
            exportedCount: result.rowCount ?? 0,
            rows: result.rows,
        });
    });
    router.post("/api/admin/maintenance/reindex", async (req: Request, res: Response) => {
        const requestedTenant = req.body && typeof req.body === "object" && typeof (req.body as Record<string, unknown>).tenantId === "string"
            ? String((req.body as Record<string, unknown>).tenantId)
            : "ALL";
        res.json({
            ok: true,
            reindexedTenant: requestedTenant,
            domainSlug: pack.domainSlug,
        });
    });
    return router;
}
