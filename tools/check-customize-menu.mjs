// Headless click-through for the Customize tile and full-screen menu.
// Retail discs are not required: the page still has to open, focus, and switch categories.
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const outDir = '/opt/cursor/artifacts';
const debugPort = 9223;
const grant = {
  schema: 1, accountVerified: true, identity: { sessionShared: true },
  access: { status: 'verified', expiresAt: Date.now() + 86_400_000, titles: Object.fromEntries(['cod3', 'cod4', 'waw', 'black-ops', 'mw3'].map(id => [id, { status: 'verified', provider: 'steam' }])) },
};
const profile = { schema: 1, name: 'Player', xp: 4000, career: { weapons: { mp5k_zm: { kills: 4, xp: 120 } } }, zombieRecords: [] };

const chrome = spawn('google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${debugPort}`, '--user-data-dir=/tmp/chrome-customize',
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });

let seq = 0;
function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  const listeners = new Map();
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve({
      on(method, fn) { listeners.set(method, [...(listeners.get(method) ?? []), fn]); },
      send(method, params = {}) {
        const id = ++seq;
        ws.send(JSON.stringify({ id, method, params }));
        return new Promise((ok, fail) => pending.set(id, { ok, fail }));
      },
      close() { ws.close(); },
    }));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { ok, fail } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) fail(new Error(message.error.message));
        else ok(message.result ?? {});
      } else if (message.method) for (const fn of listeners.get(message.method) ?? []) fn(message.params);
    });
  });
}

async function json(path) {
  for (let i = 0; i < 40; i++) {
    try { const response = await fetch('http://127.0.0.1:' + debugPort + path); if (response.ok) return response.json(); }
    catch { /* Chrome is still opening its port. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Chrome debugging port did not open');
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let failed = false;
try {
  const version = await json('/json/version');
  const browser = await connect(version.webSocketDebuggerUrl);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const list = await json('/json/list');
  const page = list.find(entry => entry.id === targetId);
  const session = await connect(page.webSocketDebuggerUrl);
  const logs = [];
  session.on('Runtime.consoleAPICalled', params => logs.push(params.args.map(arg => arg.value ?? arg.description).join(' ')));
  session.on('Runtime.exceptionThrown', params => logs.push(params.exceptionDetails?.text + ' ' + (params.exceptionDetails?.exception?.description ?? '')));
  session.on('Fetch.requestPaused', params => {
    const url = params.request.url;
    if (url.includes('/api/access/status')) {
      session.send('Fetch.fulfillRequest', {
        requestId: params.requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(grant)).toString('base64'),
      }).catch(error => logs.push(String(error)));
    } else session.send('Fetch.continueRequest', { requestId: params.requestId }).catch(error => logs.push(String(error)));
  });
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  await session.send('Fetch.enable', { patterns: [{ urlPattern: '*api/access/status*', requestStage: 'Request' }] });
  await session.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem('cod.city.profile.v1', ${JSON.stringify(JSON.stringify(profile))});` +
      `localStorage.setItem('cod.city.customization.v1', ${JSON.stringify(JSON.stringify({ playercard: { name: 'Local Player' } }))});`,
  });
  await mkdir(outDir, { recursive: true });
  async function evaluate(expression) {
    const result = await session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + (result.exceptionDetails.exception?.description ?? expression));
    return result.result?.value;
  }
  async function waitFor(expression, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await evaluate(expression)) return;
      await sleep(150);
    }
    throw new Error('Timed out waiting for ' + expression);
  }
  async function shot(name) {
    const image = await session.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(outDir + '/' + name + '.png', Buffer.from(image.data, 'base64'));
  }
  async function size(width, height) {
    await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
    await sleep(250);
  }
  await size(1280, 720);
  await session.send('Page.navigate', { url: base });
  await waitFor('document.querySelector("#enter-city") != null && document.querySelectorAll("[data-mode]").length > 3', 15000);
  const boot = await evaluate(`({ hidden: document.hidden, channels: document.querySelectorAll('[data-mode]').length, inert: document.querySelector('#game-shell')?.hasAttribute('inert') })`);
  console.log('BOOT', JSON.stringify(boot));
  await evaluate('document.querySelector("#enter-city").click()');
  await waitFor('document.querySelector("#game-shell") && !document.querySelector("#game-shell").hasAttribute("inert")', 8000);
  await waitFor('!!document.querySelector("[data-mode=customize]")');
  await evaluate('document.querySelector("[data-mode=customize]").click()');
  await waitFor('!!document.querySelector("#channel-start") && !!document.querySelector("#customize-tile-preview")');
  await sleep(600);
  const tile = await evaluate(`(() => {
    const dialog = document.querySelector('#mode-dialog');
    const view = document.querySelector('#mode-view');
    const canvas = document.querySelector('#customize-tile-preview');
    const back = document.querySelector('#channel-back');
    const box = back.getBoundingClientRect();
    return { overflow: getComputedStyle(dialog).overflow, viewOverflow: getComputedStyle(view).overflow, pointer: getComputedStyle(canvas).pointerEvents, caption: document.querySelector('#customize-tile-caption')?.textContent ?? '', back: box.width > 0 && box.bottom <= window.innerHeight && box.top >= 0, start: !!document.querySelector('#channel-start') };
  })()`);
  console.log('TILE', JSON.stringify(tile));
  if (tile.overflow !== 'hidden' || tile.viewOverflow !== 'hidden' || tile.pointer !== 'none' || !tile.back) failed = true;
  await shot('customize-tile-1280');
  await evaluate('document.querySelector("#channel-start").click()');
  await waitFor('!!document.querySelector(".customize-menu")');
  await sleep(400);
  const categories = await evaluate('[...document.querySelectorAll(".customize-cats button")].map(button => button.textContent)');
  console.log('CATEGORIES', categories.join(', '));
  await shot('customize-menu-character-1280');
  for (const id of ['outfit', 'weapon', 'emotes', 'crosshair', 'card']) {
    await evaluate(`document.querySelector('[data-customize-category="${id}"]')?.click()`);
    await sleep(200);
  }
  await shot('customize-menu-card-1280');
  await evaluate(`document.querySelector('[data-group="skin"][data-id="3"]')?.click() || document.querySelector('[data-customize-category="character"]').click()`);
  await sleep(150);
  await size(900, 700);
  await shot('customize-menu-900');
  await size(480, 800);
  await evaluate(`document.querySelector('[data-customize-category="outfit"]')?.click()`);
  await sleep(200);
  await shot('customize-menu-480');
  const menu = await evaluate(`(() => {
    const root = document.querySelector('.customize-menu');
    const scroll = document.querySelector('.customize-scroll');
    return { menuOverflow: getComputedStyle(root).overflow, scroll: scroll ? getComputedStyle(scroll).overflowY : '', categories: document.querySelectorAll('.customize-cats button').length, focused: document.activeElement?.tagName ?? '' };
  })()`);
  console.log('MENU', JSON.stringify(menu));
  if (menu.menuOverflow !== 'hidden' || categories.length < 6) failed = true;
  if (logs.length) console.log('LOGS', logs.slice(0, 12).join('\n'));
  session.close();
  browser.close();
} catch (error) {
  console.error(String(error));
  failed = true;
} finally {
  chrome.kill('SIGKILL');
}
if (failed) process.exit(1);
