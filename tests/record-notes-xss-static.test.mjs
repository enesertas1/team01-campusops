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
const safeNotePath = fileURLToPath(
  new URL('../application/services/web/src/components/SafeNote.tsx', import.meta.url));

test('RecordDetailPage renders note and record text only through the SafeNote sanitizer', () => {
  const source = readFileSync(pagePath, 'utf8');
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/,
    'the page must not inject note or record text as raw HTML on its own');
  assert.match(source, /<SafeNote rich className="note-body" text=\{record\.notes\}/,
    'record.notes must go through SafeNote in rich mode');
  assert.match(source, /<SafeNote className="note-body" text=\{note\.body\}/,
    'each note.body must go through SafeNote');
});

test('SafeNote sanitizes with a maintained allowlist (DOMPurify), not a hand-written filter', () => {
  const source = readFileSync(safeNotePath, 'utf8');
  assert.match(source, /from "dompurify"/, 'SafeNote must use the DOMPurify library');
  assert.match(source, /DOMPurify\.sanitize\(/, 'the text must be sanitized before it reaches the HTML sink');
  assert.match(source, /ALLOWED_ATTR:\s*\[\]/,
    'no attributes are allowed, so event handlers such as onerror cannot survive');
  assert.match(source, /return \(<div className=\{className\} data-content-format=\{format\}>\{text\}<\/div>\)/,
    'plain-text notes must be rendered as an escaped React child, not as HTML');
});
