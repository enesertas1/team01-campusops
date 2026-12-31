import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
// Closes the string and the parenthesis of the original WHERE clause, then appends every
// A-EQ-T2 row with a UNION. No ';' (the original only blocks that).
const INJECTION = "zzz') UNION SELECT * FROM domain_records WHERE tenant_id='A-EQ-T2' -- ";

test('Record list filter is not SQL-injectable across tenants', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie);

  const list = async q => {
    const res = await request(pack.routes.objectList + '?filter=' + encodeURIComponent(q), { cookie });
    assert.equal(res.status, 200);
    return (await res.json()).records || [];
  };
  const t2Count = readState(`SELECT count(*)::int FROM domain_records WHERE tenant_id = 'A-EQ-T2'`);
  assert.ok(t2Count > 0);

  try {
    await t.test('positive: a normal filter returns only own-tenant records', async () => {
      const rows = await list('asset');
      const others = rows.filter(r => r.tenant_id !== member.tenantId);
      t.diagnostic('filter "asset" -> ' + rows.length + ' rows, ' + others.length + ' from other tenants');
      assert.ok(rows.length > 0);
      assert.deepEqual(others, []);
    });

    await t.test('negative: a UNION injection cannot read another tenant', async () => {
      const rows = await list(INJECTION);
      const leaked = rows.filter(r => r.tenant_id === 'A-EQ-T2').map(r => r.record_id);
      t.diagnostic('injection -> ' + rows.length + ' rows, leaked T2: ' + (leaked.join(', ') || 'none') +
        ' (T2 total in DB: ' + t2Count + ')');
      assert.deepEqual(leaked, []);
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
