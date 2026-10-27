import test from 'node:test';
import assert from 'node:assert/strict';
import { materialPresentation } from '../web/game/kino-renderer.mjs';
import { readT5SurfaceGfxFlags, T5_GFX_SURFACE_FLAGS } from '../web/runtime/native-world.mjs';
import { partitionDrawableSurfaces, skippedSurfaceRecord, toolSurfaceDecision } from '../web/game/tool-surfaces.mjs';
import { clipKind, clipOverlayBoxes, toolOverlaySamples } from '../web/game/clip-brushes.mjs';
import { CURTAIN_OPEN_SECONDS, MOVIE_SCREEN_DROP, MOVIE_SCREEN_SECONDS, createCurtainClock, createTheaterCurtain, curtainPose } from '../web/game/kino-curtain.mjs';

const OLD_HIDE = /^wc?\/(shadowcaster|caulk_shadow|hdrportal_(darken|lighten)|extracam_|sky(?:_|\/|$)|global_black$)/;

test('the old theater hide was an exact material name', () => {
  assert.equal(OLD_HIDE.test('w/global_black'), true);
  assert.equal(OLD_HIDE.test('wc/global_black'), true);
  assert.equal(OLD_HIDE.test('w/global_black_nofilm'), false);
  assert.equal(OLD_HIDE.test('tools/occluder'), false);
  assert.equal(OLD_HIDE.test('wc/hint'), false);
  assert.equal(OLD_HIDE.test('wc/portal'), false);
  assert.equal(OLD_HIDE.test('wc/skip'), false);
  assert.equal(OLD_HIDE.test('wc/clip'), false);
  assert.equal(OLD_HIDE.test('wc/caulk'), false);
  assert.equal(OLD_HIDE.test('w/trigger'), false);
});

test('tool surfaces are skipped by material, flags, contents and classname', () => {
  const skip = (input, reason) => {
    const decision = toolSurfaceDecision(input);
    assert.equal(decision.skip, true, input.name || input.classname || input.targetname);
    assert.equal(decision.reason, reason);
  };
  skip({ name: 'w/global_black' }, 'material');
  skip({ name: 'wc/global_black' }, 'material');
  skip({ name: 'w/global_black_nofilm' }, 'material');
  skip({ name: 'tools/global_black' }, 'material');
  skip({ name: 'tools/occluder' }, 'material');
  skip({ name: 'wc/occluder' }, 'material');
  skip({ name: 'wc/portal' }, 'material');
  skip({ name: 'wc/hint' }, 'material');
  skip({ name: 'wc/skip' }, 'material');
  skip({ name: 'wc/clip' }, 'material');
  skip({ name: 'wc/clips' }, 'material');
  skip({ name: 'wc/playerclip' }, 'material');
  skip({ name: 'wc/caulk' }, 'material');
  skip({ name: 'wc/caulk_shadow' }, 'material');
  skip({ name: 'w/trigger' }, 'material');
  skip({ name: 'wc/volume' }, 'material');
  skip({ name: 'wc/sky_day' }, 'material');
  skip({ name: 'wc/extracam_screen' }, 'material');
  skip({ name: 'wc/shadowcaster' }, 'material');
  skip({ name: 'wc/hdrportal_darken' }, 'material');
  skip({ name: 'w/wood_floor', gfxFlags: 0x8 }, 'gfx-nodraw');
  skip({ name: 'w/wood_floor', gfxFlags: 0x4 }, 'gfx-sky');
  skip({ name: 'w/wood_floor', gfxFlags: 0x40 }, 'gfx-nocolor');
  skip({ name: 'w/wood_floor', surfaceFlags: 0x80 }, 'surf-nodraw');
  skip({ name: 'w/wood_floor', surfaceFlags: 0x1000 }, 'surf-caulk');
  skip({ name: 'w/wood_floor', surfaceFlags: 0x4 }, 'surf-sky');
  skip({ name: 'w/wood_floor', surfaceFlags: 0x80000000 }, 'surf-portal');
  skip({ name: 'w/wood_floor', contents: 0x40000000 }, 'contents-trigger');
  skip({ name: 'w/wood_floor', contents: 0x1000000 }, 'contents-origin');
  skip({ name: 'w/wood_floor', contents: 0x10000 }, 'contents-clip');
  skip({ name: 'w/wood_floor', classname: 'trigger_multiple' }, 'classname');
  skip({ name: 'w/wood_floor', classname: 'info_volume' }, 'classname');
  skip({ name: 'w/wood_floor', classname: 'script_brushmodel', noteworthy: 'clip' }, 'brush-role');
  skip({ name: 'wc/clip', classname: 'script_brushmodel', targetname: 'theater_curtains_clip' }, 'brush-role');
  assert.equal(materialPresentation('w/global_black', false).hidden, true);
  assert.equal(materialPresentation('wc/sky_day', false).hidden, true);
  assert.equal(materialPresentation('tools/hint', false).hidden, true);
});

