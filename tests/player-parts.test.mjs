import test from 'node:test';
import assert from 'node:assert/strict';
import { splitPlayerParts, configurePlayerColor } from '../web/player-parts.mjs';
import { normalizeCustomization, saveCustomization, readCustomization } from '../web/customization.mjs';
import { normalizeLayout } from '../web/channels.mjs';

const surface = (material, indices) => ({ material, textureIndex: 0, positions: indices.flatMap((_, i) => [i, i + 1, i + 2]), normals: indices.flatMap(() => [0, 0, 1]), uvs: indices.flatMap(() => [0, 1]), skinIndex: indices.flatMap(i => [i, 0, 0, 0]), skinWeight: indices.flatMap(() => [1, 0, 0, 0]) });
test('only separate equipment materials expose removable headgear and equipment', () => {
  const b = { bones: ['j_head', 'j_spine4', 'j_thumb_ri_2'], surfaces: [surface('s/mtl_mp_body_armor', [0,0,0,1,1,1]), surface('sc/mtl_mp_cia_armor', [0,0,0,1,1,1,2,2,2])] };
  const parts = splitPlayerParts(b);
  assert.deepEqual(parts.map(p => p.part), ['helmet', 'gear', 'skin', 'uniform', 'gloves']);
  assert.equal(parts.reduce((n, p) => n + p.positions.length, 0), b.surfaces.reduce((n, p) => n + p.positions.length, 0));
  assert.equal(parts.find(p => p.part === 'skin').positions.length, 9, 'face remains protected from glove tint');
  assert.equal(parts.find(p => p.part === 'gloves').positions.length, 9, 'gloves can be colored independently');
  for (const p of parts) { assert.equal(p.skinIndex.length, p.positions.length / 3 * 4); assert.equal(p.uvs.length, p.positions.length / 3 * 2); }
  assert.deepEqual(splitPlayerParts({ ...b, surfaces: [surface('unknown_helmet_body', [0,0,0])] }).map(p => p.part), ['skin'], 'never remove face geometry based on a guessed material name');
});
test('accessory visibility and independent colors persist safely without account grants', () => {
  const a = normalizeCustomization({ accessories: { helmet: false, gear: true, head: false }, accessoryColors: { helmet: { hue: 999, saturation: 100, lightness: -3 }, gear: { hue: 220, saturation: 70, lightness: 50 } } });
  assert.deepEqual(a.accessories, { helmet: false, gear: true });
  assert.deepEqual(a.accessoryColors.helmet, { hue: 360, saturation: 100, lightness: 0, tint: null });
  let saved; const storage = { setItem: (_, v) => saved = v, getItem: () => saved };
  saveCustomization(storage, a); assert.deepEqual(readCustomization(storage), a);
  assert.equal(normalizeCustomization().accessories.helmet, false);
  assert.equal(normalizeCustomization().saturation, 0);
});
test('neutral color settings preserve source color; hue and brightness update shader uniforms', () => {
  const THREE = { Color: class { setHSL(...value) { this.hsl = value; } } }, material = {};
  const set = configurePlayerColor(THREE, material), shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' };
  material.onBeforeCompile(shader); set({ hue: 220, saturation: 0, lightness: 50 });
  assert.equal(shader.uniforms.playerTintAmount.value, 0); assert.equal(shader.uniforms.playerBrightness.value, 1);
  set({ hue: 220, saturation: 90, lightness: 85 });
  assert.deepEqual(shader.uniforms.playerTint.value.hsl, [220 / 360, 1, .5]);
  assert.equal(shader.uniforms.playerTintAmount.value, .9); assert.equal(shader.uniforms.playerBrightness.value, 2);
});
test('removed Netflix slots migrate without losing or duplicating game channels', () => {
  const slots = normalizeLayout(['netflix', 'zombies', null, 'customize']);
  assert.equal(slots.includes('netflix'), false); assert.equal(slots[1], 'zombies'); assert.equal(slots[3], 'customize');
  // info and licenses are real channels added beside the six game channels.
  assert.equal(new Set(slots.filter(Boolean)).size, 8);
});
