import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createGunDropWorld, createPlayerGunDrops, dropDespawnPolicy, eyeThrow, gunAimPrompt, gunDropLabel, gunOutlineStrength, GUN_DROP_CAP, GUN_REST } from '../web/game/gun-drops.mjs';

const rifle = { clipSize: 12, startRounds: 24, maxRounds: 40, damage: 10, fireTime: 100, reloadTime: 1000, raiseTime: 0, dropTime: 0, fireType: 0, weaponType: 0 };
const pistol = { clipSize: 8, startRounds: 16, maxRounds: 32, damage: 10, fireTime: 100, reloadTime: 1000, raiseTime: 0, dropTime: 0, fireType: 0, weaponType: 0, weaponClass: 4 };
const knife = { clipSize: 0, startRounds: 0, maxRounds: 0, damage: 10, fireTime: 100, reloadTime: 0, raiseTime: 0, dropTime: 0, fireType: 0, weaponType: 7 };
const stats = { rifle, pistol, knife_zm: knife };
const ground = z => ({ start, end }) => {
  if (start[2] <= z) return { fraction: 0, startSolid: true, normal: [0, 0, 1] };
  if (end[2] >= z) return { fraction: 1, normal: [0, 0, 1] };
  return { fraction: Math.min(1, Math.max(0, (z - start[2]) / (end[2] - start[2]))), normal: [0, 0, 1], startSolid: false };
};
const inventory = () => createInventory({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1] }), meleeWeapon: 'knife_zm' });

test('modes choose a timer or a round reset, and the timer length is configurable', () => {
  assert.equal(dropDespawnPolicy('tdm').dropDespawn, 'timer');
  assert.equal(dropDespawnPolicy('ffa').dropDespawn, 'timer');
  assert.equal(dropDespawnPolicy('sd').dropDespawn, 'roundEnd');
  assert.equal(dropDespawnPolicy('zombies').dropDespawn, 'roundEnd');
  assert.deepEqual(dropDespawnPolicy('custom', { dropDespawn: 'roundEnd', timerSeconds: 12 }), { dropDespawn: 'roundEnd', timerSeconds: 12 });
  assert.equal(dropDespawnPolicy('tdm', { timerSeconds: 90 }).timerSeconds, 90);
});

test('a tossed gun settles on the floor without sinking, and keeps ammo and paint', () => {
  const world = createGunDropWorld({ trace: ground(0), policy: dropDespawnPolicy('tdm') });
  const thrown = eyeThrow({ position: [0, 0, 0], yaw: 0, pitch: 0, eyeHeight: 60 });
  const id = world.launch(thrown, { weapon: 'rifle', clip: 4, stock: 9, cosmetic: { finish: 'city-fade', seed: 12, wear: 0.4 } }, { owner: 'p1', quiet: 0 });
  for (let i = 0; i < 180; i++) world.step(1 / 60);
  const gun = world.snapshot().find(item => item.id === id);
  assert.ok(gun.settled);
  assert.ok(gun.origin[2] >= GUN_REST - 1, 'rests on the surface');
  assert.ok(gun.origin[2] < GUN_REST + 6);
  assert.equal(gun.clip, 4); assert.equal(gun.stock, 9);
  assert.deepEqual(gun.cosmetic, { finish: 'city-fade', seed: 12, wear: 0.4 });
  assert.equal(gunDropLabel('m16_mp'), 'M16');
});

test('timer modes fade and remove a drop; round modes keep it until the round resets', () => {
  const timed = createGunDropWorld({ trace: ground(0), policy: { dropDespawn: 'timer', timerSeconds: 1 } });
  timed.launch({ origin: [0, 0, 4], velocity: [0, 0, 0], yaw: 0 }, { weapon: 'rifle', clip: 1, stock: 1, cosmetic: { finish: 'standard', seed: 0, wear: 0 } });
  timed.step(0.8);
  assert.equal(timed.snapshot().length, 1);
  assert.ok(timed.snapshot()[0].fade > 0);
  timed.step(0.25);
  assert.equal(timed.snapshot().length, 0);
  const round = createGunDropWorld({ trace: ground(0), policy: dropDespawnPolicy('sd') });
  round.launch({ origin: [0, 0, 4], velocity: [0, 0, 0], yaw: 0 }, { weapon: 'rifle', clip: 1, stock: 1, finish: 'standard', seed: 0, wear: 0 });
  round.step(5);
  assert.equal(round.snapshot().length, 1);
  assert.equal(round.snapshot()[0].fade, 0);
  round.clearRound();
  assert.equal(round.snapshot().length, 0);
});

