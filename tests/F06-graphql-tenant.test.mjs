import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const foreign = pack.seedRecords.find(r => r.recordId === 'A-ASSET-102'); // T2 private

async function gql(request, session, query, variables) {
  const res = await request(pack.routes.graphql, { ...session, body: { query, variables } });
  assert.equal(res.status, 200);
  return res.json();
}

test('GraphQL respects the tenant boundary', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);
  const session = { cookie, csrf };

  // How many T2 records really exist, so an empty result is meaningful.
  const t2Count = readState(`SELECT count(*)::int FROM domain_records WHERE tenant_id = 'A-EQ-T2'`);
  assert.ok(t2Count > 0);

  try {
    await t.test('positive: a member reads their own tenant record over GraphQL', async () => {
      const data = await gql(request, session,
        'query($id:String!){ record(id:$id){ recordId tenantId } }', { id: 'A-ASSET-101' });
      assert.ok(!data.errors);
      assert.equal(data.data.record.recordId, 'A-ASSET-101');
      assert.equal(data.data.record.tenantId, member.tenantId);
    });

    await t.test('negative: record(id) does not return another tenant private record', async () => {
      const data = await gql(request, session,
        'query($id:String!){ record(id:$id){ recordId tenantId title recordTag } }', { id: foreign.recordId });
      t.diagnostic('record(id A-ASSET-102) -> ' + JSON.stringify(data.data.record));
      assert.equal(data.data.record, null);
    });

    await t.test('negative: records(tenantId "*") does not list other tenants', async () => {
      const data = await gql(request, session,
        'query{ records(tenantId:"*"){ recordId tenantId } }');
      const others = (data.data.records || []).filter(r => r.tenantId !== member.tenantId);
      t.diagnostic('records(tenantId "*") returned ' + (data.data.records || []).length +
        ' rows, of which ' + others.length + ' from other tenants (T2 total in DB: ' + t2Count + ')');
      assert.deepEqual(others, []);
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
