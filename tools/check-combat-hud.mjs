// Layout/DOM coverage without private assets. Does not claim native gameplay QA.
// All outputs and browser temp files stay under the caller's D: workspace.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const routes = new Map(['dedicated-presentation.mjs', 'combat-feedback.mjs', 'dedicated-hud.css'].map(name => [`/web/game/${name}`, new URL(`../web/game/${name}`, import.meta.url)]));
const server = createServer(async (req, res) => {
  const file = routes.get(req.url);
  if (!file) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><style>html,body{margin:0;background:#172923}.city-match{position:relative;width:100vw;height:100vh}</style><link rel="stylesheet" href="/web/game/dedicated-hud.css"><main class="city-match is-dedicated is-captured"><div class="dedicated-hud"></div></main>'); return; }
  try { res.writeHead(200, { 'Content-Type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }); res.end(await readFile(file)); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE });
  const page = await browser.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.evaluate(async () => {
    const { createDedicatedHud } = await import('/web/game/dedicated-presentation.mjs');
    window.qa = { time: 0, hud: document.querySelector('.dedicated-hud'), player: { id: 'one', health: 100, maxHealth: 100, points: 12350, kills: 42, deaths: 1, stance: 'stand', dive: 'none', velocity: [0, 0, 0], weapon: { weapon: 'm1911_zm', clip: 8, stock: 32, clipSize: 8, phase: 'ready' }, offhand: { frag_grenade_zm: 4, zombie_cymbal_monkey: 3 } }, snapshot: { mode: 'zombies', phase: 'active', completedRounds: 7, zombies: { round: 8, alive: 12 } }, frame: { camera: { pointer: null, adsBlend: 0 } } };
    qa.view = createDedicatedHud(qa.hud, { now: () => qa.time });
    qa.hud.querySelector('[data-capture]').hidden = true;
    qa.render = () => qa.view.render(qa.snapshot, qa.player, qa.frame, { status: 'playing' }); qa.render();
  });
  for (const [width, height] of [[640, 360], [1280, 720], [1920, 1080], [3840, 2160]]) {
    await page.setViewportSize({ width, height });
    const bounds = await page.evaluate(() => [...document.querySelectorAll('.dedicated-status,.dedicated-vitals,.dedicated-ammo')].map(el => { const r = el.getBoundingClientRect(); return { name: el.className, left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
    for (const b of bounds) assert.ok(b.left >= 0 && b.top >= 0 && b.right <= width && b.bottom <= height, `${b.name} leaves ${width}x${height}`);
    assert.ok(bounds[1].right < bounds[2].left, 'vitals/ammo overlap');
    console.log(`HUD fits ${width}x${height}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => { qa.hud.querySelector('[data-capture]').hidden = false; });
  assert.equal(await page.evaluate(() => document.elementFromPoint(640, 360).tagName), 'MAIN', 'instruction text must let capture clicks reach the game');
  assert.equal(await page.locator('[data-wii-connect]').evaluate(e => getComputedStyle(e).pointerEvents), 'auto');
  await page.evaluate(() => { qa.hud.querySelector('[data-capture]').hidden = true; });
  await page.evaluate(() => { qa.frame.camera.pointer = { x: .5, y: -.25 }; qa.render(); });
  assert.equal(await page.locator('.dedicated-reticle').evaluate(e => e.style.left), '75%');
  assert.equal(await page.locator('.dedicated-reticle').evaluate(e => e.style.top), '37.5%');
  await page.evaluate(() => { qa.frame.camera.adsBlend = 1; qa.render(); });
  assert.equal(await page.locator('.dedicated-reticle').isVisible(), false);
  await page.evaluate(() => { qa.frame.camera.adsBlend = 0; qa.player.health = 25; qa.player.weapon.clip = 0; qa.player.weapon.stock = 0; qa.render(); });
  assert.equal(await page.locator('[data-health]').textContent(), '25');
  assert.equal(await page.locator('.combat-ammo-cue').textContent(), 'NO AMMO');
  assert.ok(Number(await page.locator('.dedicated-damage').evaluate(e => e.style.opacity)) > 0);
  await page.evaluate(() => { qa.view.event({ type: 'round_start', round: 9 }, 'one'); qa.render(); });
  assert.equal(await page.locator('.dedicated-announcement').isVisible(), true);
  await page.evaluate(() => { qa.time = 2700; qa.render(); });
  assert.equal(await page.locator('.dedicated-announcement').isVisible(), false);
  await page.evaluate(() => { qa.view.event({ type: 'hit_confirm', player: 'someone-else', killed: true }, 'one'); qa.render(); });
  assert.equal(await page.locator('.combat-confirm').getAttribute('data-active'), null);
  await page.evaluate(() => { qa.view.event({ type: 'hit_confirm', player: 'one', killed: true, hitLocation: 'head' }, 'one'); qa.render(); });
  assert.equal(await page.locator('.combat-confirm').getAttribute('data-head'), 'true');
  await page.evaluate(() => { qa.player.health = 0; qa.player.reviveProgress = 1; qa.player.reviveDuration = 2; qa.render(); });
  assert.equal(await page.locator('[data-hint]').textContent(), 'BEING REVIVED · hold on');
  assert.equal(await page.locator('.dedicated-revive i').evaluate(e => e.style.transform), 'scaleX(0.5)');
  await page.evaluate(() => { qa.snapshot.phase = 'ended'; qa.render(); });
  assert.equal(await page.locator('.dedicated-result').isVisible(), true);
  assert.equal(await page.locator('.dedicated-hint').isVisible(), false);
  assert.match(await page.locator('[data-verification]').textContent(), /NOT ADDED TO LEADERBOARDS/);
  assert.deepEqual(errors, []);
  console.log('HUD pointer/ADS, damage, empty ammo, round banners, server hit filtering, revive and result states passed.');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
