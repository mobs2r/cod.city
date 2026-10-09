import test from "node:test";
import assert from "node:assert/strict";
import { WiiAddressSpace, loadDolImage, loadRelImage } from "../web/runtime/wii-memory.mjs";

test("browser address space loads DOL sections and clears BSS", () => {
  const dol = new Uint8Array(0x120);
  const view = new DataView(dol.buffer);
  view.setUint32(0, 0x100, false);
  view.setUint32(0x48, 0x80000020, false);
  view.setUint32(0x90, 4, false);
  view.setUint32(0xd8, 0x80000040, false);
  view.setUint32(0xdc, 4, false);
  view.setUint32(0xe0, 0x80000020, false);
  dol.set([1, 2, 3, 4], 0x100);
  const space = new WiiAddressSpace({ mem1Bytes: 0x1000, mem2Bytes: 0 });
  space.view(0x80000040, 4).fill(0xff);
  const loaded = loadDolImage(space, dol);
  assert.equal(loaded.entryPoint, 0x80000020);
  assert.deepEqual([...space.view(0x80000020, 4)], [1, 2, 3, 4]);
  assert.deepEqual([...space.view(0x80000040, 4)], [0, 0, 0, 0]);
});

test("browser address space maps the Wii physical MEM1 alias", () => {
  const space = new WiiAddressSpace({ mem1Bytes: 0x100, mem2Bytes: 0x100 });
  space.copy(0x80000020, Uint8Array.of(0x12, 0x34, 0x56, 0x78));
  assert.deepEqual([...space.view(0x20, 4)], [0x12, 0x34, 0x56, 0x78]);
});

test("browser address space applies a self REL relocation", () => {
  const rel = new Uint8Array(0xb0);
  const view = new DataView(rel.buffer);
  view.setUint32(0, 7, false);
  view.setUint32(0x0c, 2, false);
  view.setUint32(0x10, 0x4c, false);
  view.setUint32(0x1c, 3, false);
  view.setUint32(0x24, 0x68, false);
  view.setUint32(0x28, 0x60, false);
  view.setUint32(0x2c, 8, false);
  rel[0x30] = 1;
  view.setUint32(0x34, 0, false);
  view.setUint32(0x40, 4, false);
  view.setUint32(0x44, 4, false);
  view.setUint32(0x48, 0xb0, false);
  view.setUint32(0x4c, 0, false);
  view.setUint32(0x50, 0, false);
  view.setUint32(0x54, 0x91, false);
  view.setUint32(0x58, 0x10, false);
  view.setUint32(0x60, 7, false);
  view.setUint32(0x64, 0x68, false);
  view.setUint16(0x68, 0, false); rel[0x6a] = 202; rel[0x6b] = 1;
  view.setUint16(0x70, 4, false); rel[0x72] = 1; rel[0x73] = 1; view.setUint32(0x74, 0, false);
  view.setUint16(0x78, 0, false); rel[0x7a] = 203;
  const space = new WiiAddressSpace({ mem1Bytes: 0x4000, mem2Bytes: 0 });
  const loaded = loadRelImage(space, rel, 0x80001000);
  assert.equal(loaded.entryPoint, 0x80001090);
  assert.equal(loaded.relocationCount, 1);
  assert.deepEqual([...space.view(0x80001094, 4)], [0x80, 0x00, 0x10, 0x90]);
});
