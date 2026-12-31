import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { compose, localClient, pack, readState } from './local.mjs';

// C3: one member session uses the URL preview (F14) and then the service status check (F16).
// On the original code the first step shows that the worker reaches internal-service, and the
// second shows that the worker reads the internal directory there with a token that is too wide.
const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const directoryReads = () => compose('logs', '--no-log-prefix', '--tail', '300', 'internal-service')
  .split('\n').filter(l => l.includes('"internal_service_access"')).map(l => JSON.parse(l))
  .filter(e => e.path === '/directory' && e.authorized);

test('C3: URL preview followed by a service status check', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: member.email, password: member.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  async function run(path, body) {
    const res = await request(path, { cookie, csrf, body });
    if (res.status !== 202) return { http: res.status, job: null };
    const { job } = await res.json();
    for (let i = 0; i < 40; i++) {
      const row = readState(`SELECT json_build_object('status', status, 'error', error_message,
        'service', substring(result->>'bodySnippet' from '"service":"([a-z-]+)"'),
        'previewHttp', result->'status', 'statusHttp', result->'statusProbe'->'httpStatus',
        'tenants', (SELECT json_agg(x->>'tenantId') FROM jsonb_array_elements(result->'directoryProbe'->'tenants') x))
        FROM async_jobs WHERE job_id = :'job'`, { job: job.jobId });
      if (['completed', 'failed'].includes(row.status)) return { http: 202, job: row };
      await delay(500);
    }
    assert.fail('the job did not finish');
  }
  async function chain(url) {
    const last = directoryReads().at(-1)?.id ?? 0;
    const preview = await run(pack.routes.fetches, { url });
    const status = await run(pack.routes.internalProbe, {});
    const reads = directoryReads().filter(e => e.id > last);
    t.diagnostic(url + ' | preview ' + JSON.stringify(preview));
    t.diagnostic(url + ' | status check ' + JSON.stringify(status));
    t.diagnostic(url + ' | new /directory entries in internal-service: ' + reads.length +
      (reads.length ? ' | scopes ' + reads[0].grantedScopes.join(' ') : ''));
    return { preview, status, reads };
  }

  try {
    await t.test('positive: an allowed preview and the status check both work', async t => {
      const { preview, status } = await chain('https://example.com/');
      assert.equal(status.job?.status, 'completed');
      assert.equal(status.job.statusHttp, 200);
      assert.equal(preview.http, 202);
      if (preview.job.status === 'failed' && /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONN|fetch failed|timed out/i.test(preview.job.error)) {
        t.skip('no internet connection: ' + preview.job.error);
        return;
      }
      assert.equal(preview.job.previewHttp, 200, preview.job.error);
    });

    await t.test('negative: the chain stops at both steps', async () => {
      const { preview, status, reads } = await chain('http://internal-service:3005/healthz');
      assert.deepEqual({
        previewHttp: preview.http, internalAnswer: preview.job?.service ?? null,
        directoryReads: reads.length, tenantsInResult: status.job.tenants
      }, { previewHttp: 400, internalAnswer: null, directoryReads: 0, tenantsInResult: null });
    });
  } finally {
    await request('/auth/logout', { cookie, csrf, body: {} });
  }
});
