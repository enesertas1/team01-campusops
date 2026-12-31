import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');

test('Logout ends the server-side session', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);
  const sessionId = decodeURIComponent(cookie.split('=')[1]);
  // The session ID is only used as a query value and is never printed.
  const row = () => readState(`SELECT json_build_object('user', user_id, 'revoked', revoked_at IS NOT NULL)
    FROM sessions WHERE session_id = :'sid'`, { sid: sessionId });

  await t.test('positive: an active session opens the private profile', async () => {
    const state = row();
    const res = await request(pack.routes.sessionPrivate, { cookie });
    t.diagnostic('Before logout | HTTP ' + res.status + ' | PostgreSQL ' + JSON.stringify(state));
    assert.deepEqual(state, { user: member.userId, revoked: false });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).tenantId, member.tenantId);
  });

  await t.test('negative: the same session is refused after logout', async () => {
    const out = await request('/auth/logout', { cookie, csrf, body: {} });
    assert.equal(out.status, 200);
    const state = row();
    const res = await request(pack.routes.sessionPrivate, { cookie });
    t.diagnostic('After logout | HTTP ' + res.status + ' | PostgreSQL ' + JSON.stringify(state));
    assert.deepEqual(state, { user: member.userId, revoked: true });
    assert.equal(res.status, 401);
  });
});
