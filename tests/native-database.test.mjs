import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { parseT5WiiZone } from '../tools/analyze-t5-zones.mjs';
import { findT5WeaponVariantDefs } from '../tools/analyze-host-weapon-structs.mjs';
import { createNativeDatabase, NATIVE_DATABASE } from '../web/runtime/native-database.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { createNativeCollision, NATIVE_COLLISION } from '../web/runtime/native-collision.mjs';
import { createNativeWeapons, NATIVE_WEAPONS } from '../web/runtime/native-weapons.mjs';

async function harness(context, options) {
  let factory, dol, rel;
  try {
    factory = (await import('../.runtime/database-subset-wasm/database-subset.mjs')).default;
    [dol, rel] = await Promise.all([readFile(new URL('../.runtime/host/SC7E52/DATA/sys/main.dol', import.meta.url)), readFile(new URL('../.runtime/host/SC7E52/DATA/files/wii_t5zombie_revf_rel.rel', import.meta.url))]);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ERR_MODULE_NOT_FOUND') { context.skip('Local retail files or DB subset unavailable.'); return null; }
    throw e;
  }
  const runtime = await factory();
  return { runtime, db: createNativeDatabase(runtime, dol, rel, options) };
}
const CURSOR = 0x80e60000 - 21168, DEST = 0x91000000, BLOCK4 = DEST + 4 * 0x400000;
const view = (db, a, n) => { const b = db.memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };

test('translated Wii stream allocator, block stack and alias fixups preserve native semantics', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    db.reset(Uint8Array.of(1, 2, 3, 4, 5), 3);
    db.call(NATIVE_DATABASE.loadStream, [1, DEST, 3]);
    assert.deepEqual([...db.memory.view(DEST, 3)], [1, 2, 3]);
    assert.equal(view(db, CURSOR, 4).getUint32(0), DEST + 3);
    assert.equal(db.call(NATIVE_DATABASE.align, [3]), DEST + 4);
    assert.deepEqual(db.inputStats(), { consumed: 3, reads: 1, error: 0 });
    db.call(NATIVE_DATABASE.push, [4]);
    assert.equal(view(db, CURSOR, 4).getUint32(0), BLOCK4);
    db.call(NATIVE_DATABASE.loadStream, [1, BLOCK4, 2]);
    assert.deepEqual([...db.memory.view(BLOCK4, 2)], [4, 5]);
    db.call(NATIVE_DATABASE.pop);
    assert.equal(view(db, CURSOR, 4).getUint32(0), DEST + 4);
    const pointer = DEST + 128;
    view(db, pointer, 4).setUint32(0, 0x80000101);
    db.call(NATIVE_DATABASE.alias, [pointer]);
    assert.equal(view(db, pointer, 4).getUint32(0), BLOCK4 + 256);
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.ok(runtime._codtendo_get_dispatch_count() > 0);
  } finally { db.dispose(); }
  assert.throws(() => db.reset(Uint8Array.of(1), 1), /disposed/);
});

test('native file-input boundary rejects truncated reads without overwriting the destination', async context => {
  const h = await harness(context); if (!h) return;
  const { db } = h;
  try {
    db.reset(Uint8Array.of(11, 22), 1);
    db.memory.copy(DEST, Uint8Array.of(88, 88, 88));
    assert.throws(() => db.call(NATIVE_DATABASE.readInput, [DEST, 3]), /input error 1/);
    assert.deepEqual([...db.memory.view(DEST, 3)], [88, 88, 88]);
    assert.equal(db.inputStats().consumed, 0);
  } finally { db.dispose(); }
});

test('native input boundary does not turn invalid RAM pointers into MMIO writes', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    db.reset(Uint8Array.of(11, 22), 1);
    assert.throws(() => db.call(NATIVE_DATABASE.readInput, [0xcc008000, 2]), /input error 2/);
    assert.equal(runtime._codtendo_get_mmio_writes(), 0);
    assert.equal(db.inputStats().consumed, 0);
    assert.equal(runtime._codtendo_db_set_input(0x94000000, 1), 0);
  } finally { db.dispose(); }
});

