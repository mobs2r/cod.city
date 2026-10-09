import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EMBLEM_SHAPES, EMBLEM_SHAPE_LIBRARY, shapeMarkup, glyphOf } from '../web/emblem/emblem-shapes.mjs';
import { renderEmblem } from '../web/emblem/emblem-render.mjs';
import { MAX_EMBLEM_LAYERS, normalizeEmblem, addLayer, removeLayers, duplicateLayers, moveLayers, groupLayers, ungroupLayers, expandSelection, setLayerProperty, transformLayers, centerLayers, EmblemHistory, readEmblemSlots, writeEmblemSlot, EMBLEM_SLOTS_KEY } from '../web/emblem/emblem-model.mjs';
import { decalsByCategory } from '../web/emblem/emblem-editor.mjs';
import { decalStem, decalCategory, selectDecals, composeDecal, silhouetteDetail } from '../tools/build-emblem-decals.mjs';

const memory = () => { const data = new Map(); return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }; };
const emblem = (...layers) => normalizeEmblem({ layers });

test('every shape renders in unit space with unique ids and no script', () => {
  assert.ok(EMBLEM_SHAPES.length >= 90);
  for (const shape of EMBLEM_SHAPES) {
    const svg = shapeMarkup(shape, 'x-' + shape.replace(/[^a-z0-9]/g, ''), '#abcdef');
    assert.match(svg, /<(path|rect|circle|ellipse|text|g|defs)/, shape);
    assert.doesNotMatch(svg, /script|undefined|NaN|CLIP/, shape);
  }
  assert.equal(glyphOf('glyph-41'), 'A'); assert.equal(glyphOf('glyph-3c'), null);
  assert.match(shapeMarkup('fade-radial', 'p', '#ff0000'), /radialGradient id="p-fade".*stop-color="#ff0000"/);
  assert.match(shapeMarkup('glyph-26', 'p', '#fff'), />&amp;</);
  assert.ok(Object.values(EMBLEM_SHAPE_LIBRARY).every(s => s.d || s.svg));
});

test('normalization caps 64 layers, keeps new fields and drops lone groups', () => {
  const v = normalizeEmblem({ background: 'red', layers: [...Array.from({ length: 80 }, () => ({ shape: 'glyph-41', x: -500, size: 999, locked: 'yes', group: 3 })), null] });
  assert.equal(v.layers.length, MAX_EMBLEM_LAYERS); assert.equal(v.background, '#102319');
  assert.deepEqual([v.layers[0].shape, v.layers[0].x, v.layers[0].size, v.layers[0].locked, v.layers[0].group], ['glyph-41', -50, 150, false, 3]);
  assert.equal(emblem({ group: 5 }, { group: 6 }).layers.every(l => l.group === 0), true);
  assert.equal(emblem({ shape: '<script>' }).layers[0].shape, 'circle');
});

test('layer stack operations: add, duplicate, reorder, delete, lock', () => {
  let { emblem: e, selection } = addLayer(emblem({ shape: 'square' }, { shape: 'star' }), { shape: 'ring' });
  assert.deepEqual(selection, [2]); assert.equal(e.layers[2].shape, 'ring');
  ({ emblem: e, selection } = moveLayers(e, [2], 'bottom')); assert.deepEqual(e.layers.map(l => l.shape), ['ring', 'square', 'star']); assert.deepEqual(selection, [0]);
  ({ emblem: e, selection } = moveLayers(e, [0], 1)); assert.deepEqual(e.layers.map(l => l.shape), ['square', 'ring', 'star']); assert.deepEqual(selection, [1]);
  ({ emblem: e, selection } = moveLayers(e, [0, 1], 'top')); assert.deepEqual(e.layers.map(l => l.shape), ['star', 'square', 'ring']); assert.deepEqual(selection, [1, 2]);
  ({ emblem: e, selection } = duplicateLayers(e, [1, 2])); assert.equal(e.layers.length, 5); assert.deepEqual(selection, [3, 4]); assert.equal(e.layers[3].x, 54);
  e = setLayerProperty(e, [0], 'locked', true).emblem;
  assert.equal(removeLayers(e, [0]).emblem.layers.length, 5, 'locked layers are not deleted');
  assert.equal(setLayerProperty(e, [0], 'color', '#000000').emblem.layers[0].color, '#a4d8bd', 'locked layers keep their colour');
  assert.equal(removeLayers(e, [1, 2]).emblem.layers.length, 3);
  const full = normalizeEmblem({ layers: Array.from({ length: 64 }, () => ({})) });
  assert.equal(addLayer(full, {}).emblem, full); assert.equal(duplicateLayers(full, [0]).emblem, full);
});

