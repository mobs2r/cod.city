// Synthetic UI fixtures only: never contacts Omerta or grants live inventory.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:4189';
const server = spawn(process.execPath, ['server.mjs', '--host', '127.0.0.1', '--port', '4189'], { cwd: new URL('..', import.meta.url), windowsHide: true, stdio: 'ignore', env: { ...process.env, PORT: '' } });
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + '/api/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  for (const headers of [{ 'Content-Type': 'application/json' }, { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }]) {
    if ((await fetch(origin + '/api/account/prestige', { method:'POST', headers, body:'{}' })).status !== 403) throw Error('Cross-origin prestige mutation was accepted');
  }
  browser = await chromium.launch({ headless:true, executablePath:process.env.BROWSER_EXECUTABLE });
  const page = await browser.newPage({ viewport:{ width:1100, height:800 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let equip = 0, prestige = 0;
  const locker = { progress:{ level:40, prestige:0, prestige_available:true }, customization:{}, items:[{ instance_id:'12345678-1234-4234-8234-123456789000', name:'MP5K | Mint Condition', rarity:'Rare', slot:'weapon:mp5k', equipped:false }] };
  await page.route('**/api/account', r => r.fulfill({ json:{ locker } }));
  await page.route('**/api/customization/catalog', r => r.fulfill({ json:{ images:[] } }));
  await page.route('**/api/account/equip', r => { equip++; locker.items[0].equipped = !!r.request().postDataJSON().instance_id; return r.fulfill({ json:{} }); });
  await page.route('**/api/account/prestige', r => {
    prestige++; if (r.request().postDataJSON().expected_prestige !== 0) throw Error('Missing prestige retry guard');
    locker.progress = { level:1, prestige:1, prestige_available:false };
    return r.fulfill({ json:{ progress:locker.progress, reward:{ name:'MP5K | Mint Condition' } } });
  });
  await page.goto(origin + '/api/health');
  await page.setContent('<html><head><link rel="stylesheet" href="/web/locker-menu.css"></head><body style="margin:24px;background:#10221e;color:#e3f5ed;font:16px system-ui"><main></main></body></html>');
  await page.evaluate(async () => { const { mountLockerMenu } = await import('/web/locker-menu.mjs'); window.disposeLocker = mountLockerMenu(document.querySelector('main'), { storage:localStorage }); });
  await page.getByRole('button', { name:'Equip', exact:true }).click();
  await page.getByRole('button', { name:'Unequip', exact:true }).waitFor();
  await page.getByRole('button', { name:'Enter prestige…' }).click();
  await page.getByRole('button', { name:'Cancel', exact:true }).click();
  if (prestige) throw Error('Cancel performed a prestige');
  await page.getByRole('button', { name:'Enter prestige…' }).click();
  await page.getByRole('button', { name:'Confirm prestige' }).click();
  await page.getByText('PRESTIGE 1 · RANK 1/40').waitFor();
  await page.getByRole('button', { name:'Unequip', exact:true }).waitFor();
  if (prestige !== 1 || equip !== 1) throw Error('Duplicate award or lost equipped item');
  for (const width of [360, 1100, 1920]) {
    await page.setViewportSize({ width, height:800 });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error('Inventory overflows ' + width);
  }
  if (process.env.LOCKER_SCREENSHOT) await page.screenshot({ path:process.env.LOCKER_SCREENSHOT });
  await page.evaluate(() => disposeLocker());
  if (errors.length) throw Error(errors.join('\n'));
  console.log('Inventory equip, prestige confirmation, retained ownership, narrow/wide layouts and mutation origin checks passed.');
} finally { await browser?.close(); server.kill(); }
