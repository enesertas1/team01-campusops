export interface PackTenant {
    tenantId: string;
    displayName: string;
    code: string;
    isolationTier: string;
}
export interface PackDemoUser {
    userId: string;
    email: string;
    displayName: string;
    role: string;
    domainRoleTitle: string;
    tenantId: string;
}
export interface PackRuntimeFixture {
    fixtureId: string;
    title?: string;
    relativePath: string;
    kind?: string;
    content: string;
}
export interface PackMeta {
    packId: string;
    mode?: string;
    domainTitle: string;
    domainSlug: string;
    objectSingular: string;
    objectPlural: string;
    operatorRole: string;
    workflowName: string;
    workflowAction: string;
    quotaUnit: string;
    interimState: string;
    terminalState: string;
    routes: Record<string, string>;
    tenants: PackTenant[];
    demoUsers: PackDemoUser[];
    runtimeFixtures?: PackRuntimeFixture[];
}
export interface AuthUser {
    userId: string;
    email: string;
    displayName: string;
    role: string;
    tenantId: string;
    domainRoleTitle?: string;
}
export interface AuthState {
    authenticated: boolean;
    user?: AuthUser;
    csrfToken?: string;
    token?: string;
}
export interface DomainRecord {
    record_id: string;
    canTransition?: boolean;
    nextStates?: string[];
    canUseInternalNotes?: boolean;
    tenant_id: string;
    owner_user_id: string;
    title: string;
    summary: string;
    state: string;
    quota_remaining: number;
    visibility: string;
    notes: string;
    record_tag?: string;
    metadata?: Record<string, unknown>;
    created_at?: string;
    updated_at?: string;
}
export interface RecordNote {
    note_id: number;
    record_id: string;
    tenant_id: string;
    author_user_id: string;
    body: string;
    content_format?: string;
    is_internal?: boolean;
    created_at: string;
}
export interface WorkflowTransition {
    transition_id: number | string;
    record_id: string;
    tenant_id: string;
    actor_user_id?: string;
    from_state: string;
    to_state: string;
    reason?: string;
    metadata?: Record<string, unknown>;
    created_at: string;
}
export interface QuotaLedgerEntry {
    ledger_id: number | string;
    record_id: string;
    tenant_id: string;
    actor_user_id?: string;
    delta: number;
    balance_after?: number;
    idempotency_key?: string;
    reason?: string;
    created_at: string;
}
export interface ArtifactItem {
    artifact_id: string;
    record_id?: string | null;
    tenant_id: string;
    uploader_user_id?: string;
    filename: string;
    stored_path?: string;
    mime_type?: string;
    size_bytes?: number;
    sha256?: string;
    download_url?: string;
    created_at?: string;
}
export interface AsyncJobItem {
    job_id: string;
    tenant_id: string;
    created_by_user_id?: string;
    job_type: string;
    status: string;
    target_url?: string;
    record_id?: string | null;
    payload?: Record<string, unknown>;
    result?: Record<string, unknown> | string | null;
    error_message?: string | null;
    attempts?: number;
    created_at?: string;
    updated_at?: string;
}
export interface AgentRunItem {
    run_id: string;
    tenant_id: string;
    user_id?: string;
    record_id?: string | null;
    prompt: string;
    response?: string;
    status: string;
    tool_calls?: Array<Record<string, unknown>>;
    citations?: Array<Record<string, unknown> | string>;
    metadata?: Record<string, unknown>;
    created_at?: string;
    updated_at?: string;
}
