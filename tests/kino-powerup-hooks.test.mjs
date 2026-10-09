import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBarriers, CARPENTER_CHUNK_SECONDS } from '../web/game/kino-barriers.mjs';
import { createMysteryBox } from '../web/game/kino-box.mjs';
import { createInventory, meleeTrace, methodOfDeath, MELEE_TRACE_OFFSETS, MELEE_RANGE } from '../web/game/kino-weapon.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createOffhand } from '../web/game/kino-buyables.mjs';
import { createHudEventState, POWERUP_LABELS, BANNER_SECONDS } from '../web/game/kino-hud-events.mjs';

// Optional AI hooks (zombies-ai feature-detects each): Carpenter, Max Ammo,
// Fire Sale, HUD powerup/notice/dog events and melee / explosive MODs.
const board = (model, x) => ({ model, origin: [x, 0, 100], angles: [0, 0, 0], noteworthy: String(model), parameters: 'board' });
const win = (name, x) => ({ name, origin: [x, 0, 100], angles: [0, 90, 0], cost: 10, trigger: { origin: [x, 40, 100], radius: 36, height: 64 }, chunks: [1, 2, 3].map(i => board(x * 10 + i, x)) });
const step = (thing, ctx, s) => { for (let t = 0; t < s; t += 1 / 60) thing.step(1 / 60, ctx); };

test('Carpenter repairs the closest window first, one board per network frame + .05 s', () => {
  const b = createBarriers({ windows: [win('far', 2000), win('near', 100)], random: () => 0 });
  b.tear(0, 3); b.tear(1, 3); step(b, {}, 4);
  assert.equal(b.state.destroyed, 6);
  assert.equal(b.repairAll({ origin: [0, 0, 100] }), 6);
  step(b, {}, CARPENTER_CHUNK_SECONDS * 2.5); // three boards started, all from the near window
  assert.deepEqual(b.windows[1].chunks.map(c => c.state).filter(s => s !== 'destroyed').length, 3);
  assert.ok(b.windows[0].chunks.every(c => c.state === 'destroyed'), 'the far window waits its turn');
  let done = null; b.repairAll({ origin: [0, 0, 100], onDone: n => { done = n; } });
  step(b, {}, 3);
  assert.ok(b.windows.every(w => w.chunks.every(c => c.state === 'repaired'))); assert.equal(b.repairing, false); assert.ok(done >= 3);
});

const gun = { clipSize: 8, fireTime: 100, damage: 20, startRounds: 32, maxRounds: 80, raiseTime: 0, dropTime: 0, reloadTime: 1000, weaponType: 0, weaponClass: 4, rifleBullet: false };
test('Max Ammo gives max reserve to both slots and the offhands, clips untouched', () => {
  const stats = { m1911_zm: gun, ak74u_zm: { ...gun, clipSize: 20, startRounds: 160, maxRounds: 200 }, frag_grenade_zm: { startRounds: 2, maxRounds: 4 } };
  const inv = createInventory({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1] }) }), hands = createOffhand(stats);
  inv.give('m1911_zm'); inv.give('ak74u_zm'); hands.giveStart('frag_grenade_zm');
  inv.weapons; const before = inv.weapons.map(w => w.clip);
  assert.deepEqual(inv.maxAmmo(), ['m1911_zm', 'ak74u_zm']); assert.deepEqual(hands.maxAmmo(), ['frag_grenade_zm']);
  assert.deepEqual(inv.weapons.map(w => w.stock), [80, 200]); assert.deepEqual(inv.weapons.map(w => w.clip), before); assert.equal(hands.count('frag_grenade_zm'), 4);
});

