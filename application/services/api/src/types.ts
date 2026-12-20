import type { Pool } from "pg";
import type Redis from "ioredis";
export interface PackRoutes {
    objectDetail: string;
    objectList: string;
    exports: string;
    sessionPrivate: string;
    oauthCallback: string;
    tokenPrivate: string;
    graphql: string;
    transition: string;
    reserve: string;
    clientView: string;
    recoverLink: string;
    artifacts: string;
    xmlImport: string;
    fetches: string;
    reportFilter: string;
    internalProbe: string;
    agentSummarize: string;
    agentExecute: string;
}
export interface PackTenant {
    tenantId: string;
    slug?: string;
    name: string;
    [key: string]: unknown;
}
export interface PackUser {
    userId: string;
    tenantId: string;
    email: string;
    displayName: string;
    role: string;
    domainRoleTitle?: string;
    localPassword?: string;
    [key: string]: unknown;
}
export type CampusOpsMode = "local";
export interface StudentPackConfig {
    packId: string;
    domainTitle: string;
    domainSlug: string;
    routePrefix: string;
    objectSingular: string;
    objectPlural: string;
    operatorRole: string;
    workflowName: string;
    workflowAction: string;
    quotaUnit: string;
    workerJobName: string;
    previewJobName: string;
    interimState: string;
    terminalState: string;
    httpPortDefault?: number;
    collectorHost?: string;
    tenants: PackTenant[];
    users: PackUser[];
    routes: PackRoutes;
    sbomFixture: Record<string, unknown>;
    runtimeFixtures: Record<string, unknown>;
}
export interface ApiConfig {
    port: number;
    mode: CampusOpsMode;
    campusopsMode: CampusOpsMode;
    canonicalBaseUrl?: string;
    packConfigPath: string;
    databaseUrl: string;
    redisUrl: string;
    internalServiceUrl: string;
    internalServiceToken: string;
    collectorUrl: string;
    fakeLlmUrl: string;
    agentServiceUrl: string;
    jwtSecret: string;
    sessionSecret: string;
}
export interface AuthContext {
    userId: string;
    tenantId: string;
    email: string;
    displayName: string;
    role: string;
    domainRoleTitle: string;
    authType: "session" | "jwt";
    sessionId?: string;
    csrfToken?: string;
    sessionRevoked?: boolean;
}
export interface AppContext {
    config: ApiConfig;
    pack: StudentPackConfig;
    pool: Pool;
    redis: Redis;
}
declare global {
    namespace Express {
        interface Request {
            auth?: AuthContext;
        }
    }
}
