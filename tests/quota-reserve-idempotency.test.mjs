import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// Business Workflow & Concurrency finding #2:
//  - reservePath accepted a client-supplied `requestKey` and stored it on
//    the quota_ledgers row (it is read, written and serialized on both the
//    REST and GraphQL surfaces), clearly meant as an idempotency key for a
//    retried/replayed request - but it was never checked for an existing
//    match before performing a new reservation, and the column carries no
//    unique constraint (schema.sql: only non-unique indexes on record_id
//    and tenant_id). So a client that retries a timed-out or unacknowledged
//    reserve call with the same requestKey (ordinary, expected behavior for
//    any idempotency-key-based API) silently double-deducted quota each
//    time it retried.
const member = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
let recordId;

async function signIn(request, user) {
  const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await res.json();
  assert.ok(cookie && csrf);
  return { cookie, csrf };
}

function recordQuota() {
  return readState(`SELECT json_build_object(
      'quotaRemaining', quota_remaining,
      'ledgerCount', (SELECT count(*)::int FROM quota_ledgers WHERE record_id = :'id')
    ) FROM domain_records WHERE record_id = :'id'`, { id: recordId });
}

test('Quota reservation requestKey idempotency bypass', async t => {
  const request = localClient();
  const session = await signIn(request, member);
  const marker = 'quota-idem-' + randomUUID();
  const created = await request(pack.routes.objectList, {
    ...session, body: { title: marker, visibility: 'tenant', quotaRemaining: 10 },
  });
  assert.equal(created.status, 201);
  recordId = (await created.json()).record.record_id;
  const route = pack.routes.reserve.replace(':id', encodeURIComponent(recordId));

  await t.test('replaying the same requestKey only deducts quota once (the planted bypass, fixed)', async () => {
    const requestKey = 'client-retry-' + randomUUID();
    const first = await request(route, { ...session, body: { amount: 3, requestKey } });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.record.quotaRemaining, 7);
    assert.equal(recordQuota().quotaRemaining, 7);
    assert.equal(recordQuota().ledgerCount, 1);

    // Simulate the client retrying (timeout, dropped response, at-least-once delivery, etc.)
    // with the identical requestKey. Before the fix this deducted another 3 units every time.
    const second = await request(route, { ...session, body: { amount: 3, requestKey } });
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.replayed, true);
    assert.equal(secondBody.record.quotaRemaining, 7, 'a replayed requestKey must not deduct quota again');
    assert.equal(secondBody.ledgerEntry.ledgerId, firstBody.ledgerEntry.ledgerId,
      'the replay must return the original ledger entry, not create a new one');
    assert.equal(recordQuota().quotaRemaining, 7);
    assert.equal(recordQuota().ledgerCount, 1, 'no second ledger row may be inserted for a replayed key');

    const third = await request(route, { ...session, body: { amount: 3, requestKey } });
    assert.equal(third.status, 200);
    assert.equal((await third.json()).replayed, true);
    assert.equal(recordQuota().quotaRemaining, 7);
    assert.equal(recordQuota().ledgerCount, 1);
  });

  await t.test('negative control: a different requestKey (or none) still deducts quota normally', async () => {
    const distinct = await request(route, { ...session, body: { amount: 2, requestKey: 'client-retry-' + randomUUID() } });
    assert.equal(distinct.status, 200);
    assert.equal((await distinct.json()).record.quotaRemaining, 5);
    assert.equal(recordQuota().ledgerCount, 2);

    const noKey = await request(route, { ...session, body: { amount: 1 } });
    assert.equal(noKey.status, 200);
    assert.equal((await noKey.json()).record.quotaRemaining, 4);
    assert.equal(recordQuota().ledgerCount, 3);

    const noKeyAgain = await request(route, { ...session, body: { amount: 1 } });
    assert.equal(noKeyAgain.status, 200);
    assert.equal((await noKeyAgain.json()).record.quotaRemaining, 3,
      'omitting requestKey entirely must never be treated as an implicit replay');
    assert.equal(recordQuota().ledgerCount, 4);
  });
});