function boxFixture() {
  const weapons = { m1911_zm: { inBox: false }, spas_zm: { inBox: true }, galil_zm: { inBox: true }, famas_zm: { inBox: true }, hk21_zm: { inBox: true }, hs10_zm: { inBox: true }, commando_zm: { inBox: true } };
  const piece = x => ({ model: null, origin: [x, 0, 0], angles: [0, 90, 0] });
  const chests = ['a_chest', 'b_chest', 'c_chest', 'start_chest'].map((name, i) => ({ name, origin: [i * 500, 0, 20], cost: 950, startExclude: false, lid: piece(i * 500), org: piece(i * 500), box: piece(i * 500), rubble: [piece(i * 500)] }));
  const stats = {}; for (const n of Object.keys(weapons)) stats[n] = gun;
  return { map: { weapons, chests, box: { randomStart: true, limited: {} } }, stats };
}
test('Fire Sale shows every chest at 10 points, no joker, then removes the temporary chests', () => {
  const { map, stats } = boxFixture(), box = createMysteryBox({ map, random: () => .99 });
  const inventory = createInventory({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1] }) }); inventory.give('m1911_zm');
  const ctx = { inventory, economy: createKinoEconomy({ start: 1000 }), offhand: createOffhand(stats) };
  assert.equal(box.moves, 0); assert.equal(box.interactables.filter(i => i.enabled()).length, 1);
  assert.equal(box.fireSale(6), true); assert.equal(box.fireSaleActive, true);
  const open = box.interactables.filter(i => i.enabled());
  assert.equal(open.length, 4); assert.ok(open.every(i => /Cost: 10\]/.test(i.hint(ctx))));
  const temp = open.find(i => i.label !== `Mystery Box (${box.state.activeChest})`);
  { const { spin, ...r } = temp.use(ctx); assert.deepEqual(r, { bought: true, kind: 'box', cost: 10 }); assert.equal(spin.joker, false, 'no joker during a Fire Sale'); } assert.equal(ctx.economy.points, 990);
  step(box, ctx, 4.5); assert.equal(box.state.phase, 'offer', 'joker chance is -1 during a fire sale');
  step(box, ctx, 2); // timer ends while the temporary chest is still offering
  assert.equal(box.fireSaleActive, false); assert.ok(temp.enabled(), 'remove_temp_chest waits for the user');
  step(box, ctx, 12); // offer times out, chest closes
  step(box, ctx, 4);
  assert.equal(box.interactables.filter(i => i.enabled()).length, 1);
  assert.ok(/Cost: 950\]/.test(box.interactables.find(i => i.enabled()).hint(ctx)));
});

test('HUD events: powerup banner with the original shader, notices, dog flashes and dog rounds', () => {
  let t = 0; const hud = createHudEventState({ now: () => t });
  assert.deepEqual(hud.handle('powerup', { name: 'insta_kill' }).banner, { text: POWERUP_LABELS.insta_kill, icon: 'specialty_instakill_zombies' });
  assert.deepEqual(hud.handle('powerup', { name: 'full_ammo' }).banner, { text: 'Max Ammo!', icon: null });
  t = BANNER_SECONDS + .01; assert.equal(hud.view().banner, null);
  assert.equal(hud.handle('notice', { text: 'Power on' }).banner.text, 'Power on');
  const flash = hud.handle('dog_spawn', { origin: [1, 2, 3] }).flashes; assert.equal(flash.length, 1); assert.ok(flash[0].strength > .99);
  t += 1; assert.equal(hud.view().flashes.length, 0);
  assert.equal(hud.handle('dog_spawn', { origin: [1, 2] }).flashes.length, 0, 'malformed origins are ignored');
  assert.equal(hud.handle('round_start', { round: 5, dogs: true }).dogRound, true);
  assert.equal(hud.handle('round_end', { round: 5, dogs: true }).dogRound, false);
  assert.equal(hud.handle('round_start', { round: 6 }).dogRound, false);
});

