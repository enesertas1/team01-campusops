import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// F04: the OAuth authorization-code flow must bind the code to a registered redirect_uri and
// an allowed scope, verify PKCE, and let a code be redeemed only by the client and redirect_uri
// it was issued to. The portal client belongs to tenant A-EQ-T1; the partner client to A-EQ-T2.
const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const authorizePath = `/auth/${pack.domainSlug}/oauth/authorize`;
const callbackPath = pack.routes.oauthCallback;
const base64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// The registered clients are read from PostgreSQL so the test does not hard-code seed values.
const clientRow = id => readState(`SELECT json_build_object(
    'clientId', client_id, 'tenantId', tenant_id,
    'redirectUris', redirect_uris, 'allowedScopes', allowed_scopes)
    FROM oauth_clients WHERE client_id = :'id'`, { id });

test('F04 OAuth authorization-code flow is bound and verified', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);
  const session = { cookie, csrf };

  const portal = clientRow(`campusops-${pack.packId.toLowerCase()}-portal`);
  const partner = clientRow(`campusops-${pack.packId.toLowerCase()}-partner`);
  const redirectUri = portal.redirectUris[0];
  const okScope = portal.allowedScopes[0];
  assert.ok(redirectUri && okScope);

  function pkce() {
    const verifier = base64url(randomBytes(32));
    return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
  }
  async function authorize(body) {
    const res = await request(authorizePath, { ...session, body });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  async function callback(body) {
    const res = await request(callbackPath, { ...session, body });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  // Authoritative readback: the token-exchange audit rows for this user since a cursor.
  const cursor = () => readState('SELECT coalesce(max(audit_id),0) FROM audit_logs');
  const exchange = since => readState(`SELECT coalesce(json_agg(json_build_object(
      'status', status, 'reason', details->>'reason') ORDER BY audit_id), '[]'::json)
    FROM audit_logs WHERE audit_id > :'since' AND event_type = 'auth.oauth_token_exchange'
      AND actor_user_id = :'actor'`, { since, actor: member.userId });

  async function getCode(overrides = {}) {
    const p = pkce();
    const res = await authorize({ clientId: portal.clientId, redirectUri, scope: okScope,
      codeChallenge: p.challenge, codeChallengeMethod: 'S256', ...overrides });
    return { res, verifier: p.verifier };
  }

  await t.test('positive: a correct authorize then callback issues a token', async () => {
    const { res, verifier } = await getCode();
    assert.equal(res.status, 200);
    const code = res.body.code;
    assert.ok(code, 'authorize must return a code');
    const before = cursor();
    const cb = await callback({ code, clientId: portal.clientId, redirectUri, codeVerifier: verifier });
    assert.equal(cb.status, 200);
    assert.ok(cb.body.accessToken, 'a token must be issued');
    assert.deepEqual(exchange(before), [{ status: 'ok', reason: null }]);
  });

  await t.test('negative: an unregistered redirect_uri is refused at authorize', async () => {
    const { res } = await getCode({ redirectUri: redirectUri + '.attacker.example' });
    assert.equal(res.status, 400);
    assert.ok(!res.body.code, 'no code may be issued for an unregistered redirect_uri');
  });

  await t.test('negative: a scope beyond the client allowlist is refused at authorize', async () => {
    const { res } = await getCode({ scope: 'admin:all' });
    assert.equal(res.status, 400);
    assert.ok(!res.body.code);
  });

  await t.test('negative: a wrong PKCE verifier is refused and issues no token', async () => {
    const { res } = await getCode();
    const before = cursor();
    const cb = await callback({ code: res.body.code, clientId: portal.clientId, redirectUri,
      codeVerifier: base64url(randomBytes(32)) });
    assert.equal(cb.status, 400);
    assert.ok(!cb.body.accessToken);
    assert.deepEqual(exchange(before), [{ status: 'denied', reason: 'pkce_verification_failed' }]);
  });

  await t.test('negative: a code cannot be redeemed under a different client_id', async () => {
    const { res, verifier } = await getCode();
    const before = cursor();
    const cb = await callback({ code: res.body.code, clientId: partner.clientId, redirectUri, codeVerifier: verifier });
    assert.equal(cb.status, 400);
    assert.ok(!cb.body.accessToken, 'no token may be issued to a mismatched client');
    assert.deepEqual(exchange(before), [{ status: 'denied', reason: 'client_id_mismatch' }]);
  });

  await t.test('negative: a code cannot be redeemed with a different redirect_uri', async () => {
    const other = portal.redirectUris[1] || redirectUri.replace('127.0.0.1', 'localhost');
    const { res, verifier } = await getCode();
    const before = cursor();
    const cb = await callback({ code: res.body.code, clientId: portal.clientId, redirectUri: other, codeVerifier: verifier });
    assert.equal(cb.status, 400);
    assert.ok(!cb.body.accessToken);
    assert.deepEqual(exchange(before), [{ status: 'denied', reason: 'redirect_uri_mismatch' }]);
  });

  await t.test('negative control: a non-PKCE code still works when client and redirect match', async () => {
    const res = await authorize({ clientId: portal.clientId, redirectUri, scope: okScope });
    assert.equal(res.status, 200);
    const cb = await callback({ code: res.body.code, clientId: portal.clientId, redirectUri });
    assert.equal(cb.status, 200);
    assert.ok(cb.body.accessToken, 'a code issued without PKCE must still be redeemable');
  });
});
