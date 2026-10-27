import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { materialPresentation } from '../web/game/kino-renderer.mjs';
import {
  CONTENTS_PLAYERCLIP, CONTENTS_SOLID, CONTENTS_TRIGGER, SURF_NODRAW,
  hiddenByContents, isToolMaterial, keepBrushVisible, occlusionCullsWorld, partitionRenderList,
} from '../web/game/tool-brushes.mjs';

const materials = [
  { id: 1, name: 'w/eb_wood_panel' },
  { id: 2, name: 'w/occluder' },
  { id: 3, name: 'w/global_black' },
  { id: 4, name: 'wc/caulk' },
  { id: 5, name: 'w/pent_art_curtains01' },
  { id: 6, name: 'wc/sky_day' },
  { id: 7, name: 'w/hint' },
  { id: 8, name: 'w/portal_nodraw' },
  { id: 9, name: 'w/trigger_hurt' },
  { id: 10, name: 'wc/nodraw' },
  { id: 11, name: 'w/eb_art_window_white_grimy' },
  { id: 12, name: 'wc/global_glass' },
];

function brush(index, surfaceId, materialId) {
  return { index, surfaceStart: surfaceId, surfaceCount: 1, mins: [0, 0, 0], maxs: [64, 64, 96] };
}

function kinoFixture() {
  const surfaces = [
    { surfaceId: 0, materialId: 1, contents: CONTENTS_SOLID, surfaceFlags: 0, bounds: [10, 10, 10, 20, 20, 20] },
    { surfaceId: 1, materialId: 2, bounds: [0, 0, 0, 100, 100, 100] },
    { surfaceId: 2, materialId: 3 },
    { surfaceId: 3, materialId: 4 },
    { surfaceId: 4, materialId: 6 },
    { surfaceId: 5, materialId: 11 },
    { surfaceId: 6, materialId: 5 },
    { surfaceId: 7, materialId: 1 },
    { surfaceId: 8, materialId: 9 },
    { surfaceId: 9, materialId: 1 },
    { surfaceId: 10, materialId: 1 },
    { surfaceId: 11, materialId: 1 },
    { surfaceId: 12, materialId: 7 },
    { surfaceId: 13, materialId: 8 },
    { surfaceId: 14, materialId: 1, contents: CONTENTS_SOLID, surfaceFlags: SURF_NODRAW },
    { surfaceId: 15, materialId: 1 },
    { surfaceId: 16, materialId: 1, contents: CONTENTS_SOLID, surfaceFlags: 0 },
    { surfaceId: 17, materialId: 1 },
    { surfaceId: 18, materialId: 12 },
    { surfaceId: 19, materialId: 1 },
  ];
  const brushModels = [
    { index: 0, surfaceStart: 0, surfaceCount: 6, mins: [-1000, -1000, -100], maxs: [1000, 1000, 400] },
    brush(1, 6), brush(2, 7), brush(3, 8), brush(4, 9), brush(5, 10), brush(6, 11), brush(7, 12), brush(8, 13),
    brush(9, 14), brush(10, 15), brush(11, 16), brush(12, 17), brush(13, 18), brush(14, 19),
  ];
  const entities = [
    { classname: 'script_brushmodel', targetname: 'theater_curtains', model: '*1', origin: [0, 0, 0], angles: [0, 0, 0] },
    { classname: 'script_brushmodel', targetname: 'theater_curtains_clip', model: '*2', origin: [0, 0, 0] },
    { classname: 'trigger_multiple', targetname: 'theater_trigger', model: '*3' },
    { classname: 'script_brushmodel', targetname: 'door', model: '*4' },
    { classname: 'script_brushmodel', targetname: 'fieldTarget_FrontLeft', model: '*5' },
    { classname: 'script_brushmodel', targetname: 'theater_occluder', model: '*6' },
    { classname: 'script_brushmodel', targetname: 'hint_brush', script_noteworthy: 'hint', model: '*7' },
    { classname: 'script_brushmodel', targetname: 'backstage_portal', model: '*8' },
    { classname: 'script_brushmodel', targetname: 'nodraw_block', model: '*9' },
    { classname: 'script_brushmodel', targetname: 'playerclip', model: '*10' },
    { classname: 'script_brushmodel', targetname: 'lobby_wall', model: '*11' },
    { classname: 'script_brushmodel', targetname: 'screen_image', model: '*12' },
    { classname: 'script_brushmodel', targetname: 'theater_extracam_screen', model: '*13' },
    { classname: 'script_brushmodel', targetname: 'boat_preventer', model: '*14' },
    { classname: 'info_volume', targetname: 'sun_volume' },
    { classname: 'reflection_probe', targetname: 'reflection_probe' },
    { classname: 'script_model', targetname: 'theater_curtain', model: 'pent_art_curtains' },
  ];
  const samples = [
    { model: 9, contents: CONTENTS_SOLID, surfaceFlags: SURF_NODRAW },
    { model: 10, contents: CONTENTS_PLAYERCLIP, surfaceFlags: 0 },
    { model: 11, contents: CONTENTS_SOLID, surfaceFlags: 0 },
  ];
  return { world: { materials, surfaces, brushModels }, entities, samples };
}

