import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measurePenetration, tracePenetratingShot } from '../web/game/bullet-penetration.mjs';
import { classifySurface, penetrationPower } from '../web/game/surface-materials.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { readTraceMaterial } from '../web/runtime/trace-material.mjs';

function raySlab(start, end, slab) {
  const dir = end.map((n, i) => n - start[i]);
  const len = Math.hypot(...dir) || 1;
  const n = dir.map(v => v / len);
  const x0 = slab.x, x1 = slab.x + slab.thickness;
  const inside = start[0] >= x0 - 1e-4 && start[0] <= x1 + 1e-4;
  if (inside) return { fraction: 0, normal: [n[0] > 0 ? -1 : 1, 0, 0], startSolid: true, allSolid: true, material: slab.material, surfaceFlags: slab.surfaceFlags ?? 0, contents: 1 };
  if (n[0] > 1e-8) {
    const t = (x0 - start[0]) / n[0];
    if (t >= 0 && t <= len + 1e-4) return { fraction: t / len, normal: [-1, 0, 0], startSolid: false, allSolid: false, material: slab.material, surfaceFlags: slab.surfaceFlags ?? 0, contents: 1 };
  } else if (n[0] < -1e-8) {
    const t = (x1 - start[0]) / n[0];
    if (t >= 0 && t <= len + 1e-4) return { fraction: t / len, normal: [1, 0, 0], startSolid: false, allSolid: false, material: slab.material, surfaceFlags: slab.surfaceFlags ?? 0, contents: 1 };
  }
  return null;
}

function range({ slabs = [], actors = [], ignoreSkip = false } = {}) {
  const calls = [];
  const trace = ({ start, end, skipActors }) => {
    calls.push({ skipActors: !!skipActors });
    if (start[0] !== start[0]) return { fraction: 1, normal: [0, 0, 1], startSolid: false };
    let best = null;
    const take = hit => { if (hit && (!best || hit.fraction < best.fraction)) best = hit; };
    for (const slab of slabs) take(raySlab(start, end, slab));
    if (!skipActors || ignoreSkip) for (const actor of actors) take(raySlab(start, end, { ...actor, material: 'flesh', thickness: actor.thickness ?? 8 }));
    if (!best) return { fraction: 1, normal: [0, 0, 1], startSolid: false, allSolid: false, contents: 0, surfaceFlags: 0, material: '' };
    const actor = actors.find(a => best.material === 'flesh');
    return actor ? { ...best, actor: { id: actor.id, hitLocation: 'torso_upper' } } : best;
  };
  return { trace, calls };
}

const shot = (world, weapon, stats = {}) => tracePenetratingShot({ trace: world.trace, start: [0, 0, 60], dir: [1, 0, 0], range: 8192, mask: 1, weapon, stats });

test('material names classify thin wood and sheet metal, and unknown flags do not', () => {
  assert.equal(classifySurface({ material: 'wc/wood_plank' }).kind, 'wood');
  assert.equal(classifySurface({ material: 'sheet_metal_corrugated' }).kind, 'sheet-metal');
  assert.equal(classifySurface({ material: 'concrete_wall' }).penetrable, false);
  assert.equal(classifySurface({ material: 'metal' }).penetrable, false);
  assert.equal(classifySurface({ surfaceFlags: 0 }).kind, 'unknown');
  assert.equal(classifySurface({ material: 'wood_plank', surfaceFlags: 0x100 }).penetrable, false);
  assert.equal(penetrationPower('m1911_mp'), 0);
  assert.equal(penetrationPower('mp5k_mp') > 0 && penetrationPower('mp5k_mp') < 1, true);
  assert.ok(penetrationPower('m16_mp') >= 1);
});

test('a rifle exits thin wood and hits the actor behind it; a pistol does not add traces', () => {
  const wood = range({ slabs: [{ x: 80, thickness: 4, material: 'wood_plank' }], actors: [{ id: 'dummy', x: 140, thickness: 8 }] });
  const hits = shot(wood, 'm16_mp');
  assert.equal(hits.filter(h => h.cosmetic).length, 1);
  const body = hits.find(h => h.actor);
  assert.equal(body.penetrated, true);
  assert.ok(Math.abs(body.damageScale - 0.62) < 1e-9);
  assert.ok(wood.calls.some(c => c.skipActors));
  assert.equal(wood.calls.filter(c => !c.skipActors).length, 2);

  const pistol = range({ slabs: [{ x: 80, thickness: 4, material: 'wood_plank' }], actors: [{ id: 'dummy', x: 140, thickness: 8 }] });
  const stopped = shot(pistol, 'm1911_mp');
  assert.equal(pistol.calls.length, 1);
  assert.equal(stopped.length, 1);
  assert.equal(stopped[0].actor, undefined);
  assert.equal(stopped[0].penetrated, false);
});

