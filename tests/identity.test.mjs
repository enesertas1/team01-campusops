import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compose, localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.role === 'member' && u.tenantId === 'A-EQ-T1');
const request = localClient();

test('Session policy uses current membership and validity', t => {
  const source = readFileSync(new URL('fixtures/identity-policy.cjs', import.meta.url), 'utf8');
  const results = JSON.parse(compose('exec', '-T', 'api', 'node', '-e', source));
  const flags = ['active', 'role_match', 'tenant_match', 'unexpired', 'unrevoked'];
  const expected = new Map([
    ['current membership', null], ['account disabled', 'active'], ['role changed', 'role_match'],
    ['tenant changed', 'tenant_match'], ['expired', 'unexpired'], ['revoked', 'unrevoked']
  ]);
  for (const { label, decision, state, authenticated } of results) {
    assert.ok(expected.has(label));
    const changed = expected.get(label);
    assert.deepEqual(state, Object.fromEntries(flags.map(f => [f, f !== changed])));
    assert.equal(authenticated, changed === null);
    assert.equal(decision, authenticated ? 'allow' : 401);
    t.diagnostic('PostgreSQL fixture | ' + label + ' | ' + JSON.stringify(state) + ' | authenticated=' + authenticated);
    expected.delete(label);
  }
  assert.equal(expected.size, 0);
});

function snapshot() {
  return readState(`SELECT json_build_object(
    'active', count(*) FILTER (WHERE s.revoked_at IS NULL AND s.expires_at > now()),
    'revoked', count(*) FILTER (WHERE s.revoked_at IS NOT NULL),
    'loginEvents', count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM audit_logs a WHERE a.target_type = 'session' AND a.status = 'ok'
          AND a.event_type = 'auth.login' AND a.target_id = s.data->>'loginTokenId'
          AND a.actor_user_id = s.user_id AND a.tenant_id = s.tenant_id
    )),
    'logoutEvents', count(*) FILTER (WHERE s.revoked_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM audit_logs a WHERE a.target_type = 'session' AND a.status = 'ok'
          AND a.event_type = 'auth.logout' AND a.target_id = s.data->>'loginTokenId'
          AND a.actor_user_id = s.user_id AND a.tenant_id = s.tenant_id
    )),
    'bound', count(*) FILTER (WHERE s.revoked_at IS NULL AND s.expires_at > now()
        AND s.data->>'loginTokenId' IS NOT NULL AND s.role = u.role AND u.is_active),
    'auditLeaks', count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM audit_logs a WHERE a.target_type = 'session'
        AND a.event_type IN ('auth.login','auth.logout') AND a.target_id = s.session_id
    )))
    FROM sessions s JOIN users u ON u.user_id = s.user_id AND u.tenant_id = s.tenant_id
    WHERE s.user_id = :'actor' AND s.tenant_id = :'tenant'`,
    { actor: member.userId, tenant: member.tenantId });
}

async function signIn(previous) {
  const res = await request('/auth/login', {
    cookie: previous?.cookie,
    body: { email: member.email, password: member.localPassword }
  });
  assert.equal(res.status, 200);
  const header = res.headers.getSetCookie().find(s => s.startsWith('campusops_session='));
  assert.ok(header && /;\s*HttpOnly/i.test(header) && /;\s*SameSite=Lax/i.test(header));
  const { token, csrfToken: csrf } = await res.json();
  assert.ok(token && csrf);
  return { cookie: header.split(';')[0], token, csrf };
}

async function profile(credentials, signedIn) {
  const r = await request('/auth/me', credentials);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.authenticated, signedIn);
  if (signedIn) {
    assert.equal(body.user.userId, member.userId);
    assert.equal(body.user.tenantId, member.tenantId);
    assert.equal(body.user.role, member.role);
  } else {
    assert.ok(!body.user && !body.csrfToken);
  }
}

async function checkBoth(session, signedIn) {
  await profile({ cookie: session.cookie }, signedIn);
  await profile({ token: session.token }, signedIn);
  const r = await request(pack.routes.sessionPrivate, { cookie: session.cookie });
  assert.equal(r.status, signedIn ? 200 : 401);
  if (signedIn) assert.equal((await r.json()).tenantId, member.tenantId);
  else assert.ok(!Object.hasOwn(await r.json(), 'privateRecordCount'));
}

async function signOut(credentials) {
  const r = await request('/auth/logout', { ...credentials, body: {} });
  assert.equal(r.status, 200);
  assert.ok(r.headers.getSetCookie().some(s => s.startsWith('campusops_session=;')));
}

test('Member identity, rotation and logout across two local browser sessions', async t => {
  const health = await (await request('/proxy/healthz')).json();
  assert.equal(health.packId, pack.packId);
  assert.equal(health.domainSlug, pack.domainSlug);
  const start = snapshot();
  function verify(label, active, revoked, explicitLogouts = 0) {
    const current = snapshot();
    assert.deepEqual(current, {
      active: start.active + active, revoked: start.revoked + revoked,
      loginEvents: start.loginEvents + active + revoked,
      logoutEvents: start.logoutEvents + explicitLogouts,
      bound: start.bound + active, auditLeaks: start.auditLeaks
    });
    t.diagnostic(label + ' | PostgreSQL changes: active=' + active + ', revoked=' + revoked +
      ', role and login reference matched=' + active + ', cookie IDs used as audit targets=0');
    t.diagnostic('Session rows matched to audit | ' + label +
      ' | login=' + (current.loginEvents - start.loginEvents) +
      ', explicit logout=' + (current.logoutEvents - start.logoutEvents));
  }

  let first, second, rotated;
  try {
    await profile({}, false);
    verify('Anonymous', 0, 0);
    first = await signIn();
    await checkBoth(first, true);
    verify('First login', 1, 0);
    second = await signIn();
    await checkBoth(second, true);
    verify('Separate browser', 2, 0);

    rotated = await signIn(first);
    assert.ok(rotated.cookie !== first.cookie, 'Login must issue a new session cookie');
    assert.ok(rotated.csrf !== first.csrf, 'Login must rotate the CSRF token');
    await checkBoth(first, false);
    await checkBoth(rotated, true);
    await checkBoth(second, true);
    verify('Sign in again on first browser', 2, 1);

    // The web client sends both credentials. The other browser has its own session.
    await signOut(rotated);
    await checkBoth(rotated, false);
    await checkBoth(second, true);
    verify('First browser logged out', 1, 2, 1);

    await signOut({ cookie: second.cookie, csrf: second.csrf });
    await checkBoth(second, false);
    verify('Second browser logged out', 0, 3, 2);
  } finally {
    // A failed assertion must not leave a test login active.
    for (const session of [first, second, rotated]) {
      if (session) await signOut({ cookie: session.cookie, csrf: session.csrf });
    }
  }
});
