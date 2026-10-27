import test from 'node:test';
import assert from 'node:assert/strict';
import { configureSkinTone, isSkinSurface, packSkinTone, skinToneHex, SKIN_PRESETS } from '../web/game/skin-tone.mjs';
import { normalizeCustomization, readCustomization, saveCustomization } from '../web/customization.mjs';

test('skin tone parses presets, hex, and 24-bit integers, and 0 is black', () => {
  assert.equal(SKIN_PRESETS.length, 10);
  assert.equal(skinToneHex('medium'), '#c68642');
  assert.equal(skinToneHex('#C68642'), '#c68642');
  assert.equal(skinToneHex('0xc68642'), '#c68642');
  assert.equal(skinToneHex(0xc68642), '#c68642');
  assert.equal(skinToneHex(0), '#000000');
  assert.equal(skinToneHex(''), null);
  assert.equal(skinToneHex('default'), null);
  assert.equal(skinToneHex('nope'), undefined);
  assert.equal(packSkinTone('#c68642'), 0xc68642);
  assert.equal(packSkinTone(null), null);
  assert.equal(packSkinTone(0), 0);
});

test('only bare skin is tinted; gloves, sleeves, and glove fill are not', () => {
  assert.equal(isSkinSurface({ part: 'skin', material: 'sc/mtl_mp_usa_cia_camo' }), true);
  assert.equal(isSkinSurface({ part: 'gloves', material: 'sc/mtl_mp_cia_std' }), false);
  assert.equal(isSkinSurface({ part: 'uniform', material: 'sleeve_cloth' }), false);
  assert.equal(isSkinSurface({ part: 'skin', gloveFill: true, material: 'skin_hand' }), false);
  assert.equal(isSkinSurface({ part: 'skin', material: 'glove_shell' }), false);
  assert.equal(isSkinSurface({ retailHand: true, part: 'skin', material: 'viewhands_usmc' }), false);
  assert.equal(isSkinSurface({ retailHand: true, part: 'skin', material: 'mc/mtl_viewmodel_arm' }), true);
  assert.equal(isSkinSurface({ retailHand: true, part: 'skin', material: 'mc/mtl_viewmodel_glove' }), false);
  assert.equal(isSkinSurface({ retailHand: true, part: 'skin', material: 'viewmodel_sleeve' }), false);
  assert.equal(isSkinSurface({ part: 'gloves', material: 'viewmodel_glove' }), false);
  assert.equal(isSkinSurface({ part: 'uniform', material: 'viewmodel_sleeve' }), false);
  assert.equal(isSkinSurface({ retailHand: true, part: 'skin', material: 'char_bare_skin', texture: 'skin_arm' }), true);
  assert.equal(isSkinSurface({ material: 'flesh_face', texture: 'face_diff' }), true);
  assert.equal(isSkinSurface({ material: 'jacket_cloth' }), false);
});

test('the skin shader keeps texture detail and clears on an empty tone', () => {
  const THREE = { Color: class { constructor(v) { this.hex = v; } set(v) { this.hex = v; } } };
  const material = { userData: {} };
  const apply = configureSkinTone(THREE, material);
  const shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' };
  material.onBeforeCompile(shader);
  apply('#c68642');
  assert.equal(shader.uniforms.skinAmount.value, 1);
  assert.equal(shader.uniforms.skinTone.value.hex, '#c68642');
  assert.match(shader.fragmentShader, /skinLuma/);
  assert.match(shader.fragmentShader, /0\.68/);
  apply(null);
  assert.equal(shader.uniforms.skinAmount.value, 0);
  assert.equal(material.userData.applySkinTone, apply);
});

test('customization stores a hex skin tone and drops invalid values', () => {
  const saved = normalizeCustomization({ skinTone: 'Tan' });
  assert.equal(saved.skinTone, '#8d5524');
  assert.equal(normalizeCustomization({ skinTone: '<script>' }).skinTone, null);
  assert.equal(normalizeCustomization().skinTone, null);
  let raw; const storage = { setItem: (_, v) => raw = v, getItem: () => raw };
  saveCustomization(storage, { skinTone: '#4a3124' });
  assert.equal(readCustomization(storage).skinTone, '#4a3124');
});
