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
