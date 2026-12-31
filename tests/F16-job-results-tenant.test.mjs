import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

// F16: job results hold the answers of the worker, such as a service status.
// A tenant admin may read the jobs of the own tenant only.
const admin = pack.users.find(u => u.userId === 'A-EQ-T1-ADMIN');
const members = ['A-EQ-T1-MEMBER', 'A-EQ-T2-MEMBER'].map(id => pack.users.find(u => u.userId === id));

test('F16 a tenant admin reads job results of the own tenant only', async t => {
  const request = localClient();
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
    return { cookie, csrf: (await res.json()).csrfToken };
  }
  const jobs = [];
  for (const user of members) {
    const res = await request(pack.routes.internalProbe, { ...await signIn(user), body: {} });
    assert.equal(res.status, 202);
    jobs.push((await res.json()).job.jobId);
  }
  const [ownJob, foreignJob] = jobs;
  assert.deepEqual(jobs.map(job => readState(`SELECT to_json(tenant_id) FROM async_jobs WHERE job_id = :'job'`, { job })),
    ['A-EQ-T1', 'A-EQ-T2']);
  const { cookie } = await signIn(admin);
  const ids = async path => {
    const res = await request(path, { cookie });
    assert.equal(res.status, 200);
    return (await res.json()).jobs.map(j => j.jobId);
  };

  await t.test('positive: the admin finds a job of the own tenant', async () => {
    assert.equal((await request(pack.routes.exports + '/' + ownJob, { cookie })).status, 200);
    assert.ok((await ids(pack.routes.internalProbe)).includes(ownJob));
    assert.ok((await ids(pack.routes.exports + '?all=true')).includes(ownJob));
  });

  await t.test('negative: a job of another tenant is not returned by its ID', async () => {
    assert.equal((await request(pack.routes.exports + '/' + foreignJob, { cookie })).status, 404);
  });

  await t.test('negative: GraphQL lists only jobs of the own tenant', async () => {
    const res = await request('/graphql', { cookie, body: { query: '{ jobs { jobId } }' } });
    const { data } = await res.json();
    const found = data.jobs.map(j => j.jobId);
    assert.ok(found.includes(ownJob), 'the own job is listed');
    assert.ok(!found.includes(foreignJob), 'GraphQL returned a job of A-EQ-T2');
  });

  await t.test('negative: the job lists do not hold another tenant', async () => {
    for (const path of [pack.routes.internalProbe + '?tenantId=A-EQ-T2', pack.routes.exports + '?all=true', pack.routes.exports + '?all=true&tenantId=A-EQ-T2']) {
      assert.ok(!(await ids(path)).includes(foreignJob), path + ' returned a job of A-EQ-T2');
    }
  });
});