test('linked layers select, duplicate and transform together', () => {
  let e = groupLayers(emblem({ x: 40, y: 50, size: 10 }, { x: 60, y: 50, size: 10 }, { x: 10, y: 10 }), [0, 1]).emblem;
  assert.equal(e.layers[0].group, e.layers[1].group); assert.ok(e.layers[0].group > 0);
  assert.deepEqual(expandSelection(e, [1]), [0, 1]);
  const dup = duplicateLayers(e, [0, 1]).emblem; assert.notEqual(dup.layers[2].group, e.layers[0].group); assert.equal(dup.layers[2].group, dup.layers[3].group);
  const turned = transformLayers(e, [0, 1], { rotate: 90 }).emblem;
  assert.ok(Math.abs(turned.layers[0].x - 50) < 1e-9 && Math.abs(turned.layers[0].y - 40) < 1e-9); assert.equal(turned.layers[0].rotation, 90);
  const mirrored = transformLayers(setLayerProperty(e, [0, 1], 'rotation', 30).emblem, [0, 1], { flipX: true }).emblem;
  assert.deepEqual([mirrored.layers[0].x, mirrored.layers[0].flipX, mirrored.layers[0].rotation], [60, true, -30]);
  const scaled = transformLayers(e, [0, 1], { scale: 2 }).emblem; assert.deepEqual([scaled.layers[0].x, scaled.layers[0].size], [30, 20]);
  assert.deepEqual(centerLayers(emblem({ x: 20, y: 30 }), [0]).emblem.layers[0].x, 50);
  assert.equal(ungroupLayers(e, [0, 1]).emblem.layers[0].group, 0);
});

test('history undoes and redoes whole steps', () => {
  const h = new EmblemHistory(2), a = emblem({ shape: 'star' }), b = emblem({ shape: 'ring' }), c = emblem({ shape: 'x' });
  h.record(a); h.record(b); h.record(b);
  assert.equal(h.undo(c).layers[0].shape, 'ring'); assert.equal(h.undo(b).layers[0].shape, 'ring'); assert.equal(h.undo(b), null, 'limit drops the oldest');
  assert.equal(h.redo(b).layers[0].shape, 'ring'); assert.ok(h.canRedo);
  h.record(a); assert.equal(h.canRedo, false);
});

test('save slots are sanitized and survive bad storage', () => {
  const s = memory();
  writeEmblemSlot(s, 2, emblem({ shape: 'star' }), '<b>Crew</b>', 5);
  const slots = readEmblemSlots(s); assert.equal(slots.length, 8); assert.equal(slots[2].name, 'bCrewb'); assert.equal(slots[2].savedAt, 5); assert.equal(slots[0], null);
  writeEmblemSlot(s, 2, null); assert.equal(readEmblemSlots(s)[2], null);
  assert.throws(() => writeEmblemSlot(s, 8, emblem()));
  s.setItem(EMBLEM_SLOTS_KEY, '{nope'); assert.deepEqual(readEmblemSlots(s), Array(8).fill(null));
  assert.deepEqual(readEmblemSlots({ getItem() { throw Error('blocked'); } }), Array(8).fill(null));
});

