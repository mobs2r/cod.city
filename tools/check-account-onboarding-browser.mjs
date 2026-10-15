// Fixture-backed UI acceptance; no real provider login or accounts are created.
// PLAYWRIGHT_MODULE may point at an existing Playwright installation.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const root = new URL('../', import.meta.url);
const fixture = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/web/city.css"><link rel="stylesheet" href="/web/menu-polish.css"><link rel="stylesheet" href="/web/illicit-account.css"><style>body{margin:0;min-height:100vh;background:#07100b;color:#c3cbbd;font-family:Arial,sans-serif}</style><section id="connections"></section><script type="module">import * as account from '/web/illicit-account.mjs';window.account=account;</script>`;
const server = createServer(async (req, res) => {
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end(fixture); return; }
  if (!/^\/web\/[a-z-]+\.(mjs|css)$/.test(req.url)) { res.writeHead(404).end(); return; }
  try { res.setHeader('Content-Type', req.url.endsWith('mjs') ? 'text/javascript' : 'text/css'); res.end(await readFile(new URL('.' + req.url, root))); }
  catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport }); const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const posted = [];
    await page.route('**/api/account/**', async route => {
      const req = route.request(), body = req.postDataJSON();
      if (req.url().endsWith('/connections')) { await route.fulfill({ json: { providers: [
        { provider: 'steam', linked: false, available: true }, { provider: 'xbox', linked: true, available: true, name: 'Gamer' }, { provider: 'psn', linked: false, available: false },
      ] } }); return; }
      posted.push({ method: req.method(), body });
      if (req.method() === 'DELETE') { await route.fulfill({ json: { success: true } }); return; }
      if (req.url().endsWith('/claim')) { await route.fulfill({ json: { profile: { provider: 'xbox', name: 'Gamer', step: 'register' } } }); return; }
      if (body?.mode === 'login' && body?.password === 'valid-password') { await route.fulfill({ json: { requiresTwoFactor: true } }); return; }
      await route.fulfill({ status: 409, json: { error: 'That email already has an Illicit ID. Sign in to link this account.' } });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/#illicit_signup=${'a'.repeat(43)}`);
    await page.waitForFunction(() => !!window.account);
    await page.evaluate(() => window.account.resumeIllicitAccount());
    assert.equal(new URL(page.url()).hash, '', 'claim fragment scrubbed');
    const dialog = page.locator('dialog'); await dialog.waitFor({ state: 'visible' });
    await page.getByLabel('Email', { exact: true }).fill('one@example.test');
    await page.getByLabel('Password', { exact: true }).fill('valid-password');
    await page.getByRole('button', { name: 'Create & continue', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'That email already' }).waitFor();
    await page.getByRole('button', { name: 'Already have an Illicit ID?' }).click();
    assert.equal(await page.getByLabel('Password', { exact: true }).getAttribute('autocomplete'), 'current-password');
    await page.getByRole('button', { name: 'Sign in & link' }).click();
    await page.getByLabel('Authenticator code or recovery key').waitFor({ state: 'visible' });
    const bounds = await dialog.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).length), 0);
    if (process.env.QA_OUTPUT_DIR) {
      await mkdir(process.env.QA_OUTPUT_DIR, { recursive: true });
      await page.screenshot({ path: resolve(process.env.QA_OUTPUT_DIR, `codcity-onboarding-${viewport.width}.png`) });
    }
    await page.getByRole('button', { name: 'Cancel sign-in' }).click();
    await page.evaluate(() => window.account.mountAccountConnections(document.querySelector('#connections')));
    assert.equal(await page.getByRole('button', { name: 'Link', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Linked', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Unavailable', exact: true }).isDisabled(), true);
    assert.deepEqual(errors, []); assert.ok(posted.some(p => p.method === 'DELETE'));
    await page.close();
  }
  console.log('Cod.City onboarding UI passed: desktop/mobile, fragment claim, registration error, existing-ID login, 2FA, cancel, provider availability. No real account writes.');
} finally { await browser.close(); server.closeAllConnections(); server.close(); }
