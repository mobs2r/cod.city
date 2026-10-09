import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_PALETTE, normalizeHex, playerPaletteMarkup } from '../web/player-palette.mjs';
import { normalizeCustomization, readCustomization, saveCustomization } from '../web/customization.mjs';
import { configurePlayerColor } from '../web/player-parts.mjs';

test('large shared palette has 132 unique colors, neutrals and labeled keyboard targets', () => {
  assert.equal(PLAYER_PALETTE.length, 132);
  assert.equal(new Set(PLAYER_PALETTE.map(c => c.hex)).size, 132);
  for (const c of PLAYER_PALETTE) { assert.equal(normalizeHex(c.hex), c.hex); assert.ok(c.name); }
  assert.equal(PLAYER_PALETTE[0].hex, '#ffffff'); assert.equal(PLAYER_PALETTE[11].hex, '#000000');
  const html = playerPaletteMarkup();
  assert.equal((html.match(/data-player-color=/g) ?? []).length, 132);
  assert.equal((html.match(/tabindex="0"/g) ?? []).length, 1);
});

test('hex accepts compact colors but rejects invalid styles and markup', () => {
  assert.equal(normalizeHex(' ABC '), '#aabbcc'); assert.equal(normalizeHex('#27BFA3'), '#27bfa3');
  for (const input of [null, '', '#1234', '#gggggg', 'red', '<svg>', '#12345678']) assert.equal(normalizeHex(input), null);
});

test('exact part colors persist independently while legacy appearance remains unchanged', () => {
  const a = normalizeCustomization({ tint: '#112233', accessories: { helmet: false }, accessoryColors: { helmet: { tint: '#ABcDeF' }, gear: { tint: 'red' } } });
  assert.equal(a.tint, '#112233'); assert.equal(a.accessoryColors.helmet.tint, '#abcdef'); assert.equal(a.accessoryColors.gear.tint, null);
  let saved; const storage = { setItem: (_, v) => saved = v, getItem: () => saved };
  saveCustomization(storage, a); assert.deepEqual(readCustomization(storage), a);
  const legacy = normalizeCustomization({ hue: 210, saturation: 72, lightness: 38 });
  assert.equal(legacy.tint, null); assert.equal(legacy.hue, 210); assert.equal(legacy.saturation, 72); assert.equal(legacy.lightness, 38);
});

test('hex shader uses true selected RGB including gray, and original removes tint', () => {
  const material = {}, THREE = { Color: class { set(v) { this.hex = v; } setHSL(...v) { this.hsl = v; } } };
  const set = configurePlayerColor(THREE, material), shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' };
  material.onBeforeCompile(shader);
  set({ tint: '#777777', hue: 0, saturation: 0, lightness: 0 });
  assert.equal(shader.uniforms.playerTint.value.hex, '#777777'); assert.equal(shader.uniforms.playerTintAmount.value, 1); assert.equal(shader.uniforms.playerBrightness.value, 1);
  set({ tint: null, hue: 110, saturation: 0, lightness: 50 });
  assert.equal(shader.uniforms.playerTintAmount.value, 0); assert.equal(shader.uniforms.playerBrightness.value, 1);
});
