import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNativeGXGeometry, readNativeStaticModels, relocateNativeGXStream, T4_GX_DISPLAY, T4_STREAM_GX_DISPLAY } from '../web/runtime/native-world.mjs';

test('retail GfxWorld static-model placements preserve name, origin, axis and scale', () => {
  const bytes = new Uint8Array(4096), v = new DataView(bytes.buffer), world = 128, table = 1400, model = 2500, name = 3000;
  v.setUint32(world + 688, 1); v.setUint32(world + 772, table);
  v.setFloat32(table + 52, 2400); [10, 20, 30].forEach((n, i) => v.setFloat32(table + 36 + i * 4, n));
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((n, i) => v.setFloat32(table + i * 4, n));
  v.setFloat32(table + 48, 1.25); v.setUint32(table + 56, model); v.setUint32(model, name);
  bytes.set(new TextEncoder().encode('t5_veh_ultimate_jeep\0'), name);
  const memory = { view(address, length) { return bytes.subarray(address, address + length); } };
  assert.deepEqual(readNativeStaticModels(memory, world), [{ index: 0, name: 't5_veh_ultimate_jeep', origin: [10, 20, 30], axis: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], scale: 1.25, cullDist: 2400 }]);
});

function fixture() {
  const bytes = new Uint8Array(1024), v = new DataView(bytes.buffer);
  const memory = { view(address, length) { if (address < 1 || address + length > bytes.length) throw new Error('Fixture range exceeded.'); return bytes.subarray(address, address + length); } };
  function array(index, name, data, count, stride, fraction) {
    const o = 128 + index * 32, namePointer = 560 + index * 32;
    v.setUint16(o, 1); v.setUint16(o + 2, count); v.setUint8(o + 6, stride); v.setUint8(o + 8, fraction);
    v.setUint32(o + 24, namePointer); v.setUint32(o + 28, data);
    bytes.set(new TextEncoder().encode(name + '\0'), namePointer);
  }
  array(0, 'TexCoord', 512, 3, 4, 7); array(1, 'Color', 540, 1, 4, 0); array(2, 'Position', 448, 3, 12, 0);
  v.setUint16(256, 3); v.setUint32(260, 320); v.setUint32(276, 384); v.setUint32(280, 32); v.setUint32(284, 1);
  for (const [i, id, pointer] of [[0, 13, 512], [1, 11, 540], [2, 9, 448]]) { v.setUint8(320 + i * 8, id); v.setUint32(324 + i * 8, pointer); }
  bytes.set([0x90, 0, 3, 0, 0, 0, 1, 0, 1, 2, 0, 2], 384);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((x, i) => v.setFloat32(448 + i * 4, x));
  [0, 0, 128, 0, 0, 128].forEach((x, i) => v.setInt16(512 + i * 2, x));
  bytes.set([255, 128, 0, 255], 540);
  return { bytes, v, memory };
}

test('resolved GX geometry respects GX binding order, quantized UVs and vertex colors', () => {
  const { memory } = fixture(), geometry = readNativeGXGeometry(memory, 128, 3, 256);
  assert.equal(geometry.triangleCount, 1);
  assert.deepEqual([...geometry.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.deepEqual([...geometry.uvs], [0, 0, 1, 0, 0, 1]);
  assert.deepEqual(geometry.channels.map(c => c.gxId), [9, 11, 13]);
  assert.equal(geometry.channels[1].values.length, 12); assert.equal(geometry.channels[1].values[0], 1);
});

test('native geometry fails closed for bad bindings, truncated commands and incorrect triangle counts', () => {
  for (const mutate of [f => f.v.setUint32(324, 600), f => f.v.setUint32(284, 2), f => f.v.setUint32(280, 5), f => f.bytes[384] = 0x80, f => f.bytes[387] = 7, f => f.v.setFloat32(448, Infinity)]) {
    const f = fixture(); mutate(f); assert.throws(() => readNativeGXGeometry(f.memory, 128, 3, 256));
  }
});

test('WaW streamed and DB-resident descriptors decode identical authored UVs', () => {
  for (const G of [T4_GX_DISPLAY, T4_STREAM_GX_DISPLAY]) {
    const f = fixture(), v = f.v;
    // 64-byte WaW display record, same primitive and original array data.
    v.setUint16(256 + 30, 3); v.setUint32(256 + 36, 320);
    v.setUint32(256 + 44, 384); v.setUint32(256 + 48, 32); v.setUint32(256 + 60, 1);
    f.bytes[128 + 8] = G.fraction === 8 ? 78 : 7;
    f.bytes[128 + 9] = G.fraction === 9 ? 78 : 7;
    [0, 0, 16384, 0, 0, 16384].forEach((n, i) => v.setInt16(512 + i * 2, n));
    assert.deepEqual([...readNativeGXGeometry(f.memory, 128, 3, 256, G).uvs], [0, 0, 1, 0, 0, 1]);
  }
});

test('world stream relocation is bounded, requires exact fixups and never modifies the source Buffer', () => {
  const storage = Buffer.alloc(256), payload = storage.subarray(32, 160), v = new DataView(payload.buffer, payload.byteOffset, payload.length);
  v.setUint32(0, 0x43210002); v.setUint32(4, 2);
  v.setUint32(8, 40); v.setUint32(12, 64); v.setUint32(16, 44); v.setUint32(20, 96);
  v.setUint32(32, 1); v.setUint32(36, 23); v.setUint32(40, 0xffbaabff); v.setUint32(44, 0xffbaabff);
  const original = Buffer.from(payload), decoded = relocateNativeGXStream(payload);
  assert.equal(decoded.records[0].surfaceId, 23); assert.equal(decoded.records[0].arrays, 0x10000040);
  assert.deepEqual(payload, original); assert.throws(() => decoded.memory.view(0x1000007f, 2), /outside/);
  v.setUint32(12, 200); assert.throws(() => relocateNativeGXStream(payload), /outside/);
  v.setUint32(12, 64); v.setUint32(16, 40); assert.throws(() => relocateNativeGXStream(payload), /fixup/);
});