test('sheet metal passes rifles and stops SMGs; thick concrete and unknown surfaces stop everyone', () => {
  const sheet = range({ slabs: [{ x: 40, thickness: 2, material: 'paintedmetal_siding' }], actors: [{ id: 'a', x: 90, thickness: 8 }] });
  assert.equal(shot(sheet, 'ak47_mp').some(h => h.actor), true);
  const smg = range({ slabs: [{ x: 40, thickness: 2, material: 'paintedmetal_siding' }], actors: [{ id: 'a', x: 90, thickness: 8 }] });
  assert.equal(shot(smg, 'mp5k_mp').some(h => h.actor), false);
  assert.equal(smg.calls.length, 1);
  const thick = range({ slabs: [{ x: 40, thickness: 48, material: 'wood_plank' }] });
  const blocked = shot(thick, 'm16_mp');
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].penetrated, false);
  assert.equal(blocked[0].cosmetic, false);
  const concrete = range({ slabs: [{ x: 40, thickness: 4, material: 'concrete' }] });
  assert.equal(shot(concrete, 'hk21_mp').length, 1);
  assert.equal(concrete.calls.length, 1);
  const unknown = range({ slabs: [{ x: 40, thickness: 1, material: '' }] });
  assert.equal(shot(unknown, 'm16_mp').length, 1);
  assert.equal(unknown.calls.length, 1);
});

test('an exit probe that reports an actor fails closed', () => {
  const traced = () => ({ fraction: 0.4, normal: [1, 0, 0], actor: { id: 1 }, startSolid: false });
  assert.equal(measurePenetration({ trace: traced, entry: [10, 0, 0], dir: [1, 0, 0], mask: 1, budget: 12 }), null);
});

test('inventory fireOnce uses penetration only when the surface and gun allow it', () => {
  const stats = {
    m16_zm: { clipSize: 30, startRounds: 90, maxRounds: 90, damage: 40, fireTime: 75, reloadTime: 2000, raiseTime: 0, dropTime: 0, fireType: 0, shotCount: 1 },
    m1911_zm: { clipSize: 8, startRounds: 32, maxRounds: 80, damage: 20, fireTime: 96, reloadTime: 1600, raiseTime: 0, dropTime: 0, fireType: 1, shotCount: 1 },
  };
  const world = range({ slabs: [{ x: 50, thickness: 3, material: 'wood_plank' }], actors: [{ id: 4, x: 100, thickness: 8 }] });
  const rifle = createInventory({ stats, trace: world.trace, random: () => 0.5 });
  rifle.give('m16_zm');
  const player = { position: [0, 0, 0], eyeHeight: 60, sprint: false, dive: 'none' };
  rifle.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, 1 / 60, player);
  const hits = rifle.takeHits();
  assert.equal(hits.some(h => h.actor && h.penetrated && h.damage > 0), true);
  assert.equal(hits.some(h => h.cosmetic && h.damage === 0), true);
  const quiet = range({ slabs: [{ x: 50, thickness: 3, material: '' }] });
  const pistol = createInventory({ stats, trace: quiet.trace, random: () => 0.5 });
  pistol.give('m1911_zm');
  pistol.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, 1 / 60, player);
  assert.equal(quiet.calls.length, 1);
});

test('readTraceMaterial accepts a guest C string or a material record, and rejects garbage', () => {
  const bytes = new Uint8Array(128);
  const view = new DataView(bytes.buffer);
  const text = 'wood_plank';
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const memory = { view: (address, length) => bytes.subarray(address - 0x80000000, address - 0x80000000 + length) };
  const result = new DataView(new ArrayBuffer(56));
  result.setUint32(28, 0x80000000);
  assert.equal(readTraceMaterial(memory, result), 'wood_plank');
  bytes.fill(0);
  const inner = 'sheet_metal';
  view.setUint32(0, 0x80000010);
  for (let i = 0; i < inner.length; i++) bytes[0x10 + i] = inner.charCodeAt(i);
  result.setUint32(28, 0x80000000);
  assert.equal(readTraceMaterial(memory, result), 'sheet_metal');
  result.setUint32(28, 12);
  assert.equal(readTraceMaterial(memory, result), '');
});
