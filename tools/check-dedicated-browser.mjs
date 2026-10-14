// Private native assets and an installed Playwright are required. Starts a
// disposable loopback-only server, uses a synthetic signed QA account, and
// never records competitive standings or talks to the live Omerta service.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createOmertaIntegration, CODCITY_SESSION_COOKIE } from '../runtime/omerta-integration.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 4187, origin = `http://127.0.0.1:${port}`, secret = randomBytes(32).toString('hex');
const child = spawn(process.execPath, ['server.mjs', '--host', '127.0.0.1', '--port', String(port)], { cwd: new URL('..', import.meta.url), windowsHide: true,
  env: { ...process.env, HOST: '127.0.0.1', PORT: '', ILLICIT_API_URL: origin, CODCITY_API_SECRET: secret, CODCITY_DEDICATED_TEST: '1', CODCITY_STANDINGS_DIRECTORY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = ''; child.stdout.on('data', b => { serverLog += b; }); child.stderr.on('data', b => { serverLog += b; });
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + '/api/competitive').then(r => r.json())).available) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox'] });
  const mode = process.env.DEDICATED_MODE === 'tdm' ? 'tdm' : 'zombies';
  const menu = process.env.DEDICATED_MENU === '1';
  let gestures = Promise.resolve();
  await Promise.all(Array.from({ length: mode === 'tdm' || menu ? 2 : 1 }, async (_, index) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const account = { linkId: `12345678-1234-4234-8234-12345678900${index}`, name: 'Dedicated QA ' + index };
  const token = createOmertaIntegration({ apiKey: secret }).setCookie(account).split(';')[0].split('=')[1];
  await page.context().addCookies([{ name: CODCITY_SESSION_COOKIE, value: token, url: origin }]);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  if (menu) {
    console.log('Opening the actual channel menu for player ' + index);
    await page.goto(origin + '/?dedicated=1');
    await page.locator('#enter-city').click();
    await page.locator(`[data-mode="${mode === 'tdm' ? 'multiplayer' : 'zombies'}"]`).click();
    await page.locator('#channel-start').click();
    if (mode === 'tdm') await page.locator('[data-go="find"]').click();
    await page.locator(`[data-find="${mode}"]`).click();
    await page.waitForSelector('.dedicated-hud', { timeout: 90000 });
    await page.evaluate(async () => { const { matchNet } = await import('/web/game/match-net.mjs'); window.qa = { client: matchNet().dedicated }; });
    await page.waitForFunction(() => window.qa.client.status === 'playing', null, { timeout: 90000 });
    // Real input needs focus and the initial weapon raise to finish. Serialize
    // gestures so two headless pages cannot steal focus from each other.
    gestures = gestures.then(async () => {
      await page.bringToFront();
      await page.waitForFunction(() => qa.client.player.weapon.phase === 'ready');
      await page.locator('.city-match canvas').click();
      await new Promise(resolve => setTimeout(resolve, 200));
      await page.mouse.down(); await new Promise(resolve => setTimeout(resolve, 200)); await page.mouse.up();
      await page.waitForFunction(() => qa.client.player.weapon.shots > 0);
      if (!await page.locator('.match-chat').count() || !await page.locator('.match-watermark').count()) throw Error('Shared chat or brand watermark missing from the menu launch.');
      if (!await page.locator('.match-watermark').evaluate(e => getComputedStyle(e).position === 'fixed' && Number(getComputedStyle(e).zIndex) >= 3200)) throw Error('Brand watermark is not above the game canvas.');
      await page.keyboard.press('y');
      await page.getByRole('combobox', { name: 'Chat message' }).fill('Dedicated QA ready ' + index);
      await page.getByRole('combobox', { name: 'Chat message' }).press('Enter');
      await page.locator('.match-chat-feed').getByText('Dedicated QA ready ' + index, { exact: false }).waitFor();
    });
    await gestures;
  } else {
  await page.goto(origin + '/api/health');
  await page.setContent('<html><body style="margin:0"><main style="position:relative;width:1280px;height:720px"><canvas style="width:100%;height:100%"></canvas></main></body></html>');
  console.log('Loading browser presentation and authoritative ' + mode + '…');
  await page.evaluate(async mode => {
    const { createDedicatedClient } = await import('/web/game/dedicated-client.mjs');
    const { createDedicatedAdapter } = await import('/web/game/dedicated-adapter.mjs');
    const { FPSController } = await import('/web/game/fps-controller.mjs');
    const listeners = new Set(), socket = new WebSocket(location.origin.replace('http', 'ws') + '/api/matchmaking');
    const welcome = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('No dedicated welcome')), 60000);
      socket.addEventListener('message', e => { const m = JSON.parse(e.data); for (const fn of listeners) fn(m); if (m.type === 'dedicated_ready') { clearTimeout(timeout); resolve(m); } });
    });
    await new Promise(resolve => socket.addEventListener('open', resolve));
    socket.send(JSON.stringify({ type: 'search', dedicated: true, partySize: 1, playlist: { id: mode } }));
    const client = createDedicatedClient({ initial: await welcome, send: m => socket.send(JSON.stringify(m)), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); } });
    const adapter = createDedicatedAdapter();
    const initial = await adapter.initialize({ mode: mode === 'zombies' ? 'zombies' : 'multiplayer', mapId: mode === 'zombies' ? 'zombie_theater' : 'mp_nuked', player: { appearance: {} } }, null, { canvas: document.querySelector('canvas'), netLink: { dedicated: client } });
    adapter.setCaptured(true);
    const controller = new FPSController({ ...initial.controllerSettings, movement: adapter.movement });
    let previous = performance.now(), elapsed = 0;
    const draw = now => { const dt = Math.max(0, Math.min(.05, (now - previous) / 1000)); previous = now; if (client.status === 'playing') elapsed += dt;
      adapter.render(controller.advance({ active: true, moveY: elapsed < 1 ? 1 : 0, fire: elapsed > 3 && elapsed < 3.1, throwLethal: elapsed > 6 && elapsed < 6.1 }, dt));
      window.qaFrame = requestAnimationFrame(draw);
    }; window.qaFrame = requestAnimationFrame(draw); window.qa = { client, adapter, socket };
  }, mode);
  }
  console.log('Browser is running; checking snapshots, controls and HUD…');
  await page.waitForFunction(() => window.qa.client.snapshot.tick >= 600 || window.qa.client.result, null, { timeout: 30000 });
  if (process.env.DEDICATED_UNTIL_END === '1') {
    console.log('Waiting for the native Zombies to finish the unattended round…');
    await page.waitForFunction(() => !!window.qa.client.result, null, { timeout: 150000 });
  }
  const result = await page.evaluate(() => ({ status: qa.client.status, tick: qa.client.snapshot.tick, phase: qa.client.snapshot.phase, reason: qa.client.snapshot.reason, eligible: qa.client.snapshot.eligible,
    round: qa.client.snapshot.zombies?.round, points: qa.client.player.points, grenades: qa.client.player.offhand, weapon: qa.client.player.weapon, hud: document.querySelector('.dedicated-hud').textContent }));
  if (process.env.DEDICATED_SCREENSHOT && index === 0) await page.screenshot({ path: process.env.DEDICATED_SCREENSHOT });
  console.log(JSON.stringify({ result, errors }));
  const expected = process.env.DEDICATED_UNTIL_END === '1' ? result.phase === 'ended' && result.reason === 'defeated' : result.phase === 'active';
  if (errors.length || !expected || result.tick < 600 || result.eligible || result.weapon.shots < 1) throw Error('Dedicated browser smoke failed.');
  }));
} catch (error) { console.error(serverLog); throw error; }
finally { await browser?.close(); child.kill(); }
