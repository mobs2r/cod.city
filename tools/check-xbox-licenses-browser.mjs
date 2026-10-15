// Fixture-backed UI test only. No real Microsoft login or credential use.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const root = new URL('../', import.meta.url);
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/web/city.css"><link rel="stylesheet" href="/web/menu-polish.css"><link rel="stylesheet" href="/web/illicit-account.css"><style>body{margin:0;background:#07100b;color:#c3cbbd;font-family:Arial,sans-serif}.city-dialog{width:min(560px,calc(100vw - 32px));box-sizing:border-box}</style><dialog open class="city-dialog compact-dialog"><div class="city-dialog-body"><h1>Account</h1><section id="account-connections"></section></div></dialog><script type="module">import {mountAccountConnections} from '/web/illicit-account.mjs';window.mount=()=>mountAccountConnections(document.querySelector('#account-connections'));</script>`;
const server = createServer(async (req, res) => {
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end(html); return; }
  if (!/^\/web\/[a-z-]+\.(mjs|css)$/.test(req.url)) { res.writeHead(404).end(); return; }
  try { res.setHeader('Content-Type', req.url.endsWith('mjs') ? 'text/javascript' : 'text/css'); res.end(await readFile(new URL('.' + req.url, root))); }
  catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let status = 'configuration-required', configured = false, deletes = 0;
    await page.route('**/api/account/**', async route => {
      const req = route.request();
      if (req.url().endsWith('/connections')) return route.fulfill({ json: { providers: [
        { provider: 'steam', linked: true, available: true }, { provider: 'xbox', linked: true, available: true } ] } });
      if (req.method() === 'DELETE') { deletes++; status = 'consent-required'; return route.fulfill({ json: { disconnected: true } }); }
      return route.fulfill({ json: { schema: 1, provider: 'xbox', configured, status,
        titles: status === 'checked' ? Object.fromEntries(['cod3', 'cod4', 'waw', 'black-ops', 'mw3'].map(title => [title, { status: 'verified' }])) : {},
        ...(status==='checked'?{catalog:{markets:['US','CA'],complete:false,entries:Array.from({length:65},(_,i)=>({productId:'9'+String(i).padStart(11,'0'),name:i===0?'Call of Duty — Very long map pack name for narrow screens <script>alert(1)</script>':`Call of Duty DLC ${i}`,kind:i===1?'Game':'Durable',platforms:['XboxOne','XboxSeriesX'],status:i===0?'verified':'unconfirmed',skus:[{skuId:'0001',status:i===0?'verified':'unconfirmed'}]}))}}:{}) } });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => !!window.mount); await page.evaluate(() => window.mount());
    assert.equal(await page.getByRole('button', { name: 'Unavailable', exact: true }).isDisabled(), true);
    configured = true; status = 'consent-required'; await page.evaluate(() => window.mount());
    assert.equal(await page.getByRole('button', { name: 'Connect', exact: true }).isEnabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Disconnect Xbox license access' }).isVisible(), false);
    status = 'authorization-required'; await page.evaluate(() => window.mount());
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'does not mean you lack a license' }).waitFor();
    status = 'checked'; await page.evaluate(() => window.mount());
    await page.getByRole('status').filter({ hasText: '5 / 5' }).waitFor();
    const bounds = await page.locator('.license-connection').boundingBox();
    const button = await page.getByRole('button', { name: 'Disconnect Xbox license access' }).boundingBox();
    assert.ok(button.x + button.width <= bounds.x + bounds.width + 1);
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await page.locator('.license-catalog>summary').click();
    assert.equal(await page.locator('.license-catalog-item').count(),40);
    await page.getByRole('button',{name:'Show more',exact:true}).click();
    assert.equal(await page.locator('.license-catalog-item').count(),65);
    await page.getByLabel('Filter CoD licenses').selectOption('verified');
    assert.equal(await page.locator('.license-catalog-item').count(),1);
    await page.locator('.license-catalog-item>summary').click();
    await page.locator('.license-catalog-item').getByText('0001 · Verified').waitFor();
    assert.equal(await page.locator('.license-catalog script').count(),0);
    await page.getByLabel('Filter CoD licenses').selectOption('all');
    await page.getByRole('searchbox',{name:'Search CoD licenses'}).fill('DLC 23');
    assert.equal(await page.locator('.license-catalog-item').count(),1);
    await page.getByRole('searchbox',{name:'Search CoD licenses'}).fill('no matching product');
    await page.getByText('No matching items.',{exact:true}).waitFor();
    await page.getByRole('searchbox',{name:'Search CoD licenses'}).fill('');
    const catalogBounds=await page.locator('.license-catalog').boundingBox();
    assert.ok(catalogBounds.x>=0&&catalogBounds.x+catalogBounds.width<=width+1);
    const output = resolve(fileURLToPath(root), '.runtime', 'qa-xbox-licenses');
    await mkdir(output, { recursive: true }); await page.screenshot({ path: resolve(output, `licenses-${width}.png`) });
    await page.getByRole('button', { name: 'Disconnect Xbox license access' }).click();
    await page.getByRole('button', { name: 'Connect', exact: true }).waitFor();
    assert.equal(deletes, 1); assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).length), 0);
    await page.close();
  }
  console.log('Xbox license settings: desktop/mobile, unavailable/consent/permissions/verified states, retry, disconnect, no overflow or browser credentials passed.');
} finally { await browser.close(); server.closeAllConnections(); server.close(); }
