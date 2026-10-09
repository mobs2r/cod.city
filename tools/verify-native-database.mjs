import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';

const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['tools/probe-native-zone.mjs', 'zombie_theater.ff', '--collision', '--weapons'], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Native database verification stopped (${code}).`)));
});
const probe = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/zone-probe.json', root), 'utf8'));
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['tools/probe-native-lifecycle.mjs', '--kino', '--armory'], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Original zone lifecycle verification stopped (${code}).`)));
});
const lifecycle = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/lifecycle-probe.json', root), 'utf8'));
assert.equal(lifecycle.status, 'native-outer-zone-returned');
assert.equal(lifecycle.loaded.length, 6);
assert.equal(lifecycle.dvdReads, 69);
assert.equal(lifecycle.m1911.index, 1);
assert.equal(lifecycle.armory.length, 77);
assert.equal(new Set(lifecycle.armory.map(w => w.index)).size, 77);
assert.ok(lifecycle.armory.some(w => w.name === 'ray_gun_zm'));
assert.ok(lifecycle.armory.some(w => w.name === 'thundergun_zm'));
assert.equal(lifecycle.collision.floor.fraction, probe.collision.cases['point-floor'].fraction);
assert.equal(probe.status, 'native-zone-loaded');
assert.equal(probe.requestedFile, 'zombie_theater.ff');
assert.equal(probe.gameplayReady, false);
const order = [
  ['boot-zombie', 'code_post_gfx_zombie.ff', 6070], ['common-zombie', 'common_zombie.ff', 3895],
  ['kino-loose', 'zombie_theater_loose.ff', 5], ['common-level-temp-zombie', 'common_level_temp_zombie.ff', 377],
  ['kino-temp', 'zombie_theater_temp.ff', 27], ['kino-zone', 'zombie_theater.ff', 566],
];
const nativeLoads = [...probe.preloads, { file: probe.source.file, sha256: probe.source.sha256, nativeLoad: probe.nativeLoad }];
assert.equal(nativeLoads.length, order.length);
const descriptor = async (id, path) => {
  const bytes = await readFile(new URL(path, root));
  return { id, route: `/api/slice/files/${id}`, bytes: bytes.length, sha256: hash(bytes) };
};
const zones = [];
for (const [i, [id, file, assets]] of order.entries()) {
  const path = new URL('files/' + file, host), compressed = await readFile(path);
  const envelope = parseFastfileEnvelope(compressed), inflated = inflateSync(compressed.subarray(envelope.zlibOffset), { info: true });
  const observed = nativeLoads[i];
  assert.equal(observed.file, file); assert.equal(observed.sha256, hash(compressed));
  assert.equal(observed.nativeLoad.consumed, inflated.buffer.length - 40);
  assert.equal(observed.nativeLoad.assets, assets); assert.equal(observed.nativeLoad.registered, true);
  assert.equal(observed.nativeLoad.error, 0);
  const native = lifecycle.loaded[i];
  assert.equal(native.name + '.ff', file); assert.equal(native.zone, i + 1);
  assert.equal(native.assets, assets); assert.equal(native.originalDecompression, true);
  assert.equal(native.decompressedBytes, inflated.buffer.length);
  assert.equal(native.compressedBytes, inflated.engine.bytesWritten);
  zones.push({ id, file, route: `/api/slice/files/${id}`, bytes: compressed.length, sha256: hash(compressed),
    zlibOffset: envelope.zlibOffset, zlibBytes: inflated.engine.bytesWritten, decompressedBytes: inflated.buffer.length,
    decompressedSha256: hash(inflated.buffer), assets, consumed: observed.nativeLoad.consumed, reads: observed.nativeLoad.reads });
}
assert.deepEqual(probe.collision.lowRamBefore, probe.collision.lowRamAfter);
assert.equal(probe.collision.subModels, 463);
assert.ok(probe.collision.traceThreadInfo); assert.ok(probe.collision.dvarPointer);
assert.equal(probe.collision.cases['clear-above-map'].fraction, 1);
assert.equal(probe.collision.cases['inside-geometry'].allSolid, true);
assert.ok(Math.abs(probe.collision.cases['point-floor'].fraction - .0799375) < 1e-7);
assert.ok(probe.collision.cases['body-floor'].fraction < probe.collision.cases['point-floor'].fraction);
assert.equal(probe.m1911.nativeStreamBinding.fixups, 70);
assert.equal(probe.m1911.hands.bones, 70);
for (const clip of probe.m1911.animations.filter(a => a.name)) assert.ok(clip.asset);
const stream = probe.m1911.modelStream, pak = await readFile(new URL('files/' + stream.file, host));
assert.equal(stream.file, 'common_zombie.pak');
const payload = pak.subarray(stream.offset, stream.offset + stream.size);
assert.equal(payload.length, stream.size);
assert.equal(probe.weaponRegistry.status, 'blocked-original-zone-ownership');
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['tools/probe-world-render.mjs'], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Original world verification stopped (${code}).`)));
});
const world = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/world-probe.json', root), 'utf8'));
assert.equal(world.geometryComplete, true); assert.equal(world.surfaceCount, 6040); assert.equal(world.gameplayReady, false);
const mapEnts = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/map-ents-probe.json', root), 'utf8'));
assert.equal(mapEnts.status, 'original-kino-map-entities-verified'); assert.equal(mapEnts.stream.size, mapEnts.numEntityChars); assert.ok(mapEnts.spawns.length >= 1);
// Kino prop XModels (box, Pack-a-Punch, power, perk machines, floating world
// models): native decode, header-bounds equality and hash-locked .xgm ranges.
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['tools/probe-kino-props.mjs'], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Original prop verification stopped (${code}).`)));
});
const propsProbe = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/props-probe.json', root), 'utf8'));
assert.equal(propsProbe.status, 'original-kino-props-verified');
const PAK_ROUTES = { 'zombie_theater.pak': '/api/slice/files/kino-pak', 'common_zombie.pak': '/api/slice/files/common-zombie-pak' };
const props = { status: 'original-kino-props-verified', models: propsProbe.props.map(p => {
  if (p.stream && !PAK_ROUTES[p.stream.file]) throw new Error(`Prop ${p.name} streams from an unserved PAK.`);
  return { ...p, stream: p.stream && { ...p.stream, route: PAK_ROUTES[p.stream.file] } };
}), gameplayReady: false };
// High-resolution world texture mips (files/highmip.pak, REL "0/%s.hi" names).
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['tools/probe-kino-highmip.mjs'], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Original highmip verification stopped (${code}).`)));
});
const highmipProbe = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/highmip-probe.json', root), 'utf8'));
assert.equal(highmipProbe.status, 'original-kino-highmips-verified'); assert.ok(highmipProbe.images.length > 0);
const highmip = { status: highmipProbe.status, images: highmipProbe.images.map(i => ({ ...i, route: '/api/slice/files/highmip-pak' })), gameplayReady: false };
// Original sounds (zmb_* banks): streamed variants as hash-locked PAK ranges.
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['tools/probe-kino-sounds.mjs'], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Original sound verification stopped (${code}).`)));
});
const soundsProbe = JSON.parse(await readFile(new URL('.runtime/database-subset-wasm/sounds-probe.json', root), 'utf8'));
assert.equal(soundsProbe.status, 'original-kino-sounds-verified');
const SOUND_ROUTES = { 'sound.pak': '/api/slice/files/sound-pak', 'voice.pak': '/api/slice/files/voice-pak' };
const sounds = { status: soundsProbe.status, banks: soundsProbe.banks, aliases: Object.fromEntries(Object.entries(soundsProbe.sounds).map(([alias, s]) => [alias, { bank: s.bank, variants: s.variants.map(v => v.type === 'streamed' ? { ...v, route: SOUND_ROUTES[v.file] } : v) }])), gameplayReady: false };
// Separate retail movement oracle (PM_Accelerate 0x80816A64, PM_ClipVelocity
// 0x80815938). Its Node behaviour is covered by tests/native-movement.test.mjs.
const movement = { status: 'retail-accelerate-and-clip-velocity-subset', entries: { accelerate: '0x80816A64', clipVelocity: '0x80815938' },
  module: await descriptor('movement-subset-module', '.runtime/movement-subset-wasm/movement-subset.mjs'),
  wasm: await descriptor('movement-subset-wasm', '.runtime/movement-subset-wasm/movement-subset.wasm'), gameplayReady: false };
