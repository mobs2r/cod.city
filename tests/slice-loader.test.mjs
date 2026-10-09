import test from "node:test";
import assert from "node:assert/strict";
import { parseFastfileEnvelope, parseT5WiiZone, loadFastfile } from "../web/runtime/slice-loader.mjs";
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

test("browser loader recognizes the Wii Black Ops fastfile envelope", () => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode("IWffu100"));
  new DataView(bytes.buffer).setUint32(8, 0x1dd, false);
  bytes.set([0x78, 0x01], 12);
  assert.deepEqual(parseFastfileEnvelope(bytes), { magic: "IWffu100", version: 0x1dd, zlibOffset: 12 });
});

test('fastfile loading excludes Wii padding and verifies the decompressed bytes', async () => {
  const zone = new Uint8Array(56); new DataView(zone.buffer).setUint32(0, 56);
  const zlib = deflateSync(zone), file = new Uint8Array(12 + zlib.length + 19);
  file.set(new TextEncoder().encode('IWffu100')); file.set(zlib, 12);
  const sha = value => createHash('sha256').update(value).digest('hex');
  const entry = { id: 'padded', route: '/test.ff', sha256: sha(file), zlibBytes: zlib.length, decompressedBytes: zone.length, decompressedSha256: sha(zone) };
  const result = await loadFastfile(entry, async () => new Response(file));
  assert.equal(result.zone.assetCount, 0);
  assert.equal(result.bytes.length, 56);
  await assert.rejects(() => loadFastfile({ ...entry, decompressedSha256: 'bad' }, async () => new Response(file)), /decompressed hash mismatch/);
});

test("browser loader reads big-endian T5 zone counts", () => {
  const bytes = new Uint8Array(80);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 80, false);
  view.setUint32(8, 16, false);
  view.setUint32(40, 1, false);
  view.setUint32(48, 1, false);
  view.setUint32(56, 0xffffffff, false);
  bytes.set(new TextEncoder().encode("tag_test\0"), 60);
  view.setUint32(69, 24, false);
  view.setUint32(73, 0xffffffff, false);
  const zone = parseT5WiiZone(bytes);
  assert.equal(zone.assetCount, 1);
  assert.equal(zone.scriptStringCount, 1);
  assert.deepEqual(zone.scriptStrings, ['tag_test']);
  assert.equal(zone.assetArrayOffset, 69);
  assert.equal(zone.typeCounts[24], 1);
});
