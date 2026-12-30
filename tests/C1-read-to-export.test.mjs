import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const own = pack.seedRecords.find(r => r.recordId === 'A-ASSET-101');
const foreign = pack.seedRecords.find(r => r.recordId === 'A-ASSET-102');

// One session reads a record (F01) and then exports the same record (F02).
test('C1: record read followed by a background export', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  // Files owned by this member that contain the given record.
  const copies = record => readState(`SELECT count(*) FROM artifacts a
    WHERE a.owner_user_id = :'actor' AND a.artifact_id LIKE 'ART-EXP-%'
      AND strpos(a.content_text, :'tag') > 0`, { actor: member.userId, tag: record.recordTag });

  async function chain(record, tenantId) {
    const before = copies(record);
    const read = await request(pack.routes.objectDetail.replace(':id', record.recordId), { cookie });
    const disclosed = (await read.text()).includes(record.recordTag);
    const queued = await request(pack.routes.exports, {
      cookie, csrf, body: { recordId: record.recordId, tenantId, format: 'json' }
    });
    if (queued.status === 202) {
      const { job } = await queued.json();
      const id = job.jobId ?? job.job_id;
      const deadline = Date.now() + 15000;
      let status = '';
      while (status !== 'completed' && Date.now() < deadline) {
        const poll = await request(pack.routes.exports + '/' + encodeURIComponent(id), { cookie });
        status = (await poll.json()).job.status;
        assert.notEqual(status, 'failed');
        if (status !== 'completed') await delay(300);
      }
      assert.equal(status, 'completed');
    }
    const result = { read: read.status, disclosed, export: queued.status, newCopies: copies(record) - before };
    t.diagnostic(record.recordId + ' (' + record.tenantId + ') | ' + JSON.stringify(result));
    return result;
  }

  try {
    await t.test('positive: the chain works for a record of the same tenant', async () => {
      assert.deepEqual(await chain(own, member.tenantId), { read: 200, disclosed: true, export: 202, newCopies: 1 });
    });

    await t.test('negative: the chain stops at both steps for another tenant', async () => {
      assert.deepEqual(readState(`SELECT json_build_object('tenant', tenant_id, 'visibility', visibility)
        FROM domain_records WHERE record_id = :'id'`, { id: foreign.recordId }),
        { tenant: 'A-EQ-T2', visibility: 'private' });
      assert.deepEqual(await chain(foreign, foreign.tenantId), { read: 404, disclosed: false, export: 404, newCopies: 0 });
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
