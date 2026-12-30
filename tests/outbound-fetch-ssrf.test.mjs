import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compose, localClient, pack, readState } from './local.mjs';

// F0x - Outbound Fetcher: POST {fetches} enqueued a worker job that fetched any
// http(s) URL a caller supplied, including internal Docker-network service names
// and private/link-local/metadata-range IP literals. payload.enforceAllowlist was
// computed by the API (getAllowedFetchHosts) and set to false, and the worker
// handler performed no host check of its own at all.
const user = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
const route = pack.routes.fetches;

function cursor() {
  return readState('SELECT coalesce(max(audit_id),0) FROM audit_logs');
}
function denialEvents(since) {
  return readState(`SELECT coalesce(json_agg(json_build_object(
      'event', event_type, 'status', status, 'targetId', target_id,
      'reason', details->>'reason', 'url', details->>'url'
    ) ORDER BY audit_id), '[]'::json)
    FROM audit_logs WHERE audit_id > :'since' AND event_type = 'job.outbound_fetch.create'
      AND tenant_id = :'tenant' AND actor_user_id = :'actor'`,
    { since, tenant: user.tenantId, actor: user.userId });
}
function jobCount() {
  return readState(`SELECT count(*) FROM async_jobs
    WHERE job_type = 'outbound_fetch' AND tenant_id = :'tenant' AND created_by_user_id = :'actor'`,
    { tenant: user.tenantId, actor: user.userId });
}

test('Outbound fetch host policy (API fast-fail, request never reaches the worker)', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);
  const session = { cookie, csrf };

  const targets = [
    ['internal Docker-network service name', 'http://internal-service:3005/directory'],
    ['the collector hostname', 'http://collector.campusops.internal:3006/sink/x'],
    ['loopback', 'http://127.0.0.1:3000/healthz'],
    ['link-local cloud-metadata range', 'http://169.254.169.254/latest/meta-data/'],
    ['RFC1918 private range', 'http://10.0.0.5/'],
    ['a plain external host with nothing allowlisted', 'http://example.test/'],
  ];

  for (const [label, url] of targets) {
    await t.test(label, async () => {
      const before = cursor();
      const jobsBefore = jobCount();
      const res = await request(route, { ...session, body: { url } });
      assert.equal(res.status, 400, `${label}: expected the request to be rejected before any job is queued`);
      const data = await res.json();
      assert.equal(data.code, 'FETCH_HOST_NOT_ALLOWED');
      const audit = denialEvents(before);
      assert.equal(audit.length, 1, 'expected exactly one fresh denial audit event');
      assert.equal(audit[0].status, 'denied');
      assert.equal(audit[0].reason, 'host_not_allowlisted');
      assert.equal(audit[0].url, url);
      // Authoritative readback: no async job was ever created for this attempt, so
      // the worker never had a chance to perform the fetch.
      assert.equal(jobCount().count, jobsBefore.count, 'no outbound_fetch job row should have been inserted');
    });
  }
});

test('Outbound fetch host policy - worker-level allowlist primitives', t => {
  const source = readFileSync(new URL('fixtures/outbound-policy.cjs', import.meta.url), 'utf8');
  const results = JSON.parse(compose('exec', '-T', 'worker', 'node', '-e', source));
  t.diagnostic(JSON.stringify(results));
  assert.ok(results.length > 0);
  for (const row of results) {
    assert.equal(row.actual, row.expected, row.label);
  }
  // Internal/private destinations stay denied even under an operator-set wildcard -
  // this is the specific property that was missing before the fix.
  const wildcardInternal = results.filter(r => r.allowlistRaw === '*' && r.expected === false);
  assert.ok(wildcardInternal.length >= 5, 'expected several wildcard-still-denied internal/private cases');
  // A genuinely external, explicitly allowlisted host is still reachable - the fix
  // is a default-deny allowlist, not a total block of the feature.
  const allowedExternal = results.find(r => r.label === 'explicitly allowlisted external host is allowed');
  assert.equal(allowedExternal.actual, true);
});
