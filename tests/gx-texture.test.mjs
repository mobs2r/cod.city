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
test('Wii image discovery validates header, redundant dimensions, format and payload bounds', () => {
  const bytes = new Uint8Array(124), v = new DataView(bytes.buffer);
  v.setUint32(0, 3); v.setUint16(4, 8); v.setUint16(6, 8); bytes[8] = 14;
  v.setUint32(56, 32); v.setUint16(60, 8); v.setUint16(62, 8); v.setUint32(68, 0xffffffff); v.setUint32(80, 0xffffffff);
  bytes.set(new TextEncoder().encode('test_c\0'), 84);
  assert.equal(findInlineWiiImages(bytes)[0].dataOffset, 91);
  v.setUint16(60, 16); assert.equal(findInlineWiiImages(bytes).length, 0);
});
