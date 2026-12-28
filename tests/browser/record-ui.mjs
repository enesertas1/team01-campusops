// Optional browser regression. Run separately from node --test with Playwright and Chrome.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { compose, pack, readState } from '../local.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const host = compose('port', 'proxy', '8080');
assert.match(host, /^127\.0\.0\.1:\d+$/);
const origin = 'http://' + host;
const health = await (await fetch(origin + '/proxy/healthz', { redirect: 'error' })).json();
assert.equal(health.packId, 'A');
assert.equal(health.domainSlug, 'equipment');
const output = process.argv[2] && resolve(process.argv[2]);
if (output) await mkdir(output, { recursive: true });
const owner = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'operator');
const member = pack.users.find(u => u.tenantId === owner.tenantId && u.role === 'member');
const item = pack.seedRecords.find(r => r.ownerUserId === owner.userId &&
  r.visibility === 'tenant' && r.state !== pack.terminalState);
assert.ok(item, 'Expected a shared asset owned by the operator');
const sessionCount = user => readState(`SELECT count(*) FROM sessions WHERE
  user_id=:'actor' AND tenant_id=:'tenant' AND revoked_at IS NULL AND expires_at > now()`,
  { actor: user.userId, tenant: user.tenantId });

const marker = 'Team01 staff check ' + randomUUID();
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true });
console.log('Browser ' + browser.version() + ' | Pack A | ' + item.recordId + ' | ' + origin);
try {
  for (const [label, user, canChange] of [['owner', owner, true], ['member', member, false]]) {
    const initial = sessionCount(user);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1500 }, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.name));
    const byRole = (role, name) => page.getByRole(role, { name, exact: true });
    const logout = page.getByRole('banner').getByRole('button', { name: 'Sign Out', exact: true });
    try {
      await page.goto(origin + '/login');
      await page.getByLabel('Email Address', { exact: true }).fill(user.email);
      await page.getByLabel('Password', { exact: true }).fill(user.localPassword);
      await byRole('button', 'Sign In').click();
      await logout.waitFor();
      assert.equal(sessionCount(user), initial + 1);
      await byRole('link', 'Records').click();
      await byRole('link', item.recordId).click();
      await byRole('heading', item.title).waitFor();
      const detailURL = page.url();
      const internal = byRole('checkbox', 'Internal note');
      const savedNote = page.locator('.note-body').filter({ hasText: marker });
      const selector = byRole('combobox', 'Target State');
      const explanation = page.getByText('Only the owner, a custodian or an administrator can change this record\'s state.', { exact: true });
      for (const phase of ['open', 'reload']) {
        if (phase === 'reload') await page.reload();
        await byRole('heading', item.title).waitFor();
        await page.getByRole('heading', { name: /Reserve Quota/ }).waitFor();
        assert.equal(await selector.isVisible(), canChange);
        assert.equal(await explanation.isVisible(), !canChange);
        if (canChange) assert.ok(await selector.isEnabled());
        assert.ok(await page.locator('#reserve-amount').isEnabled());
        assert.ok(await page.locator('#add-note-body').isEnabled());
        assert.equal(await internal.isVisible(), canChange);
        if (!canChange) assert.equal(await page.locator('input[type=checkbox]').count(), 0);
        if (canChange && phase === 'open') {
          await page.locator('#add-note-body').fill(marker);
          await internal.check();
          await byRole('button', 'Post Note').click();
        }
        if (canChange) await savedNote.waitFor();
        else assert.equal(await savedNote.count(), 0);
        const stored = readState(`SELECT count(*) FROM record_notes WHERE record_id=:'record'
          AND tenant_id=:'tenant' AND author_user_id=:'actor' AND is_internal AND body=:'marker'`,
          { record: item.recordId, actor: owner.userId, tenant: owner.tenantId, marker });
        assert.equal(stored, 1);
        console.log('PASS', label, phase, '| transition form', canChange ? 'visible' : 'absent',
          '| reservation and note enabled | internal checkbox and note', canChange ? 'visible' : 'absent',
          '| PostgreSQL internal rows', stored);
      }
      if (output) await page.screenshot({ path: resolve(output, label + '.png'), animations: 'disabled' });
      await logout.click();
      await page.getByRole('banner').getByText('Not signed in', { exact: true }).waitFor();
      async function checkSignedOut() {
        await page.waitForURL(origin + '/login');
        await byRole('button', 'Sign In').waitFor();
        assert.equal(await byRole('heading', item.title).count(), 0);
        assert.equal(await page.locator('#add-note-body').count(), 0);
        assert.equal(await savedNote.count(), 0);
      }
      await checkSignedOut();
      await page.goBack();
      await checkSignedOut();
      await page.goto(detailURL);
      await checkSignedOut();
      console.log('PASS', label, '| sign out, Back and detail link show login with no record form');
      assert.equal(sessionCount(user), initial);
      assert.deepEqual(errors, []);
      console.log('PASS', label, '| PostgreSQL active sessions', initial, '->', initial + 1, '->', initial);
    } finally {
      if (await logout.isVisible()) await logout.click().catch(() => {});
      await context.close();
    }
  }
} finally {
  await browser.close();
}
