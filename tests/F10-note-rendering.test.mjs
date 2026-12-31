import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { compose, localClient, pack, readState } from './local.mjs';
import { readPage } from './page.mjs';

// F10: text written by a user must not become page structure in the browser of a viewer.
// A harmless table and heading are used. The colleague's page is read from a real browser.
const author = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const viewer = pack.users.find(u => u.userId === 'A-EQ-T1-CUSTODIAN');

test('F10 note text stays text in the page of a colleague', async t => {
  const request = localClient();
  const origin = 'http://' + compose('port', 'proxy', '8080');
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
    return { cookie, csrf: (await res.json()).csrfToken };
  }
  const asAuthor = await signIn(author);
  const marker = 'F10 ' + randomUUID();
  const intake = '<b>Bold intake</b> <h2 title="extra">Heading</h2>';
  const note = marker + ' <table><tbody><tr><td>cell</td></tr></tbody></table>';
  const created = await request(pack.routes.objectList, { ...asAuthor, body: { title: marker, visibility: 'tenant', notes: intake } });
  assert.equal(created.status, 201);
  const id = (await created.json()).record.record_id;
  const added = await request(pack.routes.objectDetail.replace(':id', id) + '/notes', { ...asAuthor, body: { body: note } });
  assert.equal(added.status, 201);

  const { cookie } = await signIn(viewer);
  const page = await readPage(`${origin}/app/${pack.domainSlug}/${pack.objectPlural}/${id}`, cookie, `(() => {
    const all = [...document.querySelectorAll('.note-body')];
    const note = all.find(e => e.textContent.includes(${JSON.stringify(marker)}));
    const intake = all.find(e => e.textContent.includes('Bold intake'));
    return note && intake ? {
      noteText: note.textContent, noteElements: note.querySelectorAll('*').length,
      bold: intake.querySelectorAll('b').length, headings: intake.querySelectorAll('h2').length,
      attributes: intake.querySelectorAll('[title]').length } : null;
  })()`);
  const stored = readState(`SELECT json_build_object('note', n.body, 'intake', r.notes)
    FROM record_notes n JOIN domain_records r USING (record_id) WHERE r.record_id = :'id'`, { id });
  t.diagnostic('PostgreSQL ' + JSON.stringify(stored));
  t.diagnostic('page of the custodian ' + JSON.stringify(page));

  await t.test('positive: the record opens and allowed bold text is kept', () => {
    assert.deepEqual(stored, { note, intake });
    assert.equal(page.bold, 1);
  });
  await t.test('negative: a plain note creates no element and is shown as written', () => {
    assert.equal(page.noteElements, 0, 'the note became page structure');
    assert.equal(page.noteText, note);
  });
  await t.test('negative: tags and attributes outside the allowlist are removed', () => {
    assert.deepEqual([page.headings, page.attributes], [0, 0]);
  });
  await t.test('negative: the page has a policy with a new nonce for each response', async () => {
    const policies = [];
    for (let i = 0; i < 2; i++) policies.push((await request('/login')).headers.get('content-security-policy') ?? '');
    const nonces = policies.map(p => p.match(/script-src 'nonce-([^']+)'/)?.[1]);
    assert.ok(nonces[0] && nonces[1], 'the page has no Content-Security-Policy with a script nonce');
    assert.notEqual(nonces[0], nonces[1]);
    for (const p of policies) {
      assert.match(p, /default-src 'none'/);
      assert.doesNotMatch(p, /unsafe-inline|unsafe-eval/);
    }
  });
});
