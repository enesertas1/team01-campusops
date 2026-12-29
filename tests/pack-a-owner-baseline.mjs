// Positive owner workflow on the isolated Team 01 ZIP. Only the test record is counted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const pack = JSON.parse(readFileSync('pack.student.json', 'utf8'));
assert.equal(pack.packId, 'A');
assert.equal(pack.domainSlug, 'equipment');
const project = 'campusops-team01-before';
assert.equal(process.env.COMPOSE_PROJECT_NAME, project);
assert.equal(process.env.CAMPUSOPS_PORT, '18081');
const compose = (args, input) => execFileSync('docker', ['compose', '-p', project, ...args],
  { input, encoding: 'utf8', timeout: 20000 }).trim();
assert.equal(compose(['port', 'proxy', '8080']), '127.0.0.1:18081');
const origin = 'http://127.0.0.1:18081';
const owner = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'operator');
const title = 'Team01 owner control ' + randomUUID();

let cookie, csrf;
async function request(path, method, body, status) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const res = await fetch(url, { method, body: JSON.stringify(body), redirect: 'error',
    headers: { 'content-type': 'application/json', ...(cookie && { cookie, 'x-csrf-token': csrf }) },
    signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, status, method + ' ' + path);
  return res;
}
const login = await request('/auth/login', 'POST', { email: owner.email, password: owner.localPassword }, 200);
cookie = login.headers.getSetCookie().find(v => v.startsWith('campusops_session='))?.split(';')[0];
csrf = (await login.json()).csrfToken;
assert.ok(cookie && csrf);
try {
  const created = await request(pack.routes.objectList, 'POST', { title, visibility: 'tenant', quotaRemaining: 2 }, 201);
  const { record } = await created.json();
  assert.equal(record.owner_user_id, owner.userId);
  assert.equal(record.title, title);
  const id = record.record_id;
  assert.ok(id);
  const detail = pack.routes.objectDetail.replace(':id', encodeURIComponent(id));
  const jobs = new Set();
  for (const visibility of ['tenant', 'private', 'tenant']) {
    if (jobs.size) await request(detail, 'PATCH', { visibility }, 200);
    const queued = await request(pack.routes.exports, 'POST', { format: 'json' }, 202);
    const { job } = await queued.json();
    const jobId = job.jobId ?? job.job_id;
    assert.ok(jobId && !jobs.has(jobId));
    jobs.add(jobId);
    const deadline = Date.now() + 15000;
    let complete = false;
    while (Date.now() < deadline) {
      const poll = await request(pack.routes.exports + '/' + encodeURIComponent(jobId), 'GET', undefined, 200);
      const status = (await poll.json()).job.status;
      assert.notEqual(status, 'failed');
      if (status === 'completed') { complete = true; break; }
      await delay(250);
    }
    assert.ok(complete);
    const snapshot = JSON.parse(compose(['exec', '-T', 'postgres', 'psql', '-XAtq', '-U', 'campusops',
      '-d', 'campusops', '-v', 'ON_ERROR_STOP=1', '-v', 'id=' + id, '-v', 'job=' + jobId,
      '-v', 'actor=' + owner.userId, '-v', 'tenant=' + owner.tenantId, '-v', 'title=' + title],
      `BEGIN READ ONLY;
      SELECT json_build_object('visibility', r.visibility, 'completed', j.status='completed',
        'ownRecordMatches', (SELECT count(*) FROM jsonb_array_elements(a.content_text::jsonb->'records') x
          WHERE x->>'recordId'=r.record_id AND x->>'title'=r.title))
      FROM domain_records r JOIN async_jobs j ON j.created_by_user_id=r.owner_user_id
        AND j.tenant_id=r.tenant_id AND j.job_id=:'job'
      JOIN artifacts a ON a.owner_user_id=r.owner_user_id AND a.tenant_id=r.tenant_id
        AND a.artifact_id='ART-EXP-' || j.job_id
      WHERE r.record_id=:'id' AND r.tenant_id=:'tenant' AND r.owner_user_id=:'actor' AND r.title=:'title';
      COMMIT;`));
    console.log('PostgreSQL owner export', jobs.size, JSON.stringify(snapshot));
    assert.deepEqual(snapshot, { visibility, completed: true, ownRecordMatches: 1 });
  }
} finally {
  await request('/auth/logout', 'POST', {}, 200);
}
console.log('PASS | operator-owned record | three fresh owner exports | signed out');
