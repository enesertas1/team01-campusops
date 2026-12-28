// Executed in the local API image by identity.test.mjs. The temporary tables
// exist for a single transaction. No seeded account or session is modified.
const { Client } = require('pg');
const { attachAuth, requireAuth } = require('./dist/auth');
const assert = require('node:assert/strict');

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(`
      BEGIN;
      CREATE TEMP TABLE users (LIKE public.users INCLUDING DEFAULTS) ON COMMIT DROP;
      CREATE TEMP TABLE sessions (LIKE public.sessions INCLUDING DEFAULTS) ON COMMIT DROP;
      SET LOCAL search_path = pg_temp, pg_catalog;
      INSERT INTO pg_temp.users
        (user_id, tenant_id, email, display_name, role, domain_role_title, password_hash)
        VALUES ('unit-user','unit-A','member@example.invalid','Test','member','Member','unused');
      INSERT INTO pg_temp.sessions
        (session_id, user_id, tenant_id, role, csrf_token, expires_at)
        VALUES ('unit-session','unit-user','unit-A','member','unused',now()+interval '1 hour');
    `);
    const attach = attachAuth({ pool: client });
    const results = [];
    const scenarios = [
      ['current membership', '', true],
      ['account disabled', 'UPDATE pg_temp.users SET is_active = FALSE', false],
      ['role changed', "UPDATE pg_temp.users SET role = 'operator'", false],
      ['tenant changed', "UPDATE pg_temp.users SET tenant_id = 'unit-B'", false],
      ['expired', 'UPDATE pg_temp.sessions SET expires_at = now()', false],
      ['revoked', 'UPDATE pg_temp.sessions SET revoked_at = now()', false],
    ];
    for (const [label, change, allowed] of scenarios) {
      await client.query('SAVEPOINT scenario');
      if (change) await client.query(change);
      const req = { headers: {}, cookies: { campusops_session: 'unit-session' } };
      let completed = false;
      await attach(req, {}, err => { if (err) throw err; completed = true; });
      assert.ok(completed);
      let decision;
      const res = { status(code) { decision = code; return this; }, json() {} };
      requireAuth(req, res, () => { decision = 'allow'; });
      assert.equal(decision, allowed ? 'allow' : 401, label);
      if (allowed) {
        assert.equal(req.auth.role, 'member');
        assert.equal(req.auth.tenantId, 'unit-A');
      } else {
        assert.ok(!req.auth);
      }
      // Read the stored scenario before rolling back, independently of the middleware result.
      const { rows: [state] } = await client.query(`
        SELECT u.is_active AS active, u.role = s.role AS role_match,
          u.tenant_id = s.tenant_id AS tenant_match, s.expires_at > now() AS unexpired,
          s.revoked_at IS NULL AS unrevoked
        FROM pg_temp.sessions s JOIN pg_temp.users u USING (user_id)
        WHERE s.session_id = 'unit-session'`);
      assert.ok(state);
      results.push({ label, decision, state, authenticated: Boolean(req.auth) });
      await client.query('ROLLBACK TO SAVEPOINT scenario');
    }
    console.log(JSON.stringify(results));
  } finally {
    try { await client.query('ROLLBACK'); } finally { await client.end(); }
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
