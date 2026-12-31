import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// C2: untrusted Host / cache headers meet a password-reset link (F11) and an OAuth callback (F04).
// The slide asks for three things: the cache header (MISS -> HIT), the modified link host,
// and the OAuth callback check. One signed-in member session drives all of it.
const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const CANONICAL_HOST = '127.0.0.1:8080';
const poisoned = 'attacker.example';
const base64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('C2: host and cache headers against a reset link and an OAuth callback', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  // One shared cache key for this run, so the first GET is a MISS and a second identical GET
  // would be a HIT if the proxy stored the per-user reset response.
  const cb = randomUUID();
  const url = `${pack.routes.recoverLink}?email=${encodeURIComponent(member.email)}&cb=${cb}`;
  const hostOf = body => (body.resetUrl ? new URL(body.resetUrl).host : null);

  // First request carries the poisoned forwarding host; the second is a plain re-request.
  const first = await request(url, { cookie, csrf, headers: { 'x-forwarded-host': poisoned, 'x-forwarded-proto': 'https' } });
  const firstBody = await first.json();
  // A second caller re-requests the same URL without the member cookie. If the proxy stored the
  // per-user reset response, this caller receives the member's token from the shared cache.
  const second = await request(url);
  const secondBody = await second.json();

  t.diagnostic('cache header: first ' + first.headers.get('x-proxy-cache') + ', second ' + second.headers.get('x-proxy-cache'));
  t.diagnostic('link host: first ' + hostOf(firstBody) + ', second ' + hostOf(secondBody) +
    ' | second caller got the same link: ' + Boolean(secondBody.resetUrl && secondBody.resetUrl === firstBody.resetUrl));

  await t.test('the reset link host comes from configuration, not the forwarded header', () => {
    const { host: auditHost } = readState(`SELECT json_build_object('host', details->>'host') FROM audit_logs
      WHERE event_type = 'auth.recover_link' AND status = 'ok' AND target_id = :'email'
      ORDER BY audit_id DESC LIMIT 1`, { email: member.email });
    assert.equal(hostOf(firstBody), CANONICAL_HOST, 'the link host must be the canonical origin');
    assert.equal(auditHost, CANONICAL_HOST);
  });

  await t.test('the shared cache never serves the per-user reset response (MISS then no HIT)', () => {
    assert.equal(second.headers.get('x-proxy-cache') !== 'HIT', true,
      'a second caller received the reset response from the shared cache');
    assert.equal(secondBody.resetUrl, undefined, 'the re-request must not receive another request\'s reset link');
    assert.equal((second.headers.get('cache-control') || '').toLowerCase(), 'no-store');
  });

  // OAuth callback leg (F04): a code must be redeemable only at the redirect it was issued to.
  const authorizePath = `/auth/${pack.domainSlug}/oauth/authorize`;
  const portal = readState(`SELECT json_build_object('clientId', client_id,
      'redirectUris', redirect_uris, 'allowedScopes', allowed_scopes)
      FROM oauth_clients WHERE client_id = :'id'`, { id: `campusops-${pack.packId.toLowerCase()}-portal` });
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());

  await t.test('an OAuth code cannot be redeemed at a different registered redirect', async () => {
    const authorize = await request(authorizePath, { cookie, csrf, body: {
      clientId: portal.clientId, redirectUri: portal.redirectUris[0], scope: portal.allowedScopes[0],
      codeChallenge: challenge, codeChallengeMethod: 'S256',
    } });
    assert.equal(authorize.status, 200);
    const { code } = await authorize.json();
    assert.ok(code);
    const otherRedirect = portal.redirectUris[1] || portal.redirectUris[0].replace('127.0.0.1', 'localhost');
    const before = readState('SELECT coalesce(max(audit_id),0) FROM audit_logs');
    const callback = await request(pack.routes.oauthCallback, { cookie, csrf, body: {
      code, clientId: portal.clientId, redirectUri: otherRedirect, codeVerifier: verifier,
    } });
    const body = await callback.json().catch(() => ({}));
    const exchange = readState(`SELECT coalesce(json_agg(json_build_object('status', status,
        'reason', details->>'reason') ORDER BY audit_id), '[]'::json)
      FROM audit_logs WHERE audit_id > :'since' AND event_type = 'auth.oauth_token_exchange'
        AND actor_user_id = :'actor'`, { since: before, actor: member.userId });
    assert.equal(callback.status, 400);
    assert.ok(!body.accessToken, 'no token may be issued for a mismatched redirect');
    assert.deepEqual(exchange, [{ status: 'denied', reason: 'redirect_uri_mismatch' }]);
  });

  await t.test('positive: recovery, public caching and the correct OAuth flow still work', async () => {
    const own = await request(`${pack.routes.recoverLink}?email=${encodeURIComponent(member.email)}&cb=${randomUUID()}`, { cookie });
    assert.ok((await own.json()).resetUrl, 'the member receives a link');

    const page = await (await request('/')).text();
    const asset = page.match(/(?:src|href)="(\/[^"]+\.(?:js|css|svg))"/)?.[1];
    assert.ok(asset, 'the page references a public file');
    const states = [];
    for (let i = 0; i < 2; i++) states.push((await request(asset + '?cb=' + cb)).headers.get('x-proxy-cache'));
    assert.deepEqual(states, ['MISS', 'HIT'], 'public files are still cached');

    const authorize = await request(authorizePath, { cookie, csrf, body: {
      clientId: portal.clientId, redirectUri: portal.redirectUris[0], scope: portal.allowedScopes[0],
      codeChallenge: challenge, codeChallengeMethod: 'S256',
    } });
    const { code } = await authorize.json();
    const callback = await request(pack.routes.oauthCallback, { cookie, csrf, body: {
      code, clientId: portal.clientId, redirectUri: portal.redirectUris[0], codeVerifier: verifier,
    } });
    assert.equal(callback.status, 200);
    assert.ok((await callback.json()).accessToken);
  });
});
