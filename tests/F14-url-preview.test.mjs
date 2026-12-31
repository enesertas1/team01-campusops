import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { compose, localClient, pack, readState } from './local.mjs';

// F14: the URL preview may open only listed public hosts, never internal services.
// The internal target is a harmless health check that is not published to the host.
const user = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const jobs = () => readState(`SELECT count(*)::int FROM async_jobs
  WHERE job_type = 'outbound_fetch' AND created_by_user_id = :'actor'`, { actor: user.userId });

test('F14 URL preview opens only allowed destinations', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  const preview = url => request(pack.routes.fetches, { cookie, csrf, body: { url } });
  async function finishedJob(res) {
    const { job } = await res.json();
    for (let i = 0; i < 40; i++) {
      const row = readState(`SELECT json_build_object('status', status, 'error', error_message,
        'http', result->'status', 'body', left(result->>'bodySnippet', 120)) FROM async_jobs WHERE job_id = :'job'`, { job: job.jobId });
      if (['completed', 'failed'].includes(row.status)) return row;
      await delay(500);
    }
    assert.fail('the preview job did not finish');
  }

  await t.test('positive: an allowed public page is previewed', async t => {
    const res = await preview('https://example.com/');
    assert.equal(res.status, 202);
    const row = await finishedJob(res);
    if (row.status === 'failed' && /fetch failed|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONN|timed out/i.test(row.error)) {
      t.skip('no internet connection: ' + row.error);
      return;
    }
    assert.equal(row.status, 'completed', row.error);
    assert.equal(row.http, 200);
    assert.match(row.body, /<html/i);
  });

  await t.test('negative: an internal service is not opened', async () => {
    const before = jobs();
    const res = await preview('http://internal-service:3005/healthz');
    if (res.status === 202) {
      const row = await finishedJob(res);
      assert.ok(!/internal-service/.test(row.body ?? ''), 'the answer of the internal service was stored in the job result');
    }
    assert.equal(res.status, 400);
    assert.equal(jobs(), before, 'no job may be created for a refused destination');
  });

  await t.test('negative: an allowed host is refused over plain HTTP', async () => {
    const before = jobs();
    const res = await preview('http://example.com/');
    assert.equal(res.status, 400);
    assert.equal(jobs(), before);
  });

  await t.test('negative: an unlisted public host is refused', async () => {
    const before = jobs();
    const res = await preview('https://example.org/');
    assert.equal(res.status, 400);
    assert.equal(jobs(), before);
  });
});

test('F14 worker policy checks names, addresses and redirects', t => {
  const present = compose('exec', '-T', 'worker', 'node', '-p', "typeof require('./dist/handlers').fetchAllowedUrl");
  assert.equal(present, 'function', 'the running worker has no destination policy');
  const source = readFileSync(new URL('fixtures/url-preview-policy.cjs', import.meta.url), 'utf8');
  const results = JSON.parse(compose('exec', '-T', 'worker', 'node', '-e', source));
  for (const row of results) assert.equal(row.actual, row.expected, row.label);
  t.diagnostic(results.length + ' policy checks passed');
});
