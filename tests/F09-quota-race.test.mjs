import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const custodian = pack.users.find(u => u.userId === 'A-EQ-T1-CUSTODIAN');

test('Concurrent reservations never exceed the remaining quota', async t => {
  const request = localClient();
  const sessions = [];
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken: csrf } = await res.json();
    assert.ok(cookie && csrf);
    sessions.push({ cookie, csrf });
    return sessions.at(-1);
  }
  const dbState = id => readState(`SELECT json_build_object(
    'quota', r.quota_remaining,
    'ledgerRows', (SELECT count(*) FROM quota_ledgers l WHERE l.record_id = r.record_id),
    'reserved', (SELECT coalesce(-sum(delta), 0) FROM quota_ledgers l WHERE l.record_id = r.record_id))
    FROM domain_records r WHERE r.record_id = :'id'`, { id });
  // Each check uses its own new shared record.
  async function newRecord(session, quota) {
    const res = await request(pack.routes.objectList, {
      ...session, body: { title: 'F09 test ' + randomUUID(), visibility: 'tenant', quotaRemaining: quota }
    });
    assert.equal(res.status, 201);
    const id = (await res.json()).record.record_id;
    assert.deepEqual(dbState(id), { quota, ledgerRows: 0, reserved: 0 });
    return id;
  }
  const reserve = async (session, id) => (await request(
    pack.routes.reserve.replace(':id', encodeURIComponent(id)), { ...session, body: { amount: 1 } })).status;
  const report = (label, statuses, state) =>
    t.diagnostic(label + ' | HTTP ' + statuses.join(', ') + ' | PostgreSQL ' + JSON.stringify(state));

  try {
    const asMember = await signIn(member);
    const asCustodian = await signIn(custodian);

    await t.test('positive: one reservation uses the last unit and the next one is refused', async () => {
      const id = await newRecord(asMember, 1);
      const statuses = [await reserve(asMember, id), await reserve(asCustodian, id)];
      const state = dbState(id);
      report('sequential, quota 1, 2 requests', statuses, state);
      assert.deepEqual(statuses, [200, 409]);
      assert.deepEqual(state, { quota: 0, ledgerRows: 1, reserved: 1 });
    });

    await t.test('negative: two users cannot both reserve the last unit in parallel', async () => {
      const id = await newRecord(asMember, 1);
      const statuses = (await Promise.all([reserve(asMember, id), reserve(asCustodian, id)])).sort();
      const state = dbState(id);
      report('parallel, quota 1, 2 requests', statuses, state);
      assert.deepEqual(state, { quota: 0, ledgerRows: 1, reserved: 1 });
      assert.deepEqual(statuses, [200, 409]);
    });

    await t.test('negative: eight parallel requests cannot reserve more than three units', async () => {
      const id = await newRecord(asMember, 3);
      const statuses = (await Promise.all(Array.from({ length: 8 }, () => reserve(asMember, id)))).sort();
      const state = dbState(id);
      report('parallel, quota 3, 8 requests', statuses, state);
      assert.deepEqual(state, { quota: 0, ledgerRows: 3, reserved: 3 });
      assert.deepEqual(statuses, [200, 200, 200, 409, 409, 409, 409, 409]);
    });

    await t.test('guard: PostgreSQL has a non-negative quota constraint', () => {
      const constraints = readState(`SELECT coalesce(json_agg(pg_get_constraintdef(oid)), '[]'::json)
        FROM pg_constraint WHERE conrelid = 'domain_records'::regclass
          AND contype = 'c' AND conname = 'domain_records_quota_non_negative'`);
      t.diagnostic('quota constraint | ' + (constraints.join(', ') || 'none'));
      assert.equal(constraints.length, 1);
    });
  } finally {
    for (const session of sessions) await request('/auth/logout', { ...session, body: {} });
  }
});
