import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThrowables, radiusDamageAt, THROWABLES } from '../web/game/kino-throwables.mjs';

// Original WeaponDef numbers (build/kino-weapons.json).
const STATS = {
  frag_grenade_zm: { projectileSpeed: 900, explosionRadius: 256, explosionInnerDamage: 300, explosionOuterDamage: 75 },
  zombie_cymbal_monkey: { projectileSpeed: 800, explosionRadius: 100, explosionInnerDamage: 5000, explosionOuterDamage: 450 },
};
// Flat floor at z = 0 for the trace (box against a plane).
const floor = ({ start, end, mins }) => {
  const s = start[2] + mins[2], e = end[2] + mins[2];
  if (s >= 0 && e < 0) return { fraction: s / (s - e), normal: [0, 0, 1], startSolid: false };
  return { fraction: 1, normal: [0, 0, 0], startSolid: s < 0 };
};
const run = (t, seconds) => { for (let k = 0; k < seconds * 60; k++) t.step(1 / 60); };

test('a thrown monkey arcs, lands on the floor, fires land, then explodes after its fuse', () => {
  const events = [];
  const t = createThrowables({ stats: STATS, trace: floor, onLand: e => events.push(['land', e]), onExplode: e => events.push(['explode', e]), radiusDamage: d => events.push(['damage', d]), random: () => 0 });
  const id = t.throw('zombie_cymbal_monkey', { origin: [0, 0, 60], forward: [1, 0, 0] });
  run(t, 3);
  const land = events.find(e => e[0] === 'land');
  assert.ok(land, 'it lands'); assert.equal(land[1].id, id); assert.ok(land[1].origin[0] > 100, 'it travelled forward'); assert.ok(Math.abs(land[1].origin[2] - 2.25) < 1, 'it rests on the floor');
  assert.ok(!events.some(e => e[0] === 'explode'), 'the monkey fuse starts on landing');
  run(t, THROWABLES.zombie_cymbal_monkey.fuse + .2);
  const dmg = events.find(e => e[0] === 'damage')[1];
  assert.deepEqual({ r: dmg.radius, i: dmg.inner, o: dmg.outer, mod: dmg.mod }, { r: 100, i: 5000, o: 450, mod: 'MOD_GRENADE_SPLASH' });
  assert.ok(events.some(e => e[0] === 'explode' && e[1].id === id)); assert.equal(t.live.length, 0);
});

test('a frag explodes on its fuse from the throw; blast falloff is the original inner-to-outer', () => {
  let exploded = null;
  const t = createThrowables({ stats: STATS, trace: floor, onExplode: e => { exploded = e; } });
  t.throw('frag_grenade_zm', { origin: [0, 0, 60], forward: [0, .8, .6] });
  run(t, THROWABLES.frag_grenade_zm.fuse - .1); assert.equal(exploded, null);
  run(t, .3); assert.ok(exploded);
  const def = { radius: 256, inner: 300, outer: 75 };
  assert.equal(radiusDamageAt(0, def), 300); assert.equal(radiusDamageAt(256, def), 75); assert.equal(radiusDamageAt(128, def), 188); assert.equal(radiusDamageAt(300, def), 0);
});

test('throws validate their inputs and only offhands are throwable', () => {
  const t = createThrowables({ stats: STATS, trace: floor });
  assert.throws(() => t.throw('m1911_zm', { origin: [0, 0, 0], forward: [1, 0, 0] }), /not a throwable/);
  assert.throws(() => t.throw('frag_grenade_zm', { origin: [0, 0], forward: [1, 0, 0] }), /finite/);
});
