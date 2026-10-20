// Headless browser runs for the AI thread: launches a local Chrome/Edge with
// its own throwaway profile, drives the cod.city shell into a Kino match over
// the DevTools protocol (trusted clicks, so pointer lock works) and runs a
// scenario module against the page. Screenshots go to build/screenshots/ai-*.png.
//   node tools/ai-browser-run.mjs <scenario.mjs> [--url http://127.0.0.1:4175/] [--headed]
// The scenario's default export receives { evaluate, click, clickText, key, mouseMove, screenshot, sleep, log }.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const args = process.argv.slice(2), scenarioPath = args.find(a => !a.startsWith('--') && !/^https?:/.test(a));
const url = args[args.indexOf('--url') + 1]?.startsWith('http') ? args[args.indexOf('--url') + 1] : 'http://127.0.0.1:4175/';
const headed = args.includes('--headed'), port = 9333 + Math.floor(Math.random() * 500);
const root = new URL('../', import.meta.url);
const browsers = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', '/usr/bin/chromium', '/opt/pw-browsers/chromium'].filter(Boolean);
const exe = browsers.find(p => existsSync(p));
if (!exe) throw new Error('No local Chrome/Edge found (set CHROME_PATH).');
const qaTemp = new URL('../build/browser-profiles/', root);
await mkdir(qaTemp, { recursive: true });
const profile = await mkdtemp(join(fileURLToPath(qaTemp), 'cod-city-ai-'));
const proc = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, ...(headed ? [] : ['--headless=new']), '--window-size=1280,720', '--no-first-run', '--no-default-browser-check',
  ...(args.includes('--swiftshader') ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu'] : []), '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let ws, nextId = 1; const pending = new Map();
async function connect() {
  for (let i = 0; i < 60; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const page = list.find(t => t.type === 'page'); if (page) return page.webSocketDebuggerUrl; } catch {}
    await sleep(250);
  }
  throw new Error('Browser DevTools did not come up.');
}
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
async function evaluate(expression) {
  // An expression returns its value; otherwise statements return their last one.
  const s = expression.trim().replace(/;$/, '');
  let r = await send('Runtime.evaluate', { expression: `(async () => (${s}))()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails && /SyntaxError/.test(r.exceptionDetails.exception?.description ?? '')) {
    const cut = s.lastIndexOf(';'), body = /\breturn\b/.test(s) ? s : cut < 0 ? `return (${s})` : `${s.slice(0, cut + 1)} return (${s.slice(cut + 1)})`;
    r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
  }
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function click(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}
async function clickText(text, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const box = await evaluate(`const b=[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim()===${JSON.stringify(text)} && b.offsetParent!==null); if(!b) return null; const r=b.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]`);
    if (box) { await click(box[0], box[1]); await sleep(1200); return true; }
    await sleep(300);
  }
  const visible = await evaluate(`[...document.querySelectorAll('button')].filter(b=>b.offsetParent!==null).map(b=>(b.getAttribute('aria-label')||b.textContent).trim()).join(' | ')`);
  throw new Error(`Button ${text} did not appear. Visible: ${visible}`);
}
async function mouseMove(dx, dy = 0) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640 + dx, y: 360 + dy }); }
async function key(code, down = true) { await send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: code.replace(/^Key/, '').toLowerCase() }); }
async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(new URL('build/screenshots/', root), { recursive: true });
  const file = new URL(`build/screenshots/ai-${name}.png`, root); await writeFile(file, Buffer.from(data, 'base64')); log('screenshot', file.pathname.split('/').pop()); return file;
}

try {
  ws = new WebSocket(await connect());
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') log('console.error', m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)); else if (m.method === 'Runtime.exceptionThrown') log('exception', m.params.exceptionDetails.exception?.description?.slice(0, 300)); };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable'); await send('Page.enable');
  // --stale-manifest: while another thread is mid-rebuild of a build tool the
  // server refuses /api/native-kino; this test browser alone is then served the
  // last verified manifest as-is (runtime binaries are still hash-checked by the client).
  if (args.includes('--stale-manifest')) {
    const { readFile } = await import('node:fs/promises');
    const kino = Buffer.from(await readFile(new URL('build/native-database-status.json', root))).toString('base64');
    const mp = Buffer.from(await readFile(new URL('build/native-mp-status.json', root))).toString('base64');
    const t4 = Buffer.from(await readFile(new URL('build/native-t4-status.json', root)).catch(() => Buffer.from('{}'))).toString('base64');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/native-kino' }, { urlPattern: '*/api/native-mp*' }, { urlPattern: '*/api/native-t4' }] });
    const prev = ws.onmessage;
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === 'Fetch.requestPaused') { const u = m.params.request.url; send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: /native-mp/.test(u) ? mp : /native-t4/.test(u) ? t4 : kino }); return; } prev(e); };
  }
  // --playlist <id>: the saved multiplayer playlist (e.g. director) before the menus load.
  // --map <mode>=<source:map> (e.g. multiplayer=SC7E52:mp_mountain): the saved map pick.
  if (args.includes('--playlist') || args.includes('--map')) {
    const id = args.includes('--playlist') ? args[args.indexOf('--playlist') + 1] : null, [mode, map] = args.includes('--map') ? args[args.indexOf('--map') + 1].split('=') : [];
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { const k = 'cod.city.match-setup.v1', s = JSON.parse(localStorage.getItem(k) || '{}'); ${id ? `s.playlist = ${JSON.stringify(id)};` : ''} ${mode ? `s.maps = { ...(s.maps || {}), [${JSON.stringify(mode)}]: ${JSON.stringify(map)} };` : ''} localStorage.setItem(k, JSON.stringify(s)); } catch {}` });
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(3000);
  // Each menu step is retried until the next control shows (menus animate in).
  const visibleButton = t => evaluate(`!![...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim()===${JSON.stringify(t)} && b.offsetParent!==null)`);
  // --no-launch: stay on the page (scenarios that load their own runtime, e.g. the WaW session smoke test).
  if (args.includes('--no-launch') && scenarioPath) { const scenario = (await import(pathToFileURL(resolve(scenarioPath)).href)).default; await scenario({ evaluate, click, clickText, key, mouseMove, screenshot, sleep, log, send }); throw Object.assign(new Error('done'), { done: true }); }
  await clickText('Enter cod.city');
  for (let i = 0; i < 6 && await visibleButton('Enter cod.city'); i++) { await sleep(800); if (await visibleButton('Enter cod.city')) await clickText('Enter cod.city'); }
  const channel = args[args.indexOf('--channel') + 1] && args.includes('--channel') ? args[args.indexOf('--channel') + 1] : 'ZOMBiES';
  // Channel preview -> lobby ('Start', or 'Play' in the multiplayer lobby) -> 'Play preview' when the lobby asks.
  // Click the furthest-along visible control until the launch begins (no button of the chain remains).
  for (let i = 0; i < 14; i++) {
    let next = null; for (const b of ['Play preview', 'Play', 'Start', 'Open ' + channel]) if (await visibleButton(b)) { next = b; break; }
    if (!next || (next === 'Open ' + channel && i > 0 && await evaluate('!!(window.__codCityMp || window.__codCityKino)'))) break;
    // --unlimited-points: tick the lobby's test-build checkbox before launching.
    if (next === 'Play preview' && args.includes('--unlimited-points')) await evaluate(`(() => { const c = document.querySelector('#test-unlimited-points'); if (c && !c.checked) c.click(); return !!c; })()`);
    await clickText(next); await sleep(900);
    if (next === 'Play preview' || (next === 'Play' && !(await visibleButton('Play preview')) && !(await visibleButton('Play')))) break;
  }
  log('launching Kino');
  const end = Date.now() + 240000;
  const ready = args.includes('--channel') ? 'window.__codCityMp || window.__codCityKino || (window.__codCityCampaign && window.__codCityCampaign.report)' : 'window.__codCityZombies';
  while (Date.now() < end && !(await evaluate('!!(' + ready + ')'))) {
    const err = await evaluate(`(document.querySelector('#mode-view')?.innerText.match(/[^\\n]*(failed|unavailable)[^\\n]*/i)||[null])[0]`);
    if (err) throw new Error('Launch failed: ' + err);
    await sleep(1000);
  }
  if (!(await evaluate('!!(' + ready + ')'))) throw new Error('The match never started (' + ready + '). Buttons: ' + await evaluate(`[...document.querySelectorAll('button')].filter(b=>b.offsetParent!==null).map(b=>(b.getAttribute('aria-label')||b.textContent).trim()).join(' | ')`) + ' Text: ' + await evaluate(`document.body.innerText.slice(0, 600)`));
  await sleep(1500); await click(640, 360); await sleep(500);
  log('in match; pointer lock:', await evaluate('document.pointerLockElement?.tagName ?? null'));
  if (scenarioPath) {
    const scenario = (await import(pathToFileURL(resolve(scenarioPath)).href)).default;
    await scenario({ evaluate, click, clickText, key, mouseMove, screenshot, sleep, log, send });
  }
} catch (error) { if (!error.done) throw error; } finally {
  try { ws?.close(); } catch {}
  proc.kill(); await sleep(500); await rm(profile, { recursive: true, force: true }).catch(() => {});
}