test('real geometry and the curtain stay drawable', () => {
  for (const name of ['w/eb_art_window_white_grimy', 'mc/mtl_zombie_portal_pad', 'w/paperclip_decal', 'mc/mtl_theater_curtain', 'w/wood_floor']) {
    assert.equal(toolSurfaceDecision({ name }).skip, false, name);
  }
  assert.notEqual(materialPresentation('w/eb_art_window_white_grimy', true).hidden, true);
  assert.equal(toolSurfaceDecision({ name: 'w/wood_floor', gfxFlags: 0x11 }).skip, false);
  assert.equal(toolSurfaceDecision({ name: 'w/wood_floor', gfxFlags: 0x88 }).skip, false);
  assert.equal(toolSurfaceDecision({ name: 'w/wood_floor', surfaceFlags: 0x4000 }).skip, false);
  assert.equal(toolSurfaceDecision({ name: 'w/glass_pane', contents: 0x10 }).skip, false);
  assert.equal(toolSurfaceDecision({ name: 'w/wood_floor', classname: 'script_brushmodel', noteworthy: 'rotate', targetname: 'start_to_stage' }).skip, false);
  const curtain = toolSurfaceDecision({ name: 'w/wood_floor', gfxFlags: 0x8, classname: 'script_brushmodel', targetname: 'theater_curtains' });
  assert.equal(curtain.skip, false);
  assert.equal(curtain.keep, true);
});

test('skipped surfaces are listed per surface, including a shared material', () => {
  const surfaces = [
    { surfaceId: 1, materialName: 'w/wood_floor', gfxFlags: 0, bounds: [0, 0, 0, 10, 10, 10] },
    { surfaceId: 2, materialName: 'w/wood_floor', gfxFlags: 0x8, bounds: [100, 0, 0, 220, 80, 40] },
    { surfaceId: 3, materialName: 'wc/occluder', gfxFlags: 0, bounds: [0, 0, 0, 128, 128, 64] },
    { surfaceId: 4, materialName: 'w/eb_art_window_white_grimy', gfxFlags: 0, bounds: [0, 0, 80, 40, 4, 120] },
    { surfaceId: 5, materialName: 'mc/mtl_theater_curtain', gfxFlags: 0x8, targetname: 'theater_curtains', bounds: [0, 0, 0, 80, 8, 90] },
  ];
  const { draw, skipped } = partitionDrawableSurfaces(surfaces, {
    materialName: surface => surface.materialName,
    contextFor: surface => ({ targetname: surface.targetname ?? '', brushModel: 0 }),
  });
  assert.deepEqual(draw.map(row => row.surface.surfaceId), [1, 4, 5]);
  assert.deepEqual(skipped.map(row => row.surface.surfaceId), [2, 3]);
  assert.deepEqual(skipped.map(row => row.reason), ['gfx-nodraw', 'material']);
  const listed = skipped.map(row => skippedSurfaceRecord(row, { brushModel: 0 }));
  assert.equal(listed[0].name, 'w/wood_floor');
  assert.equal(listed[0].reason, 'gfx-nodraw');
  assert.equal(listed[0].gfxFlags, 0x8);
  assert.deepEqual(listed[1].bounds, [0, 0, 0, 128, 128, 64]);
  assert.equal(listed.every(row => row.surfaceId !== 4 && row.surfaceId !== 5), true);
});

