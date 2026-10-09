import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createDebugFire } from '../web/game/debug-fire.mjs';

// fire() runs the real trigger path: the inventory spends a round, traces the
// shot and calls onShot, whose handler emits 'player_fire' exactly as for a click.
const STATS = { m1911_zm: { clipSize: 8, startRounds: 32, maxRounds: 80, damage: 20, fireTime: 96, reloadTime: 1630, raiseTime: 100, dropTime: 100, fireType: 1, shotCount: 1 } };
function rig() {
  const events = [], debugFire = createDebugFire(), traces = [];
  const inventory = createInventory({ stats: STATS, trace: r => { traces.push(r); return { fraction: .5, normal: [-1, 0, 0], contents: 1, surfaceFlags: 0 }; },
    onShot: shot => { debugFire.shot(shot); events.push(['player_fire', { origin: shot.origin, dir: shot.dir, weapon: shot.weapon }]); } });
  inventory.give('m1911_zm');
  const player = { position: [0, 0, 0], eyeHeight: 60, sprint: false, dive: 'none' };
  const step = (packet = { yaw: 0, pitch: 0, pressed: {} }) => { packet = debugFire.packet(packet); const w = inventory.step(packet, 1 / 60, player); debugFire.settle(w); return w; };
  return { events, debugFire, inventory, traces, step };
}

test('fire() waits for the raise, then fires one real shot and emits player_fire', async () => {
  const { events, debugFire, inventory, traces, step } = rig();
  const result = debugFire.fire();
  for (let i = 0; i < 30; i++) step();
  const shot = await result;
  assert.equal(shot.fired, true); assert.equal(shot.weapon, 'm1911_zm'); assert.equal(shot.hits.length, 1);
  assert.equal(inventory.state.clip, 7, 'one round spent');
  assert.equal(traces.length, 1, 'one hit trace');
  assert.equal(events.length, 1); assert.equal(events[0][0], 'player_fire');
  assert.deepEqual(events[0][1].origin, [0, 0, 60]); assert.ok(Math.abs(events[0][1].dir[0] - 1) < 1e-9); assert.equal(events[0][1].weapon, 'm1911_zm');
});

test('fire() reports fired: false when no shot can be accepted', async () => {
  const { debugFire, inventory, step } = rig();
  for (let i = 0; i < 30; i++) step();
  inventory.current.state.clip = 0; inventory.current.state.stock = 0;
  const result = debugFire.fire();
  for (let i = 0; i < 200; i++) step();
  assert.equal((await result).fired, false);
});

test('every adapter wires fire() through onShot and keeps it behind its debug guard', async () => {
  for (const [file, hook, guard] of [['kino-adapter', '__codCityKino', /preview === true && \['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(window\.location\.hostname\)\) window\.__codCityKino/], ['mp-adapter', '__codCityMp', /preview === true && \['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(window\.location\.hostname\)\) window\.__codCityMp/], ['campaign-adapter', '__codCityCampaign', /\(127\\\.0\\\.0\\\.1\|localhost\|\\\[::1\\\]\)\$\/\.test\(window\.location\?\.hostname \?\? ''\)\) window\.__codCityCampaign/]]) {
    const src = await readFile(new URL(`../web/game/${file}.mjs`, import.meta.url), 'utf8');
    assert.match(src, /debugFire\.shot\(shot\)[^\n]*fire\('player_fire'/, `${file} emits player_fire from onShot`);
    assert.match(src, /packet = debugFire\.packet\(packet\)/, `${file} feeds fire() through movement.step`);
    assert.match(src, guard, `${file} keeps ${hook} behind its debug guard`);
    assert.match(src, new RegExp(`${hook} = \\{[^]*?fire: \\(\\) => debugFire\\.fire\\(\\)`), `${file} exposes fire()`);
  }
});