test('retail asset pools and script-string interning initialize through translated Wii routines', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    db.initializeStrings();
    const text = 0x93800000;
    db.memory.copy(text, new TextEncoder().encode('viewmodel_colt1911_sw_reload_zm\0'));
    const first = db.call(0x80b61c98, [text, 4, 0]);
    const second = db.call(0x80b61c98, [text, 4, 0]);
    assert.ok(first > 0 && first < 65536);
    assert.equal(first, second);
    const address = db.call(0x80b61114, [first, 0]);
    const original = db.memory.view(address, new TextEncoder().encode('viewmodel_colt1911_sw_reload_zm\0').length);
    assert.equal(new TextDecoder().decode(original.subarray(0, original.indexOf(0))), 'viewmodel_colt1911_sw_reload_zm');
    assert.equal(runtime._codtendo_get_exception(), 0);
  } finally { db.dispose(); }
});

test('original M1911 nested loader consumes the real stream, without claiming aliases are resolved', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    const zone = inflateSync((await readFile(new URL('../.runtime/host/SC7E52/DATA/files/common_zombie.ff', import.meta.url))).subarray(12));
    const weapon = findT5WeaponVariantDefs(zone).find(w => w.internalName === 'm1911_zm');
    db.initializePools();
    const loaded = db.loadWeaponVariant(zone.subarray(weapon.bodyOffset), parseT5WiiZone(zone).scriptStringCount);
    assert.equal(loaded.bytesConsumed, 5846);
    assert.equal(loaded.fileReads, 296);
    assert.equal(loaded.registered, false);
    assert.equal(loaded.aliasesResolved, false);
    assert.equal(loaded.gameplayReady, false);
    assert.ok(loaded.weaponDefAddress >= BLOCK4 && loaded.weaponDefAddress < BLOCK4 + 0x400000);
    for (const offset of [4, 28, 32, 36, 40, 44, 48, 52, 56, 60, 68, 76]) assert.equal(view(db, loaded.address + offset, 4).getUint32(0), zone.readUInt32BE(weapon.bodyOffset + offset));
    assert.equal(runtime._codtendo_get_exception(), 0);
  } finally { db.dispose(); }
});

test('owned native file input delivers exact bytes and enforces its size limit', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    const pointer = runtime._codtendo_db_allocate_input(2);
    assert.ok(pointer > 0);
    runtime.HEAPU8.set(Uint8Array.of(12, 34), pointer);
    db.call(NATIVE_DATABASE.readInput, [DEST, 2]);
    assert.deepEqual([...db.memory.view(DEST, 2)], [12, 34]);
    assert.equal(runtime._codtendo_db_allocate_input(33 * 1024 * 1024), 0);
  } finally { db.dispose(); }
});

test('native DVD path lookup uses the original extracted FST and returns real PAK length', async context => {
  const h = await harness(context); if (!h) return;
  const { db } = h;
  try {
    const fst = await readFile(new URL('../.runtime/host/SC7E52/DATA/sys/fst.bin', import.meta.url));
    db.installFileTable(fst);
    const name = 0x93800000, info = name + 0x1000;
    db.memory.copy(name, new TextEncoder().encode('/common_zombie.pak\0'));
    const entry = db.call(0x800c90c0, [name]);
    assert.ok(entry > 0 && entry < fst.readUInt32BE(8));
    assert.equal(db.call(0x800c93d0, [entry, info]), 1);
    assert.equal(view(db, info + 52, 4).getUint32(0), (await stat(new URL('../.runtime/host/SC7E52/DATA/files/common_zombie.pak', import.meta.url))).size);
    db.memory.copy(name, new TextEncoder().encode('/not-a-real-cod-asset.pak\0'));
    assert.equal(db.call(0x800c90c0, [name]), 0xffffffff);
    assert.throws(() => db.installFileTable(fst.subarray(0, 16)), /Truncated/);
  } finally { db.dispose(); }
});

test('retail cache-store syscall executes its original installed HID0 barrier vector', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    db.initializePools();
    assert.deepEqual(db.memory.view(0x80000c00, 28), db.memory.view(0x800b4730, 28));
    db.memory.copy(DEST, Uint8Array.of(12, 34, 56));
    db.call(0x800ac020, [DEST, 3]);
    assert.deepEqual([...db.memory.view(DEST, 3)], [12, 34, 56]);
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.equal(runtime._codtendo_get_srr0() >>> 0, 0x800ac04c);
    assert.equal(runtime._codtendo_get_gpr(10) >>> 0, (runtime._codtendo_get_gpr(9) | 8) >>> 0);
  } finally { db.dispose(); }
});

