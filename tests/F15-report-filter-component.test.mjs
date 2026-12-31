import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const route = pack.routes.reportFilter;

test('Report filter does not run the flagged expression component', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  // Send one request and read the single audit event it creates.
  async function filter(label, body) {
    const since = readState('SELECT coalesce(max(audit_id), 0) FROM audit_logs');
    const res = await request(route, { cookie, csrf, body });
    const data = await res.json();
    const events = readState(`SELECT coalesce(json_agg(json_build_object('event', event_type, 'status', status,
        'expressionEvaluated', details->'expressionEvaluated',
        'component', details->'filterComponent'->>'packageName',
        'version', details->'filterComponent'->>'version',
        'advisory', details->'filterComponent'->>'advisoryStatus')), '[]'::json)
      FROM audit_logs WHERE audit_id > :'since' AND target_type = 'report_filter' AND actor_user_id = :'actor'`,
      { since, actor: member.userId });
    assert.equal(events.length, 1);
    const ids = data.records?.map(r => r.record_id).sort() ?? null;
    t.diagnostic(label + ' | HTTP ' + res.status + ' | records ' + (ids ? ids.length : 'none') +
      ' | PostgreSQL audit ' + JSON.stringify(events[0]));
    return { status: res.status, ids, audit: events[0] };
  }

  try {
    await t.test('positive: structured filters return the matching own-tenant records', async () => {
      const { status, ids } = await filter('structured state filter', { field: 'all', state: pack.interimState });
      const expected = readState(`SELECT json_agg(record_id ORDER BY record_id) FROM domain_records
        WHERE tenant_id = :'tenant' AND state = :'state' AND (visibility = 'tenant' OR owner_user_id = :'actor')`,
        { tenant: member.tenantId, state: pack.interimState, actor: member.userId });
      assert.equal(status, 200);
      assert.deepEqual(ids, [...expected].sort());
    });

    await t.test('control: the structured form refuses a field outside its allowlist', async () => {
      const res = await request(route, { cookie, csrf, body: { field: 'quota_remaining', search: '3' } });
      t.diagnostic('structured field quota_remaining | HTTP ' + res.status);
      assert.equal(res.status, 400);
    });

    await t.test('negative: an expression is not evaluated by the flagged component', async () => {
      const { status, ids, audit } = await filter('expression on quota_remaining',
        { field: 'all', expression: 'quota_remaining == 3' });
      assert.equal(audit.expressionEvaluated, false);
      assert.equal(audit.component, null);
      assert.equal(ids, null);
      assert.equal(status, 400);
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
