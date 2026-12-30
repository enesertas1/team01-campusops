import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');  // the attacker
const admin = pack.users.find(u => u.userId === 'A-EQ-T1-ADMIN');    // the impersonated account

const b64url = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
// An unsigned token: header alg "none", empty signature. The attacker never knows the secret.
function forgeNoneToken(sub) {
  const header = b64url({ alg: 'none', typ: 'JWT' });
  const payload = b64url({ sub, tenantId: admin.tenantId, role: 'admin', email: admin.email });
  return `${header}.${payload}.`;
}

// Count accepted token verifications recorded for the impersonated account.
const acceptedForAdmin = () => readState(
  `SELECT count(*)::int FROM audit_logs
   WHERE event_type = 'auth.token_verify' AND status = 'ok' AND target_id = :'sub'`,
  { sub: admin.userId });

test('Bearer token must have a valid signature', async t => {
  const request = localClient();

  await t.test('positive: a real login token opens the token endpoint as its own user', async () => {
    const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    assert.ok(token);
    const res = await request(pack.routes.tokenPrivate, { token });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.user.userId, member.userId);
    assert.equal(body.user.role, 'member');
    t.diagnostic('Real member token | HTTP 200 | identity ' + body.user.userId + '/' + body.user.role);
  });

  await t.test('negative: a forged alg=none admin token is rejected', async () => {
    const before = acceptedForAdmin();
    const forged = forgeNoneToken(admin.userId);
    const res = await request(pack.routes.tokenPrivate, { token: forged });
    const text = await res.text();
    const after = acceptedForAdmin();
    t.diagnostic('Forged none token | HTTP ' + res.status +
      ' | accepted auth.token_verify rows for admin: ' + before + ' -> ' + after);
    assert.equal(res.status, 401);
    assert.ok(!text.includes(admin.userId), 'The admin identity must not be returned');
    assert.equal(after, before, 'A forged token must not be recorded as an accepted verification');
  });
});