test('whole Kino zones register original weapons, hands, animations and collision assets, then bind the exact M1911 stream', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h, base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
  try {
    db.installFileTable(await readFile(new URL('sys/fst.bin', base)));
    const loaded = {};
    for (const [file, assets] of [['code_post_gfx_zombie.ff', 6070], ['common_zombie.ff', 3895], ['zombie_theater_loose.ff', 5], ['common_level_temp_zombie.ff', 377], ['zombie_theater_temp.ff', 27], ['zombie_theater.ff', 566]]) {
      const zone = inflateSync((await readFile(new URL('files/' + file, base))).subarray(12));
      const result = loaded[file] = db.loadZone(zone);
      assert.equal(result.consumed, zone.length - 40);
      assert.equal(result.assets, assets); assert.equal(result.registered, true);
      assert.equal(result.gameplayReady, false);
      assert.equal(runtime._codtendo_get_gpr(1) >>> 0, 0x817ff000);
      assert.equal(view(db, 0x800000e4, 4).getUint32(0), 0x801d6018);
    }
    assert.equal(db.call(0x80a32310), 1, 'Original thread-role lookup recognizes the database worker.');
    assert.equal(db.zoneAssets(loaded['common_zombie.ff'], 24).length, 60);
    assert.equal(db.zoneAssets(loaded['zombie_theater.ff'], 24).length, 17);
    for (const type of [12, 16, 17]) assert.ok(db.findAsset(type, 'maps/zombie_theater.d3dbsp'));
    assert.ok(db.findAsset(37, 'maps/zombie_theater.gsc'));
    assert.equal(db.findAsset(24, 'this_weapon_does_not_exist'), null, 'Lookup must not create or return a default weapon.');
    const weapon = db.describeWeapon('m1911_zm'), model = weapon.viewmodels[0];
    assert.equal(model.name, 't5_weapon_1911_viewmodel_zm');
    assert.deepEqual([model.bones, model.roots, model.surfaces, model.streamBytes], [10, 1, 5, 58656]);
    assert.deepEqual([weapon.hands.name, weapon.hands.bones], ['viewhands_usmc', 70]);
    for (const clip of weapon.animations.filter(a => a.name)) assert.ok(clip.asset, `Registered clip is missing: ${clip.name}`);
    assert.equal(weapon.animations[9].name, 'viewmodel_colt1911_sw_reload_zm');
    const stream = db.resolvePackedFile(model.name + '.xgm');
    assert.equal(stream.file, 'common_zombie.pak');
    const pak = await readFile(new URL('files/' + stream.file, base)), entry = readWiiPak(pak).find(e => e.key === stream.key);
    assert.deepEqual([entry.index, stream.key, stream.offset, stream.size], [59, 4143177739, entry.offset, entry.size]);
    const bytes = pak.subarray(stream.offset, stream.offset + stream.size), corrupt = Buffer.from(bytes);
    corrupt.writeUInt32BE(0, 8);
    assert.throws(() => db.bindModelStream(model.address, corrupt), /fixup/);
    const fileHeap = db.memory.view(0x93810000, 253694).slice();
    const bound = db.bindModelStream(model.address, bytes);
    assert.ok(bound.address >= 0x93810000 + fileHeap.length, 'Persistent model streams must not overlap the original file-service heap.');
    assert.deepEqual(db.memory.view(0x93810000, fileHeap.length), fileHeap);
    assert.equal(bound.fixups, 70); assert.equal(bound.pointers.length, 5);
    assert.equal(bound.originalCallback, '0x80C1DBB0');
    assert.equal(bound.rendered, false); assert.equal(bound.gameplayReady, false);
    const collision = createNativeCollision(db);
    assert.throws(() => collision.trace({ start: [0, 0, 0], end: [0, 0, 1] }), /before tracing/);
    const lowRam = db.memory.view(0x80000000, 256).slice(), reads = runtime._codtendo_get_mmio_reads(), writes = runtime._codtendo_get_mmio_writes();
    const info = collision.loadMap();
    assert.equal(info.subModels, 463); assert.equal(info.gameplayReady, false);
    assert.equal(collision.loadMap(), info, 'Repeated map preparation must not reset the hunk or leak trace buffers.');
    assert.throws(() => collision.loadMap('maps/mp_nuked.d3dbsp'), /switching/);
    const dvar = view(db, NATIVE_COLLISION.doubleSidedDvar, 4).getUint32(0);
    assert.ok(dvar >= 0x90000000 && dvar < 0x91000000);
    assert.equal(view(db, dvar + 16, 4).getUint32(0), 0, 'Original boolean dvar type.');
    assert.equal(view(db, dvar + 12, 2).getUint16(0), 128, 'Original startup flags, not guessed PC defaults.');
    assert.equal(view(db, dvar + 24, 1).getUint8(0), 0);
    for (const request of [{ start: [0, 0, 2000], end: [100, 0, 2000] }, { start: [0, 0, 2000], end: [0, 0, 2000] }, { start: [0, 0, 1000], end: [0, 0, -1000], mask: 0 }]) {
      const trace = collision.trace(request);
      assert.equal(trace.fraction, 1); assert.equal(trace.contents, 0); assert.equal(trace.startSolid, false);
    }
    const point = collision.trace({ start: [0, 0, 1000], end: [0, 0, -1000] });
    assert.ok(Math.abs(point.fraction - .0799375) < 1e-7); assert.deepEqual(point.normal, [0, 0, 1]); assert.equal(point.contents, 1);
    const body = collision.trace({ start: [0, 0, 1000], end: [0, 0, -1000], mins: [-15, -15, 0], maxs: [15, 15, 70] });
    assert.ok(body.fraction < point.fraction); assert.deepEqual(body.normal, [0, 0, 1]);
    const solid = collision.trace({ start: [0, 0, 835], end: [0, 0, 835] });
    assert.equal(solid.fraction, 0); assert.equal(solid.startSolid, true); assert.equal(solid.allSolid, true);
    assert.throws(() => collision.trace({ start: [NaN, 0, 0], end: [0, 0, 0] }), /finite/);
    assert.throws(() => collision.trace({ start: [0, 0, 0], end: [0, 0, 0], mask: -1 }), /mask/);
    assert.deepEqual(db.memory.view(0x80000000, 256), lowRam, 'Native collision must not consult or corrupt NULL/physical low RAM.');
    assert.equal(runtime._codtendo_get_mmio_reads(), reads); assert.equal(runtime._codtendo_get_mmio_writes(), writes);
    assert.equal(runtime._codtendo_get_exception(), 0);
    const weapons = createNativeWeapons(db);
    weapons.initialize(); weapons.initialize();
    assert.throws(() => weapons.register('m1911_zm'), /Original zone ownership is not initialized/);
    assert.equal(view(db, NATIVE_WEAPONS.registry + 8, 4).getUint32(0), 0, 'Do not force a usable BG weapon index for a native default-classified asset.');
    assert.throws(() => weapons.register('not_a_real_weapon'), /not present/);
  } finally { db.dispose(); }
});

