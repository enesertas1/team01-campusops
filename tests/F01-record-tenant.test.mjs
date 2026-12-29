import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const own = pack.seedRecords.find(r => r.recordId === 'A-ASSET-101');
const foreign = pack.seedRecords.find(r => r.recordId === 'A-ASSET-102');

test('Record detail respects the tenant boundary', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);
  const detail = id => pack.routes.objectDetail.replace(':id', id);
  const stored = id => readState(
    `SELECT json_build_object('tenant', tenant_id, 'visibility', visibility, 'tag', record_tag)
     FROM domain_records WHERE record_id = :'id'`, { id });

  try {
    await t.test('positive: a member reads a record of their own tenant', async () => {
      assert.equal(stored(own.recordId).tenant, member.tenantId);
      const res = await request(detail(own.recordId), { cookie });
      assert.equal(res.status, 200);
      const { record } = await res.json();
      assert.equal(record.record_id, own.recordId);
      assert.equal(record.record_tag, own.recordTag);
    });

    await t.test('negative: a private record of another tenant is not disclosed', async () => {
      // The row must exist, otherwise a 404 would prove nothing.
      assert.deepEqual(stored(foreign.recordId),
        { tenant: 'A-EQ-T2', visibility: 'private', tag: foreign.recordTag });
      const res = await request(detail(foreign.recordId), { cookie });
      const body = await res.text();
      assert.equal(res.status, 404);
      for (const value of [foreign.recordTag, foreign.title, foreign.ownerUserId]) {
        assert.ok(!body.includes(value), 'Foreign record data must not be returned');
      }
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
