// Run with the unpacked Team 01 application directory as cwd, after a clean reset.
// Positive control only. Two independent Chrome contexts, one member, one owned record.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const project = 'campusops-team01-before';
assert.equal(process.env.COMPOSE_PROJECT_NAME, project);
assert.equal(process.env.CAMPUSOPS_PORT, '18081');
const pack = JSON.parse(readFileSync('pack.student.json', 'utf8'));
assert.equal(pack.packId, 'A');
assert.equal(pack.domainSlug, 'equipment');
const member = pack.users.find(u => u.role === 'member' && u.tenantId === 'A-EQ-T1');
const item = pack.seedRecords.find(r => r.recordId === 'A-ASSET-101');
assert.equal(item.ownerUserId, member.userId);
assert.equal(item.tenantId, member.tenantId);
const compose = (args, input) => execFileSync('docker', ['compose', '-p', project, ...args],
  { input, encoding: 'utf8', timeout: 20000 }).trim();
assert.equal(compose(['port', 'proxy', '8080']), '127.0.0.1:18081');
const origin = 'http://127.0.0.1:18081';
const note = 'Team01 normal session check';
function check(phase, active, closed, notes) {
  const state = JSON.parse(compose(['exec', '-T', 'postgres', 'psql', '-XAtq',
    '-U', 'campusops', '-d', 'campusops', '-v', 'ON_ERROR_STOP=1',
    '-v', 'member=' + member.userId, '-v', 'tenant=' + member.tenantId,
    '-v', 'item=' + item.recordId, '-v', 'note=' + note], `BEGIN READ ONLY;
    SELECT json_build_object(
      'active', count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > now()),
      'closed', count(*) FILTER (WHERE revoked_at IS NOT NULL),
      'notes', (SELECT count(*) FROM record_notes n JOIN domain_records r USING (record_id, tenant_id)
        WHERE r.record_id=:'item' AND r.owner_user_id=:'member' AND r.tenant_id=:'tenant'
        AND n.body=:'note' AND n.author_user_id=:'member' AND NOT n.is_internal)
    ) FROM sessions WHERE user_id=:'member' AND tenant_id=:'tenant';
    COMMIT;`));
  console.log(phase, JSON.stringify(state));
  assert.deepEqual(state, { active, closed, notes });
}
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function openOwnRecord() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1500 }, serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin + '/login');
  await page.getByLabel('Email Address', { exact: true }).fill(member.email);
  await page.getByLabel('Password', { exact: true }).fill(member.localPassword);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Sign Out', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Records', exact: true }).click();
  await page.getByRole('link', { name: item.recordId, exact: true }).click();
  await page.getByRole('heading', { name: item.title, exact: true }).waitFor();
  return page;
}
async function signOut(page) {
  const banner = page.getByRole('banner');
  await banner.getByRole('button', { name: 'Sign Out', exact: true }).click();
  await banner.getByText('Not signed in', { exact: true }).waitFor();
  await page.context().close();
}
try {
  console.log('Team01 | Pack A |', origin, '| Chrome', browser.version(), '| member owner of', item.recordId);
  check('Initial', 0, 0, 0);
  const a = await openOwnRecord();
  check('A signed in', 1, 0, 0);
  const b = await openOwnRecord();
  check('A and B signed in', 2, 0, 0);
  await a.locator('#add-note-body').fill(note);
  await a.getByRole('button', { name: 'Post Note', exact: true }).click();
  await a.getByText(note, { exact: true }).waitFor();
  check('A posted a normal note', 2, 0, 1);
  await signOut(a);
  check('A signed out', 1, 1, 1);
  await b.reload();
  await b.getByText(note, { exact: true }).waitFor();
  check('B reloaded owned record and saw note', 1, 1, 1);
  if (process.argv[2]) await b.screenshot({ path: resolve(process.argv[2]), animations: 'disabled' });
  await signOut(b);
  check('B signed out', 0, 2, 1);
  console.log('PASS | normal two-context session and note persistence');
} finally {
  await browser.close();
}
