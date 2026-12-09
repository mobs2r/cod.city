import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';

const source = async (name, context) => {
  let file;
  try { file = await readFile(new URL(`../.runtime/host/SC7E52/DATA/files/${name}.ff`, import.meta.url)); }
  catch (error) { if (error?.code === 'ENOENT') { context.skip('Local retail fastfiles are not in this checkout.'); return null; } throw error; }
  const bytes = inflateSync(file.subarray(parseFastfileEnvelope(file).zlibOffset));
  return { bytes, images: findInlineWiiImages(bytes) };
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const payload = (zone, image) => zone.bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes);

test('ten BO Wii camo patterns are identical original inline payloads, not unresolved aliases', async context => {
  const zone = await source('common_mp', context); if (!zone) return;
  const patterns = zone.images.filter(image => /^camo_/.test(image.name) && image.name !== 'camo_gold_c');
  assert.equal(patterns.length, 10);
  assert.deepEqual([...new Set(patterns.map(image => digest(payload(zone, image))))], [
    'a031ea4a436c82c06a298163133ca663f8a99a2c05333d34e5e0a45a2066fc0a',
  ]);
  const solids = zone.images.filter(image => /^solid_camo_/.test(image.name));
  assert.equal(solids.length, 13);
  assert.equal(new Set(solids.map(image => digest(payload(zone, image)))).size, 13);
});

test('Kino contains authentic BO Pack-a-Punch artwork, distinct from multiplayer camo', async context => {
  const zone = await source('zombie_theater', context); if (!zone) return;
  const image = zone.images.find(image => image.name === 'camo_packapunch_c');
  assert.ok(image);
  assert.deepEqual([image.width, image.height, image.format, image.dataBytes], [256, 256, 14, 32768]);
  assert.equal(digest(payload(zone, image)), '3596c593ed13004af2c887e3c88369aa507a56cb3f7e03487c6acff263084cdb');
});

test('original M14 paint mask decodes to non-uniform I4 intensity in all channels', async context => {
  const zone = await source('common_zombie', context); if (!zone) return;
  const image = zone.images.find(image => image.name === '~t5_weapon_m14_camo_alpha_zm-r');
  assert.ok(image);
  assert.equal(image.format, 0);
  const rgba = decodeGXTexture(payload(zone, image), image.width, image.height, image.format);
  const intensities = new Set();
  for (let i = 0; i < rgba.length; i += 4) {
    assert.equal(rgba[i], rgba[i + 1]);
    assert.equal(rgba[i], rgba[i + 2]);
    assert.equal(rgba[i], rgba[i + 3]);
    intensities.add(rgba[i]);
  }
  assert.ok(intensities.size > 1);
  assert.ok(intensities.has(0));
});