const sources = await Promise.all(['web/runtime/native-database.mjs', 'web/runtime/native-collision.mjs', 'web/runtime/native-weapons.mjs', 'web/runtime/native-world.mjs', 'web/runtime/gx-texture.mjs', 'web/runtime/t5-assets.mjs', 'web/runtime/native-kino-session.mjs', 'web/runtime/native-kino-worker.mjs', 'web/runtime/native-kino-client.mjs', 'web/runtime/native-map-ents.mjs', 'web/runtime/native-movement.mjs', 'web/runtime/native-xmodel.mjs', 'web/runtime/wii-skinning.mjs', 'runtime/recomp/subset_chassis.c', 'runtime/recomp/wii_platform_cpu.h', 'tools/build-kino-subset-wasm.mjs', 'tools/probe-native-zone.mjs', 'tools/probe-native-lifecycle.mjs', 'tools/probe-world-render.mjs', 'tools/probe-kino-props.mjs', 'tools/probe-kino-highmip.mjs', 'web/runtime/native-highmip.mjs', 'tools/probe-kino-sounds.mjs', 'web/runtime/native-sound-banks.mjs', 'web/runtime/wii-dsp-adpcm.mjs', 'web/game/kino-sound-events.mjs', 'tools/verify-native-database.mjs'].map(async file => ({ file, sha256: hash(await readFile(new URL(file, root))) })));
const report = {
  schemaVersion: 1, generatedAt: new Date().toISOString(), status: 'native-kino-database-model-and-collision-verified',
  environment: 'Node WebAssembly; browser execution and game FPS not verified by this report', gameplayReady: false,
  executable: {
    dol: await descriptor('main-dol', '.runtime/host/SC7E52/DATA/sys/main.dol'),
    rel: await descriptor('zombies-rel', '.runtime/host/SC7E52/DATA/files/wii_t5zombie_revf_rel.rel'),
    fst: await descriptor('kino-fst', '.runtime/host/SC7E52/DATA/sys/fst.bin'),
    module: await descriptor('database-subset-module', '.runtime/database-subset-wasm/database-subset.mjs'),
    wasm: await descriptor('database-subset-wasm', '.runtime/database-subset-wasm/database-subset.wasm'),
  }, sources, zones, world, mapEnts, movement, props, highmip, sounds,
  m1911: { name: 'm1911_zm', viewmodel: probe.m1911.viewmodels[0].name, hands: probe.m1911.hands.name,
    bones: probe.m1911.viewmodels[0].bones, handsBones: probe.m1911.hands.bones,
    animationNames: probe.m1911.animations.filter(a => a.name).map(a => a.name),
    stream: { ...stream, route: '/api/slice/files/common-zombie-pak', sha256: hash(payload) }, binding: probe.m1911.nativeStreamBinding,
  },
  collision: { name: probe.collision.name, subModels: probe.collision.subModels, cases: probe.collision.cases, originalEntry: probe.collision.originalEntry },
  bodyLoaderWeaponRegistry: probe.weaponRegistry,
  weaponRegistry: { status: 'original-m1911-registered', ...lifecycle.m1911 },
  nativeArmory: lifecycle.armory.map(({ name, index }) => ({ name, index })),
  lifecycle: { status: lifecycle.status, dvdReads: lifecycle.dvdReads, zones: lifecycle.loaded, flags: 2, flagsPlanRecovered: false, gameplayReady: false },
  weaponDirectories: probe.weaponDirectories.map(z => ({ file: z.file, weapons: z.weapons.map(w => w.name) })),
  pending: ['Recover complete retail startup zone flag plan; current lifecycle probe uses flags=2', 'Original Pmove player-state and handler initialization', 'World/material/texture renderer and DObj hands attachment', 'Original weapon state machine', 'Original script VM and Zombies server loop', 'Input, audio and networking integration'],
};
await writeFile(new URL('build/native-database-status.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, zones: zones.length, registeredAssets: zones.reduce((n, z) => n + z.assets, 0), subModels: report.collision.subModels, gameplayReady: false }, null, 2));
