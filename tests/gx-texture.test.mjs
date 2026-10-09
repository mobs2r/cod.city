import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeGXTexture, gxLevelBytes } from '../web/runtime/gx-texture.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';

test('GX CMPR uses 8x8 tiles, big-endian endpoints and MSB-first selectors', () => {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 4; i++) { bytes.set([0xf8, 0, 0x07, 0xe0, 0x1b, 0x1b, 0x1b, 0x1b], i * 8); }
  const rgba = decodeGXTexture(bytes, 8, 8, 14);
  assert.deepEqual([...rgba.subarray(0, 16)], [255, 0, 0, 255, 0, 255, 0, 255, 159, 95, 0, 255, 95, 159, 0, 255]);
  assert.deepEqual([...rgba.subarray(4 * 8 * 4, 4 * 8 * 4 + 16)], [...rgba.subarray(0, 16)]);
});
test('GX CMPR transparent selector retains average RGB, unlike PC DXT1', () => {
  const bytes = new Uint8Array(32); bytes.set([0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  assert.deepEqual([...decodeGXTexture(bytes, 8, 8, 14).subarray(0, 4)], [127, 127, 127, 0]);
});
test('GX RGBA8 uses separate AR and GB planes', () => {
  const bytes = new Uint8Array(64); bytes.set([40, 10], 0); bytes.set([20, 30], 32);
  assert.deepEqual([...decodeGXTexture(bytes, 1, 1, 6)], [10, 20, 30, 40]);
  assert.equal(gxLevelBytes(1, 1, 6), 64);
  assert.throws(() => decodeGXTexture(new Uint8Array(31), 8, 8, 14), /Truncated/);
});

test('GX CI8 resolves the original IA8, RGB565 and RGB5A3 palettes', () => {
  const pixels = new Uint8Array(32);
  const decode = (palette, paletteFormat) => [...decodeGXTexture(pixels, 1, 1, 9, { palette: Uint8Array.from(palette), paletteFormat })];
  assert.equal(gxLevelBytes(9, 5, 9), 128);
  assert.deepEqual(decode([0x40, 0x80], 0), [128, 128, 128, 64]);
  assert.deepEqual(decode([0xf8, 0], 1), [255, 0, 0, 255]);
  assert.deepEqual(decode([0x83, 0xe0], 2), [0, 255, 0, 255]);
  assert.deepEqual(decode([0x4f, 0x08], 2), [255, 0, 136, 146]);
});

test('GX CI8 preserves tile order and clips padding without losing palette alpha', () => {
  const pixels = new Uint8Array(128); pixels[32] = 1; pixels[64] = 1;
  const rgba = decodeGXTexture(pixels, 9, 5, 9, { palette: Uint8Array.from([0, 0, 0xff, 0xff]), paletteFormat: 2 });
  const pixel = (x, y) => [...rgba.slice((y * 9 + x) * 4, (y * 9 + x + 1) * 4)];
  assert.deepEqual(pixel(0, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixel(8, 0), [255, 255, 255, 255]);
  assert.deepEqual(pixel(0, 4), [255, 255, 255, 255]);
  assert.deepEqual(pixel(8, 4), [0, 0, 0, 0]);
});

test('GX CI8 refuses missing, malformed and out-of-range original palettes', () => {
  const pixels = new Uint8Array(32), palette = new Uint8Array(2);
  for (const options of [{}, {palette, paletteFormat: 3}, {palette: new Uint8Array(3), paletteFormat: 2}, {palette: new Uint8Array(514), paletteFormat: 2}]) assert.throws(() => decodeGXTexture(pixels, 1, 1, 9, options), /CI8/);
  assert.throws(() => decodeGXTexture(pixels.slice(1), 1, 1, 9, {palette, paletteFormat: 2}), /CI8/);
  pixels[0] = 1;
  assert.throws(() => decodeGXTexture(pixels, 1, 1, 9, {palette, paletteFormat: 2}), /index is out of range/);
});
test('Wii image discovery validates header, redundant dimensions, format and payload bounds', () => {
  const bytes = new Uint8Array(124), v = new DataView(bytes.buffer);
  v.setUint32(0, 3); v.setUint16(4, 8); v.setUint16(6, 8); bytes[8] = 14;
  v.setUint32(56, 32); v.setUint16(60, 8); v.setUint16(62, 8); v.setUint32(68, 0xffffffff); v.setUint32(80, 0xffffffff);
  bytes.set(new TextEncoder().encode('test_c\0'), 84);
  assert.equal(findInlineWiiImages(bytes)[0].dataOffset, 91);
  bytes[8] = 9; v.setUint16(6, 4); v.setUint16(62, 4);
  assert.equal(findInlineWiiImages(bytes).length, 0, 'Inline CI8 must not be exposed without resolving its TLUT.');
  bytes[8] = 14; v.setUint16(6, 8); v.setUint16(62, 8);
  v.setUint16(60, 16); assert.equal(findInlineWiiImages(bytes).length, 0);
});