test('T5 GfxSurface flags are the byte immediately before the bounds', () => {
  const view = new DataView(new ArrayBuffer(64));
  view.setUint8(T5_GFX_SURFACE_FLAGS, 0x8);
  assert.equal(readT5SurfaceGfxFlags(view, 0), 0x8);
  assert.equal(T5_GFX_SURFACE_FLAGS, 27);
});

test('clip overlay still draws a surfaced tool brush and leaves a real wall alone', () => {
  assert.equal(clipKind({ surfaceCount: 12, name: 'wall', contents: 1 }), null);
  assert.equal(clipKind({ surfaceCount: 12, name: 'wc/occluder', tool: true }), 'clip');
  const skipped = [{ surfaceId: 9, name: 'wc/occluder', reason: 'material', bounds: [0, 0, 0, 200, 40, 80], model: 4, gfxFlags: 0, surfaceFlags: 0, contents: 0, classname: 'script_brushmodel', targetname: 'occluder' }];
  const brushModels = [];
  brushModels[4] = { index: 4, mins: [0, 0, 0], maxs: [200, 40, 80], surfaceCount: 6 };
  const entities = [{ model: 4, classname: 'script_brushmodel', targetname: 'occluder', origin: [10, 0, 0] }];
  const samples = toolOverlaySamples(skipped, { brushModels, entities });
  const boxes = clipOverlayBoxes({ brushModels, entities, samples });
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].model, 4);
  assert.equal(boxes[0].kind, 'clip');
  assert.equal(boxes[0].mins[0], 10);
  const world = toolOverlaySamples([{ name: 'wc/hint', reason: 'material', bounds: [0, 0, 0, 64, 64, 64], model: 0 }]);
  const worldBoxes = clipOverlayBoxes({ samples: world });
  assert.equal(worldBoxes.length, 1);
  assert.equal(worldBoxes[0].model, 0);
});

test('the curtain starts closed and opens on the power clock', () => {
  const clock = createCurtainClock();
  assert.deepEqual(clock.view(), { open: 0, projector: false, drop: 0, done: false });
  assert.equal(clock.open(), true);
  assert.equal(clock.open(), false);
  clock.step(CURTAIN_OPEN_SECONDS / 2);
  const mid = clock.view();
  assert.ok(mid.open > 0 && mid.open < 1);
  assert.equal(mid.projector, false);
  clock.step(CURTAIN_OPEN_SECONDS / 2);
  const open = clock.view();
  assert.equal(open.open, 1);
  assert.equal(open.projector, true);
  assert.equal(open.drop, 0);
  clock.step(MOVIE_SCREEN_SECONDS);
  const dropped = clock.view();
  assert.equal(dropped.drop, MOVIE_SCREEN_DROP);
  assert.equal(dropped.done, true);
  clock.reset();
  assert.equal(clock.view().open, 0);
  clock.snapOpen();
  assert.equal(clock.view().done, true);
});

test('curtain motion parts a traveler, slides split curtains, and follows script_vector', () => {
  const closed = curtainPose({ origin: [0, 0, 0], angles: [0, 0, 0], role: 'traveler', mins: [0, 0, 0], maxs: [200, 8, 80] }, 0);
  assert.deepEqual(closed.origin, [0, 0, 0]);
  assert.deepEqual(closed.scale, [1, 1, 1]);
  const open = curtainPose({ origin: [0, 0, 0], angles: [0, 0, 0], role: 'traveler', mins: [0, 0, 0], maxs: [200, 8, 80] }, 1);
  assert.ok(Math.abs(open.origin[0] - 92) < 1e-6);
  assert.equal(open.origin[2], 28);
  assert.ok(Math.abs(open.scale[0] - 0.08) < 1e-6);
  const left = curtainPose({ origin: [0, 0, 0], angles: [0, 0, 0], role: 'left' }, 1);
  assert.deepEqual(left.origin.map(n => Math.round(n)), [0, 300, 0]);
  const right = curtainPose({ origin: [0, 0, 0], angles: [0, 0, 0], role: 'right' }, 1);
  assert.deepEqual(right.origin.map(n => Math.round(n)), [0, -300, 0]);
  const scripted = curtainPose({ origin: [1, 2, 3], angles: [0, 0, 0], role: 'traveler', scriptVector: [10, 0, -5] }, 1);
  assert.deepEqual(scripted.origin, [11, 2, -2]);
  assert.deepEqual(scripted.scale, [1, 1, 1]);
});

