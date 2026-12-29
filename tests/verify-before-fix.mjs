// Reproduce cited excerpts from Git without checking out or running historical code.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
const section = (title, before, change) => {
  assert.equal(git('rev-parse', change + '^'), git('rev-parse', before));
  console.log('\n' + title + ' | baseline ' + before + ' | change ' + change);
};
function excerpt(commit, path, ranges) {
  const blob = git('rev-parse', commit + ':' + path);
  assert.equal(git('rev-parse', 'HEAD:' + path), blob);
  const archived = git('show', commit + ':' + path);
  const local = readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n','\n').trimEnd();
  assert.equal(local, archived, path + ' changed since archive');
  const rows = archived.split('\n');
  console.log('Archive ' + commit + ' | ' + path);
  for (const [start, end] of ranges) {
    assert.ok(start >= 1 && start <= end && end <= rows.length);
    for (let n = start; n <= end; n++) console.log('L' + n + ' ' + rows[n - 1].trimEnd());
  }
}
console.log('BEFORE FIX | Team 01 / Pack A | Historical excerpts, no runtime replay');
excerpt('d72c8fc', 'evidence/baseline/test-before-fixes.txt', [[4,4],[28,28]]);
section('Session', '63b2e65', '5fcb3f2');
excerpt('5fcb3f2', 'evidence/drafts/identity/before.txt', [[2,5],[7,10]]);
section('Record policy', '5fcb3f2', 'b3cffd8');
excerpt('b3cffd8', 'evidence/drafts/record-access/before.txt', [[9,9],[13,14],[18,18],[23,23]]);
excerpt('5fcb3f2', 'evidence/drafts/identity/regression.txt', [[49,52],[54,57]]);
section('Internal notes and web sign-out', 'b3cffd8', 'f729c72');
excerpt('f729c72', 'evidence/drafts/record-ui/before.txt', [[1,7]]);
excerpt('b3cffd8', 'evidence/drafts/record-access/regression.txt', [[45,49]]);
console.log('\nThe last export pair already used the record policy. No older export impact is inferred.');