test('rendering clips to the canvas and only uses catalogue decal routes', () => {
  const e = emblem({ asset: 'decal-a', tint: true, color: '#ff0000' }, { asset: 'missing' }, { shape: 'fade-linear' }, { shape: 'hazard' });
  const svg = renderEmblem(e, [{ id: 'decal-a', kind: 'emblem', route: '/api/customization/files/decal-a' }, { id: 'missing', kind: 'emblem', route: 'https://bad.example/x.png' }], 'p');
  assert.match(svg, /clip-path="url\(#p-canvas\)"/); assert.match(svg, /href="\/api\/customization\/files\/decal-a"/); assert.match(svg, /p-tint-0/);
  assert.doesNotMatch(svg, /bad\.example/); assert.match(svg, /p-2-fade/); assert.match(svg, /p-3-clip/);
  assert.doesNotMatch(renderEmblem(e, [], 'p', { transparent: true }), /<rect width="100" height="100" fill/);
});

test('decal library groups disc art and hides duplicates of older catalogue icons', () => {
  const groups = decalsByCategory([{ id: 'sm8e52-cardicon_c4', kind: 'emblem', name: 'cardicon_c4' }, { id: 'decal-sm8e52-cardicon_c4', kind: 'emblem', name: 'cardicon_c4', category: 'icons' },
    { id: 'sm8e52-rank_prestige_1', kind: 'emblem', name: 'rank_prestige_1' }, { id: 'card', kind: 'playercard', name: 'x' }]);
  assert.deepEqual(groups.icons.map(i => i.id), ['decal-sm8e52-cardicon_c4']); assert.deepEqual(groups.prestige.map(i => i.id), ['sm8e52-rank_prestige_1']);
});

test('decal extraction pairs channels, skips selected-state copies and brand logos', () => {
  assert.deepEqual(decalStem('~cardicon_bear-a'), { stem: 'cardicon_bear', channel: 'a' });
  assert.deepEqual(decalStem('hudicon_german_safe_ctf_flag~8cbdae44'), { stem: 'hudicon_german_safe_ctf_flag', channel: 'full' });
  assert.equal(decalCategory('cardicon_bear_s'), null); assert.equal(decalCategory('cardicon_cod4'), null); assert.equal(decalCategory('iw5_cardicon_raven_games'), null);
  assert.equal(decalCategory('specialty_longsprint_inactive'), null); assert.equal(decalCategory('specialty_care_package_crate'), 'killstreaks');
  assert.equal(decalCategory('icon_expert_ak47'), 'medals'); assert.equal(decalCategory('faction_128_sas_black'), 'factions'); assert.equal(decalCategory('menu_mp_lobby'), null);
  const picked = selectDecals([{ name: '~perk_ninja_256_pro-rgb' }, { name: '~perk_ninja_256_pro-a' }, { name: '~cardicon_bear-a' }, { name: '~cardicon_bear_s-a' }, { name: 'treyarch_emblem_64' }]);
  assert.deepEqual(picked.map(d => [d.stem, d.mask]), [['perk_ninja_256_pro', false], ['cardicon_bear', true]]);
  const rgba = composeDecal(null, new Uint8Array([10, 10, 10, 10, 200, 200, 200, 200]), 2, 1);
  assert.deepEqual([...rgba], [255, 255, 255, 10, 255, 255, 255, 200]);
  const dot = new Uint8Array(16 * 16 * 4); for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) dot[(y * 16 + x) * 4 + 3] = 255;
  assert.ok(silhouetteDetail(dot, 16, 16) < 20);
});

test('emblem editor text never names the franchise and keeps 44px-class targets', async () => {
  for (const file of ['emblem-editor.mjs', 'emblem-shapes.mjs', 'emblem-model.mjs', 'emblem-render.mjs', 'emblem-editor.css']) {
    assert.doesNotMatch(await readFile(new URL('../web/emblem/' + file, import.meta.url), 'utf8'), /call of duty/i, file);
  }
  const css = await readFile(new URL('../web/emblem/emblem-editor.css', import.meta.url), 'utf8');
  assert.match(css, /button\[data-ee\]\{[^}]*width:42px;height:42px/);
});

test('emblem canvas opts into d-pad arrow keys and consumes the ones it uses', async () => {
  const src = await readFile(new URL('../web/emblem/emblem-editor.mjs', import.meta.url), 'utf8');
  assert.match(src, /id="ee-stage"[^>]*data-pad-keys/);
  assert.match(src, /if \(nudge && selected\(\)\.some\(l => !l\.locked\)\) \{ e\.preventDefault\(\);/);
});
