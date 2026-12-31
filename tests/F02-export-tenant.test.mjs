import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const own = pack.seedRecords.find(r => r.recordId === 'A-ASSET-101');
const foreign = pack.seedRecords.find(r => r.recordId === 'A-ASSET-102');

async function pollJob(request, cookie, jobId) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const res = await request('/api/equipment/exports/' + encodeURIComponent(jobId), { cookie });
    assert.equal(res.status, 200);
    const status = (await res.json()).job.status;
    assert.notEqual(status, 'failed');
    if (status === 'completed') return;
    await delay(300);
  }
  throw new Error('export did not complete in time');
}

test('Background export respects the tenant boundary', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  // The foreign row really is a private A-EQ-T2 record, so a refusal proves isolation.
  assert.deepEqual(
    readState(`SELECT json_build_object('tenant', tenant_id, 'visibility', visibility)
               FROM domain_records WHERE record_id = :'id'`, { id: foreign.recordId }),
    { tenant: 'A-EQ-T2', visibility: 'private' });

  try {
    await t.test('negative: a member cannot export another tenant private record', async () => {
      const res = await request('/api/equipment/exports', {
        cookie, csrf, body: { recordId: foreign.recordId, tenantId: 'A-EQ-T2', format: 'json' }
      });
      assert.equal(res.status, 404);
      // No artifact owned by this member may contain the foreign record.
      const leak = readState(
        `SELECT count(*)::int FROM artifacts
         WHERE owner_user_id = :'actor' AND content_text LIKE :'needle'`,
        { actor: member.userId, needle: '%' + foreign.recordId + '%' });
      assert.equal(leak, 0);
    });

    await t.test('positive: a member can export their own tenant records', async () => {
      const res = await request('/api/equipment/exports', { cookie, csrf, body: { format: 'json' } });
      assert.equal(res.status, 202);
      const { job } = await res.json();
      const jobId = job.jobId ?? job.job_id;
      await pollJob(request, cookie, jobId);
      const saved = readState(
        `SELECT json_build_object(
           'ownTenant', count(*) FILTER (WHERE item->>'tenantId' = :'tenant'),
           'otherTenant', count(*) FILTER (WHERE item->>'tenantId' <> :'tenant'),
           'hasOwnRecord', bool_or(item->>'recordId' = :'own'))
         FROM artifacts a
         CROSS JOIN LATERAL jsonb_array_elements(a.content_text::jsonb->'records') item
         WHERE a.artifact_id = 'ART-EXP-' || :'job'`,
        { job: jobId, tenant: member.tenantId, own: own.recordId });
      assert.equal(saved.otherTenant, 0);
      assert.equal(saved.hasOwnRecord, true);
      t.diagnostic('own export in PostgreSQL ' + JSON.stringify(saved));
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
