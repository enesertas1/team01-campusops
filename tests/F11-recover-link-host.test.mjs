import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

// F11: the password-recovery link is a security-critical URL. Its host must come from the server's
// configured canonical origin, not from a request header (X-Forwarded-Host), and the response must
// not be cached. The caller here requests a link for their own account.
const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const CANONICAL_HOST = '127.0.0.1:8080';
const poisoned = 'attacker.example';

test('F11 recovery link uses the canonical host and is not cached', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  // Request the caller's own recovery link while injecting a poisoned forwarding host.
  const res = await request(pack.routes.recoverLink + '?email=' + encodeURIComponent(member.email), {
    cookie, csrf, headers: { 'x-forwarded-host': poisoned, 'x-forwarded-proto': 'https' },
  });
  assert.equal(res.status, 200);
  const body = await res.json();

  await t.test('the reset link host comes from configuration, not the forwarded header', () => {
    assert.ok(body.resetUrl, 'a reset link is returned');
    const url = new URL(body.resetUrl);
    assert.ok(!body.resetUrl.includes(poisoned), 'the poisoned host must not appear in the link');
    assert.equal(url.host, CANONICAL_HOST, 'the link host must be the configured canonical origin');
    // Authoritative readback: the audit row records the canonical host, not the poisoned one.
    const audit = readState(`SELECT to_json(details->>'host') FROM audit_logs
      WHERE event_type = 'auth.recover_link' AND status = 'ok' AND target_id = :'email'
      ORDER BY audit_id DESC LIMIT 1`, { email: member.email });
    assert.equal(audit, CANONICAL_HOST);
  });

  await t.test('the recovery response is not cached', () => {
    assert.equal((res.headers.get('cache-control') || '').toLowerCase(), 'no-store');
  });

  await t.test('a signed-out request is accepted but returns no link', async () => {
    const answers = [];
    for (const email of [member.email, 'nobody@equipment.campusops.local']) {
      const answer = await request(pack.routes.recoverLink, { body: { email } });
      assert.equal(answer.status, 200);
      answers.push(await answer.json());
    }
    assert.ok(answers.every(a => !('resetUrl' in a)), 'a signed-out caller received a recovery link');
    assert.deepEqual(answers[0], answers[1], 'the answer must not reveal whether the account exists');
  });

  await t.test('an admin may name an account of the own tenant only', async () => {
    const admin = pack.users.find(u => u.userId === 'A-EQ-T1-ADMIN');
    const other = pack.users.find(u => u.userId === 'A-EQ-T2-MEMBER');
    const adminLogin = await request('/auth/login', { body: { email: admin.email, password: admin.localPassword } });
    const adminCookie = adminLogin.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken } = await adminLogin.json();
    const ask = email => request(pack.routes.recoverLink, { cookie: adminCookie, csrf: csrfToken, body: { email } });
    assert.equal((await ask(member.email)).status, 200);
    const refused = await ask(other.email);
    assert.equal(refused.status, 403);
    assert.ok(!('resetUrl' in await refused.json()), 'a link for another tenant was returned');
  });
});
