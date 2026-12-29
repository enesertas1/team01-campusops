import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

const user = pack.users.find(u => u.role === 'member' && u.tenantId === 'A-EQ-T1');
const record = pack.seedRecords.find(r => r.ownerUserId === user.userId && r.tenantId === user.tenantId);
const path = pack.routes.objectDetail.replace(':id', encodeURIComponent(record.recordId));
const marker = 'Team01 regression ' + randomUUID();

function state() {
  return readState(`SELECT json_build_object(
    'active', (SELECT count(*) FROM sessions WHERE user_id = :'actor'
      AND tenant_id = :'tenant' AND revoked_at IS NULL AND expires_at > now()),
    'notes', (SELECT count(*) FROM record_notes WHERE body = :'marker'),
    'owned', (SELECT count(*) FROM record_notes WHERE body = :'marker'
      AND author_user_id = :'actor' AND tenant_id = :'tenant' AND record_id = :'record')
  )`, { actor: user.userId, tenant: user.tenantId, marker, record: record.recordId });
}

test('Team 01 member session and note persistence', async t => {
  const request = localClient();
  const health = await (await request('/proxy/healthz')).json();
  assert.equal(health.packId, pack.packId);
  assert.equal(health.domainSlug, pack.domainSlug);
  const before = state();
  assert.equal(before.notes, 0);
  await t.test('anonymous note is rejected and leaves no row', async () => {
    const r = await request(path + '/notes', { body: { body: marker } });
    assert.equal(r.status, 401);
    assert.deepEqual(state(), before);
    t.diagnostic('PostgreSQL: 0 rows with the test marker before and after the request.');
  });

  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf, 'Missing session cookie or CSRF token');
  try {
    await t.test('login creates one active session for this tenant', async () => {
      const me = await (await request('/auth/me', { cookie })).json();
      assert.equal(me.user.tenantId, user.tenantId);
      assert.equal(me.user.email, user.email);
      assert.equal(state().active, before.active + 1);
      t.diagnostic('PostgreSQL: active sessions ' + before.active + ' -> ' + (before.active + 1));
    });
    await t.test('member note persists once on the owned record', async () => {
      const r = await request(path + '/notes', { cookie, csrf, body: { body: marker } });
      assert.equal(r.status, 201);
      const saved = state();
      assert.equal(saved.notes, 1);
      assert.equal(saved.owned, 1);
      t.diagnostic('PostgreSQL: 1 matching row with expected author, tenant and record.');
    });
  } finally {
    const logout = await request('/auth/logout', { cookie, csrf, body: {} });
    assert.equal(logout.status, 200);
  }
  await t.test('logout ends the session and preserves the note', async () => {
    const me = await (await request('/auth/me', { cookie })).json();
    assert.equal(me.authenticated, false);
    assert.deepEqual(state(), { active: before.active, notes: 1, owned: 1 });
    t.diagnostic('PostgreSQL: active sessions back to ' + before.active + ', 1 note retained.');
  });
});