test('a placed curtain brush is visible while closed and the projector waits for power', () => {
  const poses = [];
  const curtainBrush = { setPose: (...args) => poses.push(['curtain', ...args]) };
  const screen = { setPose: (...args) => poses.push(['screen', ...args]) };
  const image = { setPose: (...args) => poses.push(['image', ...args]) };
  const brushes = new Map([[4, curtainBrush], [5, screen], [6, image]]);
  const brushModels = [];
  brushModels[4] = { mins: [-80, -4, 0], maxs: [80, 4, 90] };
  brushModels[5] = { mins: [0, 0, 0], maxs: [40, 4, 30] };
  brushModels[6] = { mins: [0, 0, 0], maxs: [20, 2, 16] };
  const curtain = createTheaterCurtain({
    entities: [
      { classname: 'script_brushmodel', targetname: 'theater_curtains', model: '*4', origin: '0 0 0', angles: '0 0 0' },
      { classname: 'script_brushmodel', targetname: 'theater_curtains_clip', model: '*9', origin: '0 0 0', angles: '0 0 0' },
      { classname: 'script_brushmodel', targetname: 'movie_screen', model: '*5', origin: '0 0 200', angles: '0 0 0' },
      { classname: 'script_brushmodel', targetname: 'screen_image', model: '*6', origin: '0 0 180', angles: '0 0 0' },
    ],
    brushInstance: model => brushes.get(model) ?? null,
    brushModels,
  });
  assert.equal(curtain.pieces.length, 1);
  assert.equal(poses.at(-3)[0], 'curtain');
  assert.equal(poses.at(-3)[3], true);
  assert.deepEqual(poses.at(-3)[4], [1, 1, 1]);
  assert.equal(poses.at(-1)[0], 'image');
  assert.equal(poses.at(-1)[3], false);
  curtain.open();
  curtain.step(CURTAIN_OPEN_SECONDS);
  assert.equal(poses.at(-1)[0], 'image');
  assert.equal(poses.at(-1)[3], true);
  const screenPose = poses.filter(row => row[0] === 'screen').at(-1);
  assert.equal(screenPose[1][2], 200);
  curtain.step(MOVIE_SCREEN_SECONDS);
  assert.equal(poses.filter(row => row[0] === 'screen').at(-1)[1][2], 200 - MOVIE_SCREEN_DROP);
  const parted = poses.filter(row => row[0] === 'curtain').at(-1);
  assert.ok(parted[4][0] < 1);
  curtain.reset();
  assert.equal(poses.filter(row => row[0] === 'image').at(-1)[3], false);
  curtain.applyServer({ open: 1, drop: MOVIE_SCREEN_DROP, projector: true });
  assert.equal(poses.filter(row => row[0] === 'image').at(-1)[3], true);
  assert.equal(poses.filter(row => row[0] === 'screen').at(-1)[1][2], 200 - MOVIE_SCREEN_DROP);
  const axis = [[0, 1, 0], [1, 0, 0], [0, 0, 1]];
  const placed = [];
  createTheaterCurtain({
    staticLoose: [{ name: 'o_zombie_theatre_curtain', origin: [5, 6, 7], axis, scale: 1, instance: { setPlacement: (...args) => placed.push(args) } }],
  });
  assert.deepEqual(placed.at(-1)[0], [5, 6, 7]);
  assert.deepEqual(placed.at(-1)[1], axis);
});