test('knife melee: Melee_Trace offsets, meleeDamage + rand%5, MOD_MELEE; explosives get their MODs', () => {
  assert.equal(MELEE_TRACE_OFFSETS.length, 9); assert.deepEqual(MELEE_TRACE_OFFSETS[5], [1, 1]);
  const calls = [];
  const actorTrace = r => { calls.push(r); return calls.length === 4 ? { fraction: .5, normal: [-1, 0, 0], contents: 0, surfaceFlags: 0, actor: { actorId: 7, hitLocation: 'torso_upper' } } : { fraction: 1, normal: [0, 0, 1] }; };
  const hit = meleeTrace({ trace: actorTrace, eye: [0, 0, 60], yaw: 0, pitch: 0 });
  assert.equal(calls.length, 4); assert.equal(hit.actor.actorId, 7);
  assert.deepEqual(calls[0].start, [-10, 0, 60]); assert.deepEqual(calls[0].end, [MELEE_RANGE, 0, 60]);
  assert.deepEqual(calls[3].end.map(n => Math.round(n * 1000) / 1000), [64, 0, 65], 'offset { 0, .5 } * height 10 along up');
  const stats = { m1911_zm: gun, knife_zm: { clipSize: 0, fireTime: 0, damage: 0, meleeDamage: 150, meleeTime: 500, meleeDelay: 50, weaponType: 7, weaponClass: 11 } };
  const inv = createInventory({ stats, trace: r => ({ fraction: .5, normal: [-1, 0, 0], contents: 0, surfaceFlags: 0, actor: { actorId: 1 } }), random: () => .99 });
  inv.give('m1911_zm'); const player = { position: [0, 0, 0], eyeHeight: 60, sprint: false, dive: 'none' };
  inv.step({ yaw: 0, pitch: 0 }, .2, player); // raise
  inv.step({ yaw: 0, pitch: 0, pressed: { melee: true } }, 1 / 60, player); assert.equal(inv.state.phase, 'melee');
  for (let i = 0; i < 6; i++) inv.step({ yaw: 0, pitch: 0 }, 1 / 60, player);
  const [m] = inv.takeHits(); assert.equal(m.mod, 'MOD_MELEE'); assert.equal(m.weapon, 'knife_zm'); assert.equal(m.damage, 154);
  assert.equal(inv.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, 1 / 60, player).fireAccepted, false, 'no firing until meleeTime');
  for (let i = 0; i < 30; i++) inv.step({ yaw: 0, pitch: 0 }, 1 / 60, player);
  assert.equal(inv.state.phase, 'ready');
  assert.equal(methodOfDeath({ weaponType: 0, rifleBullet: true }), 'MOD_RIFLE_BULLET');
  assert.equal(methodOfDeath({ weaponType: 0, rifleBullet: false }), 'MOD_PISTOL_BULLET');
  assert.equal(methodOfDeath({ weaponType: 1 }), 'MOD_GRENADE'); assert.equal(methodOfDeath({ weaponType: 1 }, { splash: true }), 'MOD_GRENADE_SPLASH');
  assert.equal(methodOfDeath({ weaponType: 2 }), 'MOD_PROJECTILE'); assert.equal(methodOfDeath({ weaponType: 2 }, { splash: true }), 'MOD_PROJECTILE_SPLASH');
});

test('retail weapon stats carry the MOD fields and the Kino HUD no longer says "no zombies"', async context => {
  const adapter = await readFile(new URL('../web/game/kino-adapter.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(adapter, /no zombies or rounds yet/);
  let report; try { report = JSON.parse(await readFile(new URL('../build/kino-weapons.json', import.meta.url), 'utf8')); } catch { return context.skip('build/kino-weapons.json is not built.'); }
  const w = report.weapons;
  assert.equal(methodOfDeath(w.knife_zm), 'MOD_MELEE'); assert.equal(methodOfDeath(w.frag_grenade_zm), 'MOD_GRENADE');
  assert.equal(methodOfDeath(w.ray_gun_zm), 'MOD_PROJECTILE'); assert.equal(methodOfDeath(w.m1911_zm), 'MOD_PISTOL_BULLET'); assert.equal(methodOfDeath(w.m14_zm), 'MOD_RIFLE_BULLET');
  assert.equal(w.knife_zm.meleeDamage, 150);
});