test('metadata-only DVD adapter fails closed instead of pretending unsupported reads succeeded', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h;
  try {
    db.installFileTable(await readFile(new URL('../.runtime/host/SC7E52/DATA/sys/fst.bin', import.meta.url)));
    assert.ok(db.initializeFiles() > 0);
    assert.equal(view(db, 0x810ab080 + 208, 4).getUint32(0) >= 0x93810000, true);
    assert.throws(() => db.call(0x800c96b0, [0, DEST, 1, 0, 0, 2]), /stopped/);
    assert.equal(runtime._codtendo_dvd_get_error(), 2);
    assert.equal(runtime._codtendo_get_mmio_reads(), 0);
  } finally { db.dispose(); }
});

test('mounted original fastfile reads exact bytes through native DVDReadSync/Async and translated callback wrappers', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h, base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
  try {
    const fst = await readFile(new URL('sys/fst.bin', base)), compressed = await readFile(new URL('files/code_post_gfx_zombie.ff', base));
    db.installFileTable(fst); db.initializePools();
    const mounted = db.mountLocalFile('/code_post_gfx_zombie.ff', compressed);
    const info = 0x93e00000;
    assert.equal(db.call(0x800c93d0, [mounted.entry, info]), 1);
    assert.equal(db.call(0x800c97a0, [info, DEST, 64, 0, 2]), 64);
    assert.deepEqual(db.memory.view(DEST, 64), new Uint8Array(compressed.subarray(0, 64)));
    assert.equal(view(db, info + 12, 4).getUint32(0), 0);
    assert.equal(view(db, info + 32, 4).getUint32(0), 64);
    assert.equal(db.call(0x800c96b0, [info, DEST + 64, 32, 64, 0, 2]), 1);
    assert.deepEqual(db.memory.view(DEST + 64, 32), new Uint8Array(compressed.subarray(64, 96)));
    assert.equal(runtime._codtendo_dvd_get_reads(), 2);
    assert.equal(runtime._codtendo_dvd_get_error(), 0);
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.equal(runtime._codtendo_get_mmio_reads(), 0); assert.equal(runtime._codtendo_get_mmio_writes(), 0);
    assert.throws(() => db.mountLocalFile('/not_a_retail_file.ff', compressed), /absent/);
    assert.throws(() => db.mountLocalFile('/code_post_gfx_zombie.ff', compressed.subarray(0, 64)), /length/);
  } finally { db.dispose(); }
});

