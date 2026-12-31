import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// API / OAuth / JWT / GraphQL boundary — this bucket had zero verified findings.
// Three independent bugs in the OAuth authorization-code flow (auth.ts) and one
// in the GraphQL endpoint (routes/graphql.ts):
//
//  - redirect_uri: `matchesPrefix || requestedRedirectUri.length > 0` was always
//    true for any non-empty value, so an unregistered redirect_uri was accepted
//    and echoed back verbatim instead of being checked against the client's
//    allowlisted redirect_uris.
//  - scope: any requester-supplied scope string was accepted verbatim with no
//    check against the client's allowed_scopes.
//  - PKCE: code_verifier was read from the token-exchange request but never
//    compared against the code_challenge captured at /authorize, so PKCE gave
//    no protection against authorization-code interception/replay.
//  - GraphQL introspection: the POST /graphql route has no requireAuth guard
//    (attachAuth only attaches identity, never rejects), and graphql() was
//    called with no validationRules, so `{ __schema { ... } }` dumped the full
//    API schema to any caller, authenticated or not.

const member = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
const CLIENT_ID = `campusops-${pack.packId.toLowerCase()}-portal`;
const ALLOWED_REDIRECT = `http://127.0.0.1:${pack.httpPortDefault}${pack.routes.oauthCallback}`;
const ALLOWED_SCOPE = `read:${pack.objectPlural}`;
const authorizePath = `/auth/${pack.domainSlug}/oauth/authorize`;

async function signIn(request) {
  const res = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await res.json();
  assert.ok(cookie && csrf);
  return { cookie, csrf };
}

function qs(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

function deniedAuthorizeAudit(reason) {
  return readState(`SELECT coalesce(json_agg(details), '[]'::json) FROM (
      SELECT details FROM audit_logs
      WHERE event_type = 'auth.oauth_authorize' AND status = 'denied'
        AND details->>'reason' = :'reason'
      ORDER BY audit_id DESC LIMIT 5
    ) t`, { reason });
}

test('OAuth authorize rejects an unregistered redirect_uri', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const before = deniedAuthorizeAudit('redirect_uri_not_registered').length;
  const res = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: 'https://evil.example/callback',
    scope: ALLOWED_SCOPE,
  })}`, { cookie, csrf });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /not registered/i);
  const after = deniedAuthorizeAudit('redirect_uri_not_registered').length;
  assert.ok(after > before, 'expected a denied audit row for the rejected redirect_uri');
});

test('OAuth authorize accepts a registered redirect_uri (negative control)', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const res = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: ALLOWED_REDIRECT,
    scope: ALLOWED_SCOPE,
  })}`, { cookie, csrf });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.redirectUri, ALLOWED_REDIRECT);
  assert.ok(body.code);
});

test('OAuth authorize rejects a scope outside the client allowlist', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const before = deniedAuthorizeAudit('scope_not_allowed').length;
  const res = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: ALLOWED_REDIRECT,
    scope: 'admin:all',
  })}`, { cookie, csrf });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /exceeds what is allowed/i);
  const after = deniedAuthorizeAudit('scope_not_allowed').length;
  assert.ok(after > before, 'expected a denied audit row for the rejected scope');
});

test('OAuth authorize accepts an allowed scope (negative control)', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const res = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: ALLOWED_REDIRECT,
    scope: ALLOWED_SCOPE,
  })}`, { cookie, csrf });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.scope, ALLOWED_SCOPE);
});

test('OAuth token exchange rejects a PKCE code_verifier that does not match the code_challenge', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const authRes = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: ALLOWED_REDIRECT,
    scope: ALLOWED_SCOPE,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`, { cookie, csrf });
  assert.equal(authRes.status, 200);
  const { code } = await authRes.json();
  const cbRes = await request(pack.routes.oauthCallback, {
    body: { code, client_id: CLIENT_ID, code_verifier: 'this-is-not-the-right-verifier' },
  });
  assert.equal(cbRes.status, 400);
  const cbBody = await cbRes.json();
  assert.match(cbBody.error, /code_verifier/i);
});

test('OAuth token exchange succeeds with the correct PKCE code_verifier (negative control)', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const authRes = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: ALLOWED_REDIRECT,
    scope: ALLOWED_SCOPE,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`, { cookie, csrf });
  assert.equal(authRes.status, 200);
  const { code } = await authRes.json();
  const cbRes = await request(pack.routes.oauthCallback, {
    body: { code, client_id: CLIENT_ID, code_verifier: verifier },
  });
  assert.equal(cbRes.status, 200);
  const cbBody = await cbRes.json();
  assert.ok(cbBody.accessToken);
});

test('OAuth token exchange still works for a non-PKCE authorization code (backward-compat control)', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const authRes = await request(`${authorizePath}?${qs({
    client_id: CLIENT_ID,
    redirect_uri: ALLOWED_REDIRECT,
    scope: ALLOWED_SCOPE,
  })}`, { cookie, csrf });
  assert.equal(authRes.status, 200);
  const { code } = await authRes.json();
  const cbRes = await request(pack.routes.oauthCallback, { body: { code, client_id: CLIENT_ID } });
  assert.equal(cbRes.status, 200);
  const cbBody = await cbRes.json();
  assert.ok(cbBody.accessToken);
});

test('GraphQL introspection is rejected even without authentication', async () => {
  const request = localClient();
  const res = await request('/graphql', { body: { query: '{ __schema { queryType { name } } }' } });
  assert.equal(res.status, 200); // GraphQL reports errors in the body, not the status
  const body = await res.json();
  assert.ok(Array.isArray(body.errors) && body.errors.length > 0, 'expected an introspection error');
  assert.match(body.errors[0].message, /introspection/i);
  assert.equal(body.data, undefined, 'validation failure should short-circuit before execution');
});

test('GraphQL public packInfo query still works unauthenticated (negative control)', async () => {
  const request = localClient();
  const res = await request('/graphql', { body: { query: '{ packInfo { packId domainSlug } }' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.errors, undefined);
  assert.equal(body.data.packInfo.packId, 'A');
});

test('GraphQL authenticated record query still works (negative control)', async () => {
  const request = localClient();
  const { cookie, csrf } = await signIn(request);
  const res = await request('/graphql', {
    cookie, csrf,
    body: { query: '{ records { recordId state } }' },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.errors, undefined);
  assert.ok(Array.isArray(body.data.records));
});
