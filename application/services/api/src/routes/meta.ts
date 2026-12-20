import { Router } from "express";
import type { AppContext } from "../types";
export function createMetaRouter(ctx: AppContext): Router {
    const router = Router();
    router.get("/api/meta", (_req, res) => {
        const { pack } = ctx;
        const demoUsers = (pack.users || []).map((user) => {
            const { localPassword: _stripped, ...publicUser } = user;
            return publicUser;
        });
        res.json({
            mode: ctx.config.mode,
            packId: pack.packId,
            domainTitle: pack.domainTitle,
            domainSlug: pack.domainSlug,
            objectSingular: pack.objectSingular,
            objectPlural: pack.objectPlural,
            operatorRole: pack.operatorRole,
            workflowName: pack.workflowName,
            workflowAction: pack.workflowAction,
            quotaUnit: pack.quotaUnit,
            interimState: pack.interimState,
            terminalState: pack.terminalState,
            routes: pack.routes,
            tenants: pack.tenants,
            demoUsers,
            runtimeFixtures: pack.runtimeFixtures || [],
        });
    });
    return router;
}
