import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Client rendering/redirect/cache finding #2: RecordDetailPage.tsx rendered
// record.notes and each note.body via dangerouslySetInnerHTML with no
// sanitization anywhere (client or server) - any user able to write a note
// (author_user_id need not be the viewer) could inject executable HTML that
// ran in the browser of anyone who opened that record, operator/admin
// included. There is no browser-level test harness in this repo (tests/
// local.mjs is API-only), so this is a static source regression check; the
// live proof is the browser screenshot referenced in
// evidence/drafts/record-notes-stored-xss/README.md.
const pagePath = fileURLToPath(
  new URL('../application/services/web/src/pages/RecordDetailPage.tsx', import.meta.url));
const stylesPath = fileURLToPath(
  new URL('../application/services/web/src/styles.css', import.meta.url));

test('RecordDetailPage no longer injects note/record content as raw HTML', () => {
  const source = readFileSync(pagePath, 'utf8');
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/,
    'record.notes and note.body must be rendered as text, not injected as raw HTML');
  assert.match(source, /className="note-body">\{record\.notes\}/,
    'record.notes must be rendered as a plain text child');
  assert.match(source, /className="note-body"[^>]*>\{note\.body\}/,
    'note.body must be rendered as a plain text child');
});

test("negative control: .note-body still preserves line breaks after the text-rendering change", () => {
  const css = readFileSync(stylesPath, 'utf8');
  const ruleMatch = css.match(/\.note-body\s*\{[^}]*\}/);
  assert.ok(ruleMatch, '.note-body rule must still exist');
  assert.match(ruleMatch[0], /white-space:\s*pre-wrap/,
    'switching away from dangerouslySetInnerHTML must not lose multi-line note formatting');
});
