import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack } from './local.mjs';

// Extra hardening (not a numbered case): the POST /graphql route attaches identity but never
// rejects, and graphql() was called with no validationRules, so `{ __schema ... }` returned the
// whole schema to any caller. A validation rule now disables introspection; ordinary queries work.
const member = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
async function signIn(request) {
  const res = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await res.json();
  assert.ok(cookie && csrf);
  return { cookie, csrf };
}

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
  const res = await request('/graphql', { cookie, csrf, body: { query: '{ records { recordId state } }' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.errors, undefined);
  assert.ok(Array.isArray(body.data.records));
});
