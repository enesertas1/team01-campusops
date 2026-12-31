-- CampusOps PostgreSQL 16 Schema (Idempotent)

CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  isolation_tier TEXT NOT NULL CHECK (isolation_tier IN ('primary', 'secondary')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member', 'operator', 'admin')),
  domain_role_title TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_algo TEXT NOT NULL DEFAULT 'scrypt-v1',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users(tenant_id, role);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS domain_records (
  record_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  state TEXT NOT NULL,
  quota_remaining INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL CHECK (visibility IN ('tenant', 'private')),
  notes TEXT NOT NULL DEFAULT '',
  record_tag TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_domain_records_tenant_state ON domain_records(tenant_id, state);
CREATE INDEX IF NOT EXISTS idx_domain_records_owner ON domain_records(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_domain_records_tag ON domain_records(record_tag);

CREATE TABLE IF NOT EXISTS record_notes (
  note_id BIGSERIAL PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES domain_records(record_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  content_format TEXT NOT NULL DEFAULT 'text/plain',
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_record_notes_record_id ON record_notes(record_id, created_at);
CREATE INDEX IF NOT EXISTS idx_record_notes_tenant_id ON record_notes(tenant_id);

CREATE TABLE IF NOT EXISTS quota_ledgers (
  ledger_id BIGSERIAL PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES domain_records(record_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  quota_unit TEXT NOT NULL,
  reason TEXT NOT NULL,
  request_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quota_ledgers_record_id ON quota_ledgers(record_id, created_at);
CREATE INDEX IF NOT EXISTS idx_quota_ledgers_tenant_id ON quota_ledgers(tenant_id);

CREATE TABLE IF NOT EXISTS workflow_transitions (
  transition_id BIGSERIAL PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES domain_records(record_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  workflow_name TEXT NOT NULL,
  action TEXT NOT NULL,
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  decision_source TEXT NOT NULL DEFAULT 'user',
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_transitions_record_id ON workflow_transitions(record_id, created_at);
CREATE INDEX IF NOT EXISTS idx_workflow_transitions_tenant_id ON workflow_transitions(tenant_id);

CREATE TABLE IF NOT EXISTS async_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  created_by_user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_async_jobs_tenant_status ON async_jobs(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_async_jobs_type ON async_jobs(job_type);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT,
  actor_user_id TEXT,
  actor_role TEXT,
  service_name TEXT NOT NULL DEFAULT 'api',
  event_type TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  status TEXT NOT NULL DEFAULT 'ok',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created ON audit_logs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_event_type ON audit_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_id ON audit_logs(target_id);

CREATE TABLE IF NOT EXISTS agent_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  record_id TEXT REFERENCES domain_records(record_id) ON DELETE SET NULL,
  operation TEXT NOT NULL,
  prompt_input TEXT NOT NULL,
  llm_rule_id TEXT,
  summary_output TEXT,
  proposed_tool TEXT,
  tool_arguments JSONB,
  policy_decision TEXT NOT NULL DEFAULT 'pending',
  execution_result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_tenant_created ON agent_runs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_runs_record_id ON agent_runs(record_id);

CREATE TABLE IF NOT EXISTS marker_registry (
  marker_id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL,
  category TEXT NOT NULL,
  tenant_id TEXT REFERENCES tenants(tenant_id) ON DELETE SET NULL,
  resource_ref TEXT NOT NULL,
  marker_value TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_marker_registry_pack_category ON marker_registry(pack_id, category);
CREATE INDEX IF NOT EXISTS idx_marker_registry_tenant_id ON marker_registry(tenant_id);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  client_secret_hash TEXT NOT NULL,
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_clients_tenant_id ON oauth_clients(tenant_id);

CREATE TABLE IF NOT EXISTS artifacts (
  artifact_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  record_id TEXT REFERENCES domain_records(record_id) ON DELETE SET NULL,
  owner_user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'text/plain',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  content_text TEXT,
  checksum_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_artifacts_tenant_record ON artifacts(tenant_id, record_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_file_name ON artifacts(file_name);

-- Last line of defence for reservations. NOT VALID skips old rows but checks every new write.
ALTER TABLE domain_records DROP CONSTRAINT IF EXISTS domain_records_quota_non_negative;
ALTER TABLE domain_records ADD CONSTRAINT domain_records_quota_non_negative
  CHECK (quota_remaining >= 0) NOT VALID;

-- Use the authenticated principal, or the persisted job creator, for every check.
-- Shared records support collaboration. Only an owner may change visibility.
CREATE OR REPLACE FUNCTION campusops_record_allowed(
  item domain_records, actor_tenant TEXT, actor_id TEXT, action_name TEXT
) RETURNS BOOLEAN LANGUAGE SQL STABLE STRICT AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
    WHERE u.user_id = actor_id AND u.is_active
      AND u.tenant_id = actor_tenant AND u.tenant_id = (item).tenant_id
      AND ((item).owner_user_id = actor_id OR (item).visibility = 'tenant')
      AND CASE action_name
        WHEN 'read' THEN TRUE
        WHEN 'note' THEN TRUE
        WHEN 'internal_note' THEN u.role IN ('operator', 'admin')
        WHEN 'reserve' THEN TRUE
        WHEN 'edit' THEN (item).owner_user_id = actor_id OR u.role IN ('operator', 'admin')
        WHEN 'transition' THEN (item).owner_user_id = actor_id OR u.role IN ('operator', 'admin')
        WHEN 'approve' THEN u.role IN ('operator', 'admin')
        WHEN 'visibility' THEN (item).owner_user_id = actor_id
        ELSE FALSE
      END
  )
$$;

-- A snapshot without a parent row (e.g. a bulk export) is personal to its creator.
CREATE OR REPLACE FUNCTION campusops_artifact_allowed(
  item artifacts, actor_tenant TEXT, actor_id TEXT
) RETURNS BOOLEAN LANGUAGE SQL STABLE STRICT AS $$
  SELECT (item).tenant_id = actor_tenant AND CASE
    WHEN (item).record_id IS NULL THEN (item).owner_user_id = actor_id
    ELSE EXISTS (
      SELECT 1 FROM domain_records r
      WHERE r.record_id = (item).record_id
        AND campusops_record_allowed(r, actor_tenant, actor_id, 'read')
    )
  END
$$;