test('tool materials stay hidden and real Kino surfaces stay visible', () => {
  assert.equal(isToolMaterial('wc/sky_day'), true);
  assert.equal(isToolMaterial('w/global_black'), true);
  assert.equal(isToolMaterial('wc/caulk'), true);
  assert.equal(isToolMaterial('w/occluder'), true);
  assert.equal(isToolMaterial('w/clip'), true);
  assert.equal(isToolMaterial('w/hint'), true);
  assert.equal(isToolMaterial('w/hint_skip'), true);
  assert.equal(isToolMaterial('w/portal'), true);
  assert.equal(isToolMaterial('w/trigger_hurt'), true);
  assert.equal(isToolMaterial('wc/nodraw'), true);
  assert.equal(isToolMaterial('w/volume'), true);
  assert.equal(isToolMaterial('w/reflection_probe'), true);
  assert.equal(isToolMaterial('wc/extracam_screen'), true);
  assert.equal(isToolMaterial('w/eb_art_window_white_grimy'), false);
  assert.equal(isToolMaterial('w/pent_art_curtains01'), false);
  assert.equal(isToolMaterial('wc/global_glass'), false);
  assert.equal(isToolMaterial('w/hint_wood'), false);
  assert.equal(isToolMaterial('w/metal_clip'), false);
  assert.equal(materialPresentation('wc/sky_day', false).hidden, true);
  assert.equal(materialPresentation('w/global_black', false).hidden, true);
  assert.notEqual(materialPresentation('w/eb_art_window_white_grimy', true).hidden, true);
  assert.equal(hiddenByContents(CONTENTS_SOLID, 0), false);
  assert.equal(hiddenByContents(CONTENTS_TRIGGER, 0), true);
  assert.equal(hiddenByContents(CONTENTS_PLAYERCLIP, 0), true);
  assert.equal(hiddenByContents(CONTENTS_SOLID, SURF_NODRAW), true);
  assert.equal(occlusionCullsWorld(), false);
});

