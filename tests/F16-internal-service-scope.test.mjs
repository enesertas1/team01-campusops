import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { compose, localClient, pack, readState } from './local.mjs';

// F16: the worker needs the service status only. Its token must not open the other
// endpoints of internal-service, and the directory must not reach a member's job result.
const user = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const jobs = () => readState(`SELECT count(*)::int FROM async_jobs
  WHERE job_type = 'internal_probe' AND created_by_user_id = :'actor'`, { actor: user.userId });

// internal-service writes one log line for each access decision.
const accessLog = () => compose('logs', '--no-log-prefix', '--tail', '300', 'internal-service')
  .split('\n').filter(l => l.includes('"internal_service_access"')).map(l => JSON.parse(l))
  .map(({ timestamp, path, authorized, requiredScope, grantedScopes, reason }) =>
    ({ timestamp, path, authorized, requiredScope, grantedScopes, reason }));
const accessSince = seen => accessLog().filter(e => !seen.has(e.timestamp + e.path));
const seenNow = () => new Set(accessLog().map(e => e.timestamp + e.path));

test('F16 the service status check stays inside its scope', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  const probe = body => request(pack.routes.internalProbe, { cookie, csrf, body });
  async function finishedJob(res) {
    const { job } = await res.json();
    for (let i = 0; i < 40; i++) {
      const row = readState(`SELECT json_build_object('status', status, 'error', error_message,
        'statusHttp', result->'statusProbe'->'httpStatus',
        'directoryTenants', (SELECT json_agg(x->>'tenantId') FROM jsonb_array_elements(result->'directoryProbe'->'tenants') x),
        'directoryEndpoints', result->'directoryProbe'->'endpointCount')
        FROM async_jobs WHERE job_id = :'job'`, { job: job.jobId });
      if (['completed', 'failed'].includes(row.status)) return row;
      await delay(500);
    }
    assert.fail('the status job did not finish');
  }

  await t.test('positive: the service status is reported', async () => {
    const res = await probe({});
    assert.equal(res.status, 202);
    const row = await finishedJob(res);
    assert.equal(row.status, 'completed', row.error);
    assert.equal(row.statusHttp, 200);
  });

  await t.test('negative: an ordinary status check does not read the directory', async t => {
    const seen = seenNow();
    const row = await finishedJob(await probe({}));
    const access = accessSince(seen);
    for (const e of access) t.diagnostic('access log ' + JSON.stringify(e));
    t.diagnostic('PostgreSQL ' + JSON.stringify(row));
    assert.ok(access.some(e => e.path === '/status' && e.authorized), 'the status request is in the access log');
    assert.equal(access.filter(e => e.path === '/directory' && e.authorized).length, 0, 'the worker read /directory');
    assert.equal(row.directoryTenants, null, 'the job result of a member holds the tenant directory');
  });

  await t.test('negative: a client cannot choose the directory as target', async () => {
    const before = jobs();
    const res = await probe({ target: '/directory' });
    if (res.status === 202) await finishedJob(res);
    assert.equal(res.status, 400);
    assert.equal(jobs(), before, 'no job may be created for a refused target');
  });
});

test('F16 no token of the worker opens an endpoint outside its scope', t => {
  // Runs in the worker with the tokens it really holds. Prints names and status codes, never a token or a body.
  const script = `(async () => {
    const names = Object.keys(process.env).filter(n => /^INTERNAL_.*TOKEN$/.test(n)).sort();
    const rows = [];
    for (const name of names) for (const path of ['/status', '/directory', '/admin/tenant-secrets', '/access-log']) {
      const res = await fetch(process.env.INTERNAL_SERVICE_URL + path, { headers: { authorization: 'Bearer ' + process.env[name] } });
      await res.body?.cancel();
      rows.push({ name, path, status: res.status });
    }
    console.log(JSON.stringify(rows));
  })()`;
  const rows = JSON.parse(compose('exec', '-T', 'worker', 'node', '-e', script));
  for (const r of rows) t.diagnostic(r.name + ' ' + r.path + ' -> HTTP ' + r.status);
  assert.ok(rows.some(r => r.path === '/status' && r.status === 200), 'the worker can still read the status');
  assert.deepEqual(rows.filter(r => r.path !== '/status' && r.status !== 403), [], 'a worker token opens more than the status');
});
