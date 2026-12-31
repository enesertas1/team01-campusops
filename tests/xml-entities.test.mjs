import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { localClient, pack, readState } from './local.mjs';

// F0x - File Path, XML Parsing & Outbound Fetcher (XXE): the XML import job
// resolved file:// SYSTEM entities against the real filesystem (only /proc, /sys,
// /dev and /run/secrets were excluded - everything else, including application
// source and config, was readable) and resolved http:// SYSTEM entities against
// any host whose IP matched the PRIVATE/link-local/metadata blocklist, because
// isAllowedTrainingEntityHost treated a "blocked" match as "allowed".
const user = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
const route = pack.routes.xmlImport;

async function pollJob(jobId) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const row = readState(`SELECT coalesce(json_agg(json_build_object('status', status, 'result', result)), '[]'::json)
      FROM async_jobs WHERE job_id = :'job'`, { job: jobId })[0];
    if (row && row.status !== 'queued' && row.status !== 'running') return row;
    await delay(200);
  }
  throw new Error('xml_import job did not finish in time');
}

async function importXml(request, session, xml) {
  const res = await request(route, { ...session, body: xml, method: 'POST', contentType: 'application/xml' });
  assert.equal(res.status, 202);
  const { job } = await res.json();
  return pollJob(job.jobId ?? job.job_id);
}

test('XML external entity resolution is deny-by-default', async t => {
  const request = localClient();
  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  const session = { cookie, csrf };

  await t.test('file:// SYSTEM entity is refused, not read', async () => {
    const xml = '<?xml version="1.0"?>' +
      '<!DOCTYPE r [ <!ENTITY xxe SYSTEM "file:///etc/hostname"> ]>' +
      '<record><notes>&xxe;</notes></record>';
    const row = await importXml(request, session, xml);
    assert.equal(row.status, 'completed');
    const result = row.result;
    assert.equal(result.hasEntityDeclaration, true);
    const entity = result.resolvedExternalEntities.find(e => e.name === 'xxe');
    assert.ok(entity, 'expected the declared entity to be reported');
    assert.equal(entity.kind, 'file');
    assert.equal(entity.resolved, false, 'the file must not have been read');
    assert.ok(/disabled/i.test(entity.error || ''), 'expected the "disabled" reason, got: ' + entity.error);
    // The literal entity reference must survive unresolved - it must never be
    // silently replaced with real file content in the parsed output.
    assert.ok(!('notes' in result.fields) || !result.fields.notes.includes('\n'));
  });

  await t.test('http:// SYSTEM entity to an internal/blocked destination is refused', async () => {
    const xml = '<?xml version="1.0"?>' +
      '<!DOCTYPE r [ <!ENTITY xxe SYSTEM "http://169.254.169.254/latest/meta-data/"> ]>' +
      '<record><notes>&xxe;</notes></record>';
    const row = await importXml(request, session, xml);
    assert.equal(row.status, 'completed');
    const entity = row.result.resolvedExternalEntities.find(e => e.name === 'xxe');
    assert.ok(entity);
    assert.equal(entity.kind, 'http');
    assert.equal(entity.resolved, false);
  });

  await t.test('negative control: an internal (non-SYSTEM) entity still substitutes normally', async () => {
    const xml = '<?xml version="1.0"?>' +
      '<!DOCTYPE r [ <!ENTITY greeting "hello"> ]>' +
      '<record><notes>&greeting; world</notes></record>';
    const row = await importXml(request, session, xml);
    assert.equal(row.status, 'completed');
    assert.equal(row.result.fields.notes, 'hello world');
  });

  await t.test('negative control: ordinary XML without a DOCTYPE still imports normally', async () => {
    const xml = '<record><title>Projector cart</title><state>allocated</state></record>';
    const row = await importXml(request, session, xml);
    assert.equal(row.status, 'completed');
    assert.equal(row.result.hasDoctype, false);
    assert.equal(row.result.rootElement, 'record');
    assert.equal(row.result.fields.title, 'Projector cart');
  });
});
