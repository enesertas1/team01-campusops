-- Aggregate state only. Run against the isolated Team 01 baseline.
BEGIN READ ONLY;
SELECT json_build_object(
  'sessions', (SELECT count(*) FROM sessions),
  'active', (SELECT count(*) FROM sessions WHERE revoked_at IS NULL AND expires_at > now()),
  'revoked', (SELECT count(*) FROM sessions WHERE revoked_at IS NOT NULL),
  'records', (SELECT count(*) FROM domain_records),
  'notes', (SELECT count(*) FROM record_notes),
  'smokeNotes', (SELECT count(*) FROM record_notes WHERE body LIKE 'Smoke verification note (A) %'),
  'quotaMovements', (SELECT count(*) FROM quota_ledgers),
  'transitions', (SELECT count(*) FROM workflow_transitions),
  'completedJobs', (SELECT count(*) FROM async_jobs WHERE status = 'completed'),
  'artifacts', (SELECT count(*) FROM artifacts),
  'auditRows', (SELECT count(*) FROM audit_logs),
  'agentRuns', (SELECT count(*) FROM agent_runs)
);
COMMIT;
