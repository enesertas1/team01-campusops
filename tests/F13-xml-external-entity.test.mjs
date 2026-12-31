import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { localClient, pack, readState } from './local.mjs';

// F13: an imported XML document must not read files of the worker or call internal services.
// The targets are harmless: the worker's own package.json and a public health check.
const user = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
const withDtd = (declaration, value) =>
  `<?xml version="1.0"?><!DOCTYPE record [ ${declaration} ]><record><notes>${value}</notes></record>`;
const workerFile = 'file:///app/package.json';
const internalUrl = 'http://internal-service:3005/healthz';
const fileText = '@campusops/worker';
const internalText = '"service":"internal-service"';

test('F13 XML import does not resolve external entities', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  // Queue the import, then read the stored job from PostgreSQL.
  async function importXml(xml, asJson) {
    const res = await request(pack.routes.xmlImport, asJson ? { cookie, csrf, body: { xml } }
      : { cookie, csrf, method: 'POST', body: xml, contentType: 'application/xml' });
    assert.equal(res.status, 202);
    const { job } = await res.json();
    const id = job.jobId ?? job.job_id;
    const where = "FROM async_jobs WHERE job_id = :'job' AND created_by_user_id = :'actor'";
    for (let i = 0; i < 40; i++) {
      await delay(500);
      const done = readState(`SELECT count(*)::int ${where} AND status IN ('completed', 'failed')`, { job: id, actor: user.userId });
      if (!done) continue;
      return readState(`SELECT json_build_object('status', status, 'error', error_message, 'fields', result->'fields',
        'entities', result->'resolvedExternalEntities') ${where}`, { job: id, actor: user.userId });
    }
    assert.fail('the import job did not finish');
  }

  await t.test('positive: an ordinary document is imported', async () => {
    const row = await importXml('<record><title>Projector cart</title><state>allocated</state></record>');
    assert.equal(row.status, 'completed');
    assert.deepEqual([row.fields.title, row.fields.state], ['Projector cart', 'allocated']);
  });

  await t.test('positive: escaped characters are decoded', async () => {
    const row = await importXml('<?xml version="1.0"?><record><title>Lab A &amp; B &#169;</title></record>');
    assert.equal(row.status, 'completed');
    assert.equal(row.fields.title, 'Lab A & B ©');
  });

  const cases = [
    ['a file of the worker', withDtd(`<!ENTITY item SYSTEM "${workerFile}">`, '&item;'), fileText],
    ['a file of the worker, sent as JSON', withDtd(`<!ENTITY item SYSTEM "${workerFile}">`, '&item;'), fileText, true],
    ['an internal service', withDtd(`<!ENTITY item SYSTEM "${internalUrl}">`, '&item;'), internalText],
    ['an internal service through a parameter entity', withDtd(`<!ENTITY % item SYSTEM "${internalUrl}"> %item;`, 'x'), internalText],
  ];
  for (const [label, xml, secret, asJson] of cases) {
    await t.test(`negative: ${label} is not read`, async () => {
      const row = await importXml(xml, asJson);
      assert.ok(!JSON.stringify(row).replaceAll('\\"', '"').includes(secret), 'the content was stored in the job result');
      assert.equal(row.status, 'failed');
      assert.match(row.error, /does not accept a document type definition/);
    });
  }

  // These two forms were not exploitable in the original code. The checks keep it that way.
  await t.test('control: nested entities are not expanded', async () => {
    const row = await importXml(withDtd('<!ENTITY a "&b;&b;"><!ENTITY b "nested-value">', '&a;'));
    assert.ok(!JSON.stringify(row).includes('nested-value'));
  });

  await t.test('control: XInclude does not read a file', async () => {
    const row = await importXml('<record xmlns:xi="http://www.w3.org/2001/XInclude"><notes>x</notes>'
      + `<xi:include href="${workerFile}" parse="text"/></record>`);
    assert.equal(row.status, 'completed');
    assert.equal(row.fields.notes, 'x');
    assert.ok(!JSON.stringify(row).includes(fileText));
  });
});