test('Kino render list drops tool and trigger brushes and keeps the curtain and the walls', () => {
  const { world, entities, samples } = kinoFixture();
  const list = partitionRenderList({ entities, world, samples, map: 'zombie_theater' });
  const drawnNames = list.drawn.filter(item => item.kind === 'brush').map(item => item.targetname);
  const hiddenNames = list.hidden.filter(item => item.kind === 'brush').map(item => item.targetname);
  for (const item of list.drawn) {
    assert.equal(item.reason, null);
    assert.doesNotMatch(String(item.classname ?? ''), /^trigger_/);
    for (const name of item.materials ?? []) assert.equal(isToolMaterial(name), false, name);
    if (item.kind === 'surface') assert.equal(isToolMaterial(item.material), false, item.material);
  }
  assert.ok(drawnNames.includes('theater_curtains'));
  assert.ok(drawnNames.includes('theater_curtain'));
  assert.ok(drawnNames.includes('door'));
  assert.ok(drawnNames.includes('fieldTarget_FrontLeft'));
  assert.ok(drawnNames.includes('lobby_wall'));
  assert.ok(drawnNames.includes('screen_image'));
  assert.ok(drawnNames.includes('boat_preventer'));
  for (const name of ['theater_curtains_clip', 'theater_trigger', 'theater_occluder', 'hint_brush', 'backstage_portal', 'nodraw_block', 'playerclip', 'theater_extracam_screen', 'sun_volume', 'reflection_probe']) {
    assert.ok(hiddenNames.includes(name), name);
  }
  const worldDrawn = list.drawn.filter(item => item.kind === 'surface').map(item => item.material);
  assert.ok(worldDrawn.includes('w/eb_wood_panel'));
  assert.ok(worldDrawn.includes('w/eb_art_window_white_grimy'));
  const worldHidden = list.hidden.filter(item => item.kind === 'surface').map(item => item.material);
  for (const name of ['w/occluder', 'w/global_black', 'wc/caulk', 'wc/sky_day']) assert.ok(worldHidden.includes(name), name);
  const inside = list.drawn.find(item => item.kind === 'surface' && item.surfaceId === 0);
  assert.ok(inside, 'a real wall inside an occluder box stays in the render list');
  assert.equal(occlusionCullsWorld(), false);
});

test('contents from a brush trace hide an unlabeled trigger and keep a solid wall', () => {
  const wall = { classname: 'script_brushmodel', targetname: 'wall', model: 4, origin: [0, 0, 0], angles: [0, 0, 0] };
  const block = { classname: 'script_brushmodel', targetname: 'stray_block', model: 8, origin: [0, 0, 0], angles: [0, 0, 0] };
  const models = [];
  models[4] = { index: 4, mins: [0, 0, 0], maxs: [32, 32, 32], surfaceStart: 0, surfaceCount: 0 };
  models[8] = { index: 8, mins: [0, 0, 0], maxs: [32, 32, 32], surfaceStart: 0, surfaceCount: 0 };
  const world = { brushModels: models, surfaces: [], materials: [] };
  const trace = request => request.model === 8
    ? { fraction: 0.5, contents: CONTENTS_TRIGGER, surfaceFlags: 0, material: 'w/eb_wood_panel' }
    : { fraction: 0.5, contents: CONTENTS_SOLID, surfaceFlags: 0, material: 'w/eb_wood_panel' };
  assert.equal(keepBrushVisible(wall, { world, map: 'zombie_theater', traceModel: trace, brushModels: models }), true);
  assert.equal(keepBrushVisible(block, { world, map: 'zombie_theater', traceModel: trace, brushModels: models }), false);
  assert.equal(keepBrushVisible({ classname: 'script_brushmodel', targetname: 'theater_curtains', model: 8, origin: [0, 0, 0] }, { world, map: 'zombie_theater', traceModel: trace, brushModels: models }), true);
});

test('retail Kino map data keeps tool and trigger brushes out of the render list', async context => {
  let raw;
  try { raw = await readFile(new URL('../build/kino-map.json', import.meta.url), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return context.skip('Kino map data is not in this checkout.'); throw error; }
  const map = JSON.parse(raw);
  const list = partitionRenderList({ entities: map.brushEntities ?? [], map: 'zombie_theater' });
  for (const item of list.drawn) {
    assert.equal(item.reason, null);
    assert.doesNotMatch(String(item.classname ?? ''), /^trigger_/);
    assert.doesNotMatch(`${item.targetname ?? ''} ${item.noteworthy ?? ''}`, /\b(occluder|playerclip|monsterclip|weaponclip|nodraw|caulk|hint|portal|areaportal)\b/i);
    for (const name of item.materials ?? []) assert.equal(isToolMaterial(name), false, name);
  }
  assert.equal(list.hidden.some(item => /occluder|clip|portal|hint|trigger|caulk|nodraw|volume/i.test(`${item.targetname} ${item.noteworthy} ${item.classname}`)), true);
  assert.equal(list.drawn.some(item => item.targetname === 'theater_curtains'), true);
  assert.equal(list.hidden.some(item => item.targetname === 'theater_curtains_clip'), true);
});
