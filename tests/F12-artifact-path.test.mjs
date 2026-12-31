import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const partner = pack.users.find(u => u.userId === 'A-EQ-T2-MEMBER');
const base = pack.routes.artifacts.replace('/:path', '');
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

test('Artifact download stays inside the caller tenant', async t => {
  const request = localClient();
  const sessions = [];
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken: csrf } = await res.json();
    assert.ok(cookie && csrf);
    sessions.push({ cookie, csrf });
    return sessions.at(-1);
  }
  // Each user uploads a small file through the normal route. PostgreSQL supplies its stored path and checksum.
  async function upload(session, user, contentType = 'text/plain') {
    const fileName = 'f12-' + randomUUID() + '.txt';
    const res = await request(base, { ...session, body: { fileName, contentType, contentText: 'F12 marker ' + fileName } });
    assert.equal(res.status, 201);
    const file = readState(`SELECT json_build_object('id', artifact_id, 'tenant', tenant_id, 'name', file_name,
      'path', storage_path, 'type', content_type, 'checksum', checksum_sha256) FROM artifacts WHERE file_name = :'name'`, { name: fileName });
    assert.equal(file.tenant, user.tenantId);
    assert.equal(file.path, user.tenantId + '/' + fileName);
    return file;
  }
  const download = async (session, encodedPath) => {
    const res = await request(base + '/' + encodedPath, { cookie: session.cookie });
    return { status: res.status, headers: res.headers, body: await res.text() };
  };

  try {
    const asMember = await signIn(member);
    const asPartner = await signIn(partner);
    const own = await upload(asMember, member);
    const foreign = await upload(asPartner, partner);

    // Successful reads of the T2 file by the T1 member, as recorded by the server.
    const foreignReads = () => readState(`SELECT count(*) FROM audit_logs WHERE event_type = 'artifact.read'
      AND status = 'ok' AND target_id = :'id' AND actor_user_id = :'actor'`, { id: foreign.id, actor: member.userId });
    async function refused(label, encodedPath) {
      const before = foreignReads();
      const { status, body } = await download(asMember, encodedPath);
      const after = foreignReads();
      const leaked = sha256(body) === foreign.checksum;
      t.diagnostic(label + ' | HTTP ' + status + ' | body matches the T2 file in PostgreSQL: ' + leaked +
        ' | accepted audit rows ' + before + ' -> ' + after);
      assert.equal(leaked, false);
      assert.equal(after, before);
      assert.equal(status, 404);
    }

    await t.test('positive: each user downloads their own file by ID and by name', async () => {
      for (const [who, session, file] of [['T1 member', asMember, own], ['T2 member', asPartner, foreign]]) {
        for (const key of ['id', 'name']) {
          const { status, body } = await download(session, encodeURIComponent(file[key]));
          const matches = sha256(body) === file.checksum;
          t.diagnostic(who + ' own file by ' + key + ' | HTTP ' + status + ' | checksum matches PostgreSQL: ' + matches);
          assert.equal(status, 200);
          assert.equal(matches, true);
        }
      }
    });

    await t.test('control: the T2 file is refused when requested by its ID', () =>
      refused('T1 member, T2 file by ID', encodeURIComponent(foreign.id)));

    await t.test('negative: a ../ path does not reach the T2 file', () =>
      refused('T1 member, ../ path', encodeURIComponent('../' + foreign.path)));

    await t.test('negative: a double-encoded ../ path does not reach the T2 file', () =>
      refused('T1 member, double-encoded ../ path', encodeURIComponent(encodeURIComponent('../' + foreign.path))));

    await t.test('negative: an absolute path does not reach the T2 file', () =>
      refused('T1 member, absolute path', encodeURIComponent('/' + foreign.path)));

    await t.test('negative: an uploaded HTML file is saved, not displayed', async () => {
      const page = await upload(asMember, member, 'text/html');
      assert.equal(page.type, 'text/html');
      const { status, headers, body } = await download(asMember, encodeURIComponent(page.id));
      const disposition = headers.get('content-disposition') ?? 'none';
      const sniffing = headers.get('x-content-type-options') ?? 'none';
      t.diagnostic('own HTML file | HTTP ' + status + ' | type in PostgreSQL ' + page.type +
        ' | content-disposition ' + disposition.split(';')[0] + ' | x-content-type-options ' + sniffing);
      assert.equal(status, 200);
      assert.equal(sha256(body), page.checksum);
      assert.match(disposition, /^attachment/);
      assert.equal(sniffing, 'nosniff');
    });
  } finally {
    for (const session of sessions) await request('/auth/logout', { ...session, body: {} });
  }
});