test('the map cap removes the oldest drop first', () => {
  const world = createGunDropWorld({ trace: ground(0), cap: 3, policy: dropDespawnPolicy('ffa') });
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(world.launch({ origin: [i, 0, 4], velocity: [0, 0, 0], yaw: 0 }, { weapon: 'rifle', clip: 1, stock: 1, cosmetic: { finish: 'standard', seed: 0, wear: 0 } }));
  const live = world.snapshot().map(item => item.id);
  assert.equal(live.length, 3);
  assert.equal(live.includes(ids[0]), false);
  assert.ok(GUN_DROP_CAP >= 3);
});

test('the inventory gives back the same mag, reserve and paint, and only one player can take a gun', () => {
  const hands = inventory();
  hands.give('rifle');
  hands.current.setAmmo(4, 9);
  hands.paint('rifle', { finish: 'city-fade', seed: 7, wear: 0.25 });
  const exact = hands.releaseHeld();
  assert.deepEqual([exact.clip, exact.stock, exact.cosmetic], [4, 9, { finish: 'city-fade', seed: 7, wear: 0.25 }]);
  hands.give('knife_zm');
  assert.equal(hands.releaseHeld(), null);
  assert.equal(hands.has('knife_zm'), true);
  const taker = inventory();
  taker.give('pistol');
  const pose = () => ({ position: [0, 0, 0], yaw: 0, pitch: 0, eyeHeight: 60, alive: true });
  const drops = createPlayerGunDrops({ mode: 'tdm', inventory: taker, trace: ground(0), pose });
  drops.world.launch(eyeThrow(pose()), exact, { owner: 'other', quiet: 0 });
  drops.step({ pressed: {} }, 1 / 60);
  const picked = taker.weapons.find(w => w.name === 'rifle');
  assert.deepEqual([picked.clip, picked.stock, picked.cosmetic], [4, 9, { finish: 'city-fade', seed: 7, wear: 0.25 }]);
  assert.equal(drops.snapshot().length, 0);
  const full = inventory();
  full.give('pistol'); full.give('rifle');
  const swap = createPlayerGunDrops({ mode: 'tdm', inventory: full, trace: ground(0), pose });
  swap.world.launch({ origin: [20, 0, 60], velocity: [0, 0, 0], yaw: 0 }, { weapon: 'rifle', clip: 2, stock: 3, cosmetic: { finish: 'worn', seed: 3, wear: 0.8 } }, { owner: 'other', quiet: 0 });
  swap.step({ pressed: {} }, 1 / 60);
  assert.equal(swap.hint, 'Swap for Rifle');
  assert.equal(swap.snapshot().length, 1, 'a full inventory does not auto-take');
  swap.step({ pressed: { use: true } }, 1 / 60);
  assert.equal(swap.snapshot().length, 1, 'the previous rifle is back on the ground');
  assert.equal(full.weapons.find(w => w.name === 'rifle').clip, 2);
  assert.equal(swap.snapshot()[0].clip, 12);
});

test('a full inventory prompts a swap; an open slot stays quiet', () => {
  const gun = [{ id: 'g1', weapon: 'm16_mp', origin: [80, 0, 60] }];
  const eye = [0, 0, 60], forward = [1, 0, 0];
  assert.equal(gunAimPrompt(gun, eye, forward, ['ak47_mp', 'm1911_mp']), 'Swap for M16');
  assert.equal(gunAimPrompt(gun, eye, forward, ['m16_mp']), 'Swap for M16');
  assert.equal(gunAimPrompt(gun, eye, forward, []), '');
  assert.equal(gunAimPrompt(gun, eye, [0, 1, 0], ['ak47_mp', 'm1911_mp']), '');
});

test('the glow is only for a gun in view that is not behind cover or another player', () => {
  const eye = [0, 0, 60], forward = [1, 0, 0];
  assert.equal(gunOutlineStrength({ eye, forward, target: [80, 0, 60] }), 1);
  assert.equal(gunOutlineStrength({ eye, forward, target: [-40, 0, 60] }), 0);
  assert.equal(gunOutlineStrength({ eye, forward, target: [80, 0, 60], trace: () => ({ fraction: 0.2, normal: [0, 0, 1] }) }), 0);
  assert.equal(gunOutlineStrength({ eye, forward, target: [80, 0, 60], blockers: [{ mins: [40, -16, 0], maxs: [56, 16, 72] }] }), 0);
  assert.ok(gunOutlineStrength({ eye, forward, target: [900, 0, 60] }) < 1);
  assert.equal(gunOutlineStrength({ eye, forward, target: [2000, 0, 60] }), 0);
});