test('mounted DVD reads reject synthetic EOF padding without changing destination memory', async context => {
  const h = await harness(context); if (!h) return;
  const { db, runtime } = h, base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
  try {
    const compressed = await readFile(new URL('files/code_post_gfx_zombie.ff', base));
    db.installFileTable(await readFile(new URL('sys/fst.bin', base))); db.initializePools();
    const mounted = db.mountLocalFile('/code_post_gfx_zombie.ff', compressed), info = 0x93e00000;
    db.call(0x800c93d0, [mounted.entry, info]);
    db.memory.copy(DEST, new Uint8Array(32).fill(17));
    // Native validation permits this hardware-aligned read into disc padding;
    // the byte service must reject it because those padding bytes were NOT
    // extracted. Do not hit the native panic for size+32 at exact EOF instead.
    assert.throws(() => db.call(0x800c97a0, [info, DEST, 32, compressed.length - 16, 2]), /stopped/);
    assert.equal(runtime._codtendo_dvd_get_error(), 4);
    assert.deepEqual([...db.memory.view(DEST, 32)], new Array(32).fill(17));
    assert.equal(runtime._codtendo_dvd_get_reads(), 0);
    assert.equal(runtime._codtendo_get_mmio_writes(), 0);
  } finally { db.dispose(); }
});

test('original zone lifecycle executes retail decompression, allocation and ownership without the asset-body input shortcut', async context => {
  const h = await harness(context, { zoneLifecycle: true }); if (!h) return;
  const { db, runtime } = h, base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
  try {
    db.installFileTable(await readFile(new URL('sys/fst.bin', base)));
    const file = await readFile(new URL('files/code_post_gfx_zombie.ff', base)), oracle = inflateSync(file.subarray(12), { info: true });
    const result = db.loadOriginalZone('code_post_gfx_zombie', file);
    assert.equal(result.assets, 6070); assert.equal(result.zone, 1); assert.equal(result.dvdReads, 3);
    assert.equal(result.originalDecompression, true); assert.equal(result.gameplayReady, false);
    assert.equal(result.decompressedBytes, oracle.buffer.length);
    assert.equal(result.compressedBytes, oracle.engine.bytesWritten);
    assert.equal(db.findAsset(24, 'none').nativeFlags[0], 1);
    assert.equal(runtime._codtendo_db_get_reads(), 0, 'Do not route this path through a host-inflated asset body.');
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.equal(runtime._codtendo_get_mmio_reads(), 0); assert.equal(runtime._codtendo_get_mmio_writes(), 0);
    assert.throws(() => db.loadZone(new Uint8Array(56)), /original outer zone loader/);
    assert.throws(() => db.reset(Uint8Array.of(1), 1), /overlaps/);
    assert.throws(() => db.loadOriginalZone('code_post_gfx_zombie', file, 0), /Unsupported/);
    assert.throws(() => db.call(0x80004350, [], 0x817ff000, 0), /dispatch limit/);
  } finally { db.dispose(); }
  assert.throws(() => db.loadOriginalZone('code_post_gfx_zombie', Uint8Array.of(1)), /disposed/);
  assert.throws(() => db.mountLocalFile('/code_post_gfx_zombie.ff', Uint8Array.of(1)), /disposed/);
});
