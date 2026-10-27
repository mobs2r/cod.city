import test from 'node:test';
import assert from 'node:assert/strict';
import { ADS_SPREAD_DEGREES, HIP_SPREAD_DEGREES } from '../web/game/kino-weapon.mjs';
import { feelFromCvars } from '../web/game/feel-settings.mjs';
import { addKick, ejectsShell, IMPACT_CLIPS, impactStyle, kickImpulse, shellSpawn, stepKick, tailMix, tracerSegment } from '../web/game/feel-presentation.mjs';

test('hip fire stays accurate and ads is only a small tightening', () => {
  assert.equal(HIP_SPREAD_DEGREES, 0.22);
  assert.equal(ADS_SPREAD_DEGREES, 0.16);
});

test('impact style follows the surface and skips flesh', () => {
  assert.equal(impactStyle({ actor: { id: 1 }, surface: 'flesh' }), null);
  assert.equal(impactStyle({ surface: 'flesh', material: 'skin' }), null);
  const metal = impactStyle({ surface: 'sheet-metal', material: 'metal_sheet' });
  assert.equal(metal.sound, 'metal');
  assert.equal(metal.particle, 'spark');
  assert.equal(metal.decal, 'scorch_01');
  const wood = impactStyle({ surface: 'wood', material: 'wood_plank' });
  assert.equal(wood.sound, 'wood');
  assert.equal(wood.particle, 'chip');
  assert.equal(wood.additive, false);
  const glass = impactStyle({ surface: 'glass', material: 'window_glass' });
  assert.equal(glass.sound, 'glass');
  const dirt = impactStyle({ surface: 'solid', material: 'dirt_grass' });
  assert.equal(dirt.sound, 'dirt');
  assert.equal(dirt.decal, null);
  const concrete = impactStyle({ surface: 'solid', material: 'concrete' });
  assert.equal(concrete.sound, 'concrete');
  assert.equal(concrete.decal, 'scorch_01');
});

test('camera kick is a render offset with a cap and does not encode aim', () => {
  const aim = { yaw: 1.2, pitch: -0.2 };
  const kicked = addKick({ view: 0, cam: 0 }, kickImpulse('m16_mp'));
  assert.ok(kicked.view > 0 && kicked.view <= 0.09);
  assert.ok(kicked.cam > 0 && kicked.cam <= 0.014);
  const stacked = addKick(addKick(kicked, kickImpulse('ithaca_mp')), kickImpulse('ithaca_mp'));
  assert.equal(stacked.view, 0.09);
  assert.equal(stacked.cam, 0.014);
  const later = stepKick(stacked, 0.05);
  assert.ok(later.view < stacked.view);
  assert.ok(later.cam < stacked.cam);
  assert.deepEqual(aim, { yaw: 1.2, pitch: -0.2 });
  assert.equal(ejectsShell('ray_gun_zm'), false);
  assert.equal(ejectsShell('knife_mp'), false);
  assert.equal(ejectsShell('m16_mp'), true);
  const shell = shellSpawn({ position: [0, 0, 60], forward: [1, 0, 0] }, () => 0);
  assert.ok(shell.origin[0] > 0);
  assert.ok(shell.origin[1] < 0);
  assert.ok(shell.velocity[2] > 0);
});

test('tracers use the hit point and wonder-weapon colours', () => {
  const segment = tracerSegment({
    weapon: 'ray_gun_upgraded',
    origin: [0, 0, 60],
    dir: [1, 0, 0],
    hits: [{ point: [400, 0, 60], cosmetic: true }, { point: [220, 0, 58] }],
  });
  assert.equal(segment.color, 0xff6644);
  assert.deepEqual(segment.start, [32, 0, 60]);
  assert.deepEqual(segment.end, [220, 0, 58]);
  const fallback = tracerSegment(null, { fallbackStart: [1, 2, 3], fallbackDir: [0, 1, 0], range: 10 });
  assert.deepEqual(fallback.end, [1, 12, 3]);
  assert.equal(tracerSegment(null, {}), null);
  const rewound = tracerSegment({ origin: [0, 0, 60], dir: [1, 0, 0], hits: [{ point: [180, 4, 58], actor: true }] });
  assert.deepEqual(rewound.end, [180, 4, 58]);
  const fromBody = tracerSegment({ origin: [4, 2, 60], hits: [{ point: [180, 4, 58] }] });
  assert.deepEqual(fromBody.start, [4, 2, 60]);
  assert.deepEqual(fromBody.end, [180, 4, 58]);
});

test('bullet impacts use the impact recordings on hard surfaces', () => {
  assert.equal(IMPACT_CLIPS.wood.includes('wood_clack_1'), true);
  assert.equal(IMPACT_CLIPS.metal.includes('metal_clang_heavy_1'), true);
  assert.equal(IMPACT_CLIPS.concrete[0], 'metal_knock');
  assert.equal(IMPACT_CLIPS.dirt[0].startsWith('foot-'), true);
  assert.equal(IMPACT_CLIPS.metal.includes('foot-wood-a'), false);
});

test('gun tails get darker and wetter with distance', () => {
  const near = tailMix(0, true);
  const far = tailMix(2200, false);
  assert.ok(near.lowpass > far.lowpass);
  assert.ok(far.wet > near.wet);
  assert.ok(near.dry < 0.08);
  assert.ok(far.dry <= 0.2);
});

test('quality, pointer, and reduced motion gate the heavy effects', () => {
  const high = feelFromCvars({ r_quality: 2 }, {});
  assert.equal(high.tier, 'high');
  assert.equal(high.post, true);
  assert.equal(high.bloom, true);
  assert.equal(high.aa, 1);
  assert.equal(high.shells, true);
  assert.equal(high.particles, true);
  assert.equal(high.reverb, true);
  assert.equal(high.camkick, true);
  const low = feelFromCvars({ r_quality: 0 }, {});
  assert.equal(low.post, false);
  assert.equal(low.bloom, false);
  assert.equal(low.aa, 0);
  assert.equal(low.shells, false);
  assert.equal(low.particles, false);
  assert.equal(low.reverb, false);
  assert.equal(low.impacts, true);
  assert.equal(low.tracers, true);
  assert.equal(low.muzzle, true);
  const pointer = feelFromCvars({ r_quality: 1 }, { pointer: true });
  assert.equal(pointer.tier, 'low');
  assert.equal(pointer.camkick, false);
  const forced = feelFromCvars({ r_quality: 2, r_bloom: 0, r_aa: 2, r_camkick: 0, snd_reverb: 0 }, { pointer: true, reducedMotion: true });
  assert.equal(forced.tier, 'high');
  assert.equal(forced.bloom, false);
  assert.equal(forced.aa, 2);
  assert.equal(forced.camkick, false);
  assert.equal(forced.reverb, false);
  const memory = feelFromCvars({}, { deviceMemory: 4, cores: 8 });
  assert.equal(memory.tier, 'low');
});
