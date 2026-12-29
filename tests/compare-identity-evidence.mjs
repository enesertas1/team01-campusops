// Offline comparison of recorded observations. Never infer historical results for a later test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').split(/\r?\n/);
const out = 'results/identity-access/';
const old = scope => read('../evidence/drafts/' + scope + '/before.txt');
const regression = read(out + 'regression.txt');
const browser = read(out + 'browser.txt');
function compare(label, left, right, count) {
  assert.equal(left.length, count, label + ' baseline');
  assert.equal(new Set(left).size, count, label + ' duplicate baseline');
  assert.deepEqual(right, left, label);
  console.log('PASS | ' + label + ' | ' + count + ' matching observations');
  for (const item of left) console.log('  ' + item);
}
const member = lines => lines.filter(line => line.startsWith('ℹ PostgreSQL: '));
const smoke = lines => lines.filter(line => /^PASS \[\d+\/16\]/.test(line))
  .map(line => line.replace(/ \(\d+ms\)$/, ''));
const ui = lines => lines.filter(line => /^PASS (owner|member) (open|reload|[|] PostgreSQL)/.test(line))
  .map(line => line.split(' | internal checkbox')[0]);
assert.ok(regression.includes('ℹ pass 20') && regression.includes('ℹ fail 0'));
assert.equal(browser[0], old('record-ui')[0]);
compare('63b2e65 to dc06366 | member flow and anonymous note | PostgreSQL',
  member(old('identity')), member(regression), 4);
compare('5fcb3f2 to dc06366 | functional smoke checks, timings omitted',
  smoke(old('record-access')), smoke(read(out + 'smoke.txt')), 16);
compare('b3cffd8 to dc06366 | shared browser checks only | ' + browser[0],
  ui(old('record-ui')), ui(browser), 6);
console.log('Scope: archived observations only. Earlier impact of later negative checks is unmeasured.');

// Each of these baselines already contains the named change. They show continuity only.
const postFix = name => read('../evidence/drafts/' + name + '/regression.txt');
const rotations = rows => rows.filter(line => line.includes(' | PostgreSQL changes: active='));
const exportsByActor = rows => rows.filter(line => line.includes(' export in PostgreSQL '));
const matrix = rows => rows.filter(line => line.includes(' | allowed: '));
const sessions = postFix('identity');
const records = postFix('record-access');
compare('5fcb3f2 after session change | session lifecycle', rotations(sessions), rotations(regression), 6);
compare('b3cffd8 after record change | persisted export counts',
  exportsByActor(records), exportsByActor(regression), 2);
compare('b3cffd8 | six existing actions only, excluding the newly introduced internal_note action',
  matrix(records), matrix(regression).map(line => line.replace(/, internal_note$/, '')), 10);

// A second independent run of the same application and test code, after a clean reset.
const repeat = file => read(out + 'repeat/' + file + '.txt');
const rerun = repeat('regression');
for (const rows of [rerun, regression]) {
  for (const check of ['tests 20', 'pass 20', 'fail 0', 'skipped 0', 'cancelled 0', 'todo 0']) {
    assert.ok(rows.includes('ℹ ' + check), check);
  }
}
const state = rows => rows.filter(line => /^ℹ (PostgreSQL fixture |.* \| PostgreSQL changes:|.* \| allowed:|Shared \||Private \||Notes after |REST and GraphQL \||PostgreSQL agent input |PostgreSQL: )/.test(line));
const observations = state(regression);
assert.equal(observations.length, 37);
assert.deepEqual(state(rerun), observations);
assert.deepEqual(smoke(repeat('smoke')), smoke(read(out + 'smoke.txt')));
assert.deepEqual(repeat('browser'), browser);
assert.deepEqual(repeat('reset').slice(-3), ['sessions|domain_records|audit_logs', '0|12|1', '']);
console.log('PASS | Repeat run | 37 state observations, 16 smoke checks and Chrome log matched.');
console.log('PASS | Repeat run | 20/20 regression suite | reset verified: 0 sessions, 12 records, 1 audit event.');

// The original team log skipped reset. Compare only the ordered functional checks.
const initial = read('../evidence/baseline/test-before-fixes.txt');
assert.ok(initial.includes('[test] Skipping reset.sh (--no-reset).'));
assert.ok(initial.includes('ALL 16/16 SMOKE CHECKS PASSED for pack A (equipment).'));
assert.deepEqual(smoke(initial), smoke(read(out + 'smoke.txt')));
console.log('PASS | original-pack to dc06366 | 16/16 functional checks matched. Original run skipped reset.');
