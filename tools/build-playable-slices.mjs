import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const slash = (path) => relative(root, path).replaceAll("\\", "/");

async function artifact(id, path, route) {
  const bytes = await readFile(path);
  const compression = path.endsWith('.ff') ? (() => {
    const { zlibOffset } = parseFastfileEnvelope(bytes);
    const inflated = inflateSync(bytes.subarray(zlibOffset), { info: true });
    return { zlibOffset, zlibBytes: inflated.engine.bytesWritten, decompressedBytes: inflated.buffer.length, decompressedSha256: createHash('sha256').update(inflated.buffer).digest('hex') };
  })() : {};
  return {
    id,
    file: slash(path),
    route,
    bytes: (await stat(path)).size,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    ...compression,
  };
}

async function slice({ id, mode, map, mapId, discId, dol, rel, relId, relBase, runtimeDir, runtimeStem, trace, content }) {
  const traceData = JSON.parse(await readFile(join(root, "build", trace), "utf8"));
  const componentInputs = { dol: await artifact(`${id}-dol`, dol, `/api/slice/files/${id}-dol`), rel: { ...await artifact(relId, rel, `/api/slice/files/${relId}`), fixedBase: relBase }, content: await Promise.all(content.map(([assetId, path]) => artifact(assetId, path, `/api/slice/files/${assetId}`))) };
  return {
    id, mode, map, mapId, discId,
    executionModel: "Ahead-of-time PowerPC to C to WebAssembly; no instruction interpreter",
    executable: {
      dol: componentInputs.dol,
      rel: componentInputs.rel,
      wasm: await artifact(`${id}-subset-wasm`, join(root, ".runtime", runtimeDir, `${runtimeStem}-subset.wasm`), `/api/slice/files/${id}-subset-wasm`),
      module: await artifact(`${id}-subset-module`, join(root, ".runtime", runtimeDir, `${runtimeStem}-subset.mjs`), `/api/slice/files/${id}-subset-module`),
    },
    nativeComponents: id === 'kino' ? [...await animationComponent(componentInputs), ...await databaseComponent(componentInputs)] : [],
    trace: traceData,
    content: componentInputs.content,
    readiness: {
      translatedConstructor: traceData.status === 'entry-returned',
      retailWorldRendered: false,
      retailViewmodelRendered: false,
      retailCollisionLoaded: false,
      retailGameLoopRunning: false,
      retailDiveToProneVerified: false,
      gameplayReady: false,
    },
  };
}

async function animationComponent(inputs) {
  const folder = join(root, '.runtime', 'animation-subset-wasm');
  try {
    const wasm = await artifact('animation-subset-wasm', join(folder, 'animation-subset.wasm'), '/api/slice/files/animation-subset-wasm');
    const module = await artifact('animation-subset-module', join(folder, 'animation-subset.mjs'), '/api/slice/files/animation-subset-module');
    const verification = await readFile(join(root, 'build', 'native-animation-status.json'), 'utf8').then(JSON.parse).catch(() => null);
    const sourceHash = async path => createHash('sha256').update(await readFile(join(root, path))).digest('hex');
    const verified = verification?.hashes?.wasm === wasm.sha256 && verification?.hashes?.module === module.sha256 && verification?.status === 'native-pose-and-single-model-hierarchy-verified'
      && verification.hashes.dol === inputs.dol.sha256 && verification.hashes.rel === inputs.rel.sha256
      && verification.hashes.animationPak === inputs.content.find(a => a.id === 'highanim')?.sha256
      && verification.sources.every(s => inputs.content.some(a => a.sha256 === s.sha256))
      && verification.hashes.nativeAdapter === await sourceHash('web/runtime/native-animation.mjs')
      && verification.hashes.modelDecoder === await sourceHash('web/runtime/t5-assets.mjs')
      && verification.hashes.animationDecoder === await sourceHash('web/runtime/wii-animation.mjs');
    return [{ id: 'animation-binder', entry: '0x80AB45E8', status: verified ? verification.status : 'native-animation-subset-unverified', gameplayReady: false,
      wasm, module, verification: verified ? { environment: verification.environment, clipsVerified: verification.clipsVerified, m1911ClipsVerified: verification.m1911ClipsVerified, model: verification.model, gameFpsMeasured: false } : null,
    }];
  } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}

async function databaseComponent(inputs) {
  try {
    const report = JSON.parse(await readFile(join(root, 'build', 'native-database-status.json'), 'utf8'));
    const folder = join(root, '.runtime', 'database-subset-wasm');
    const wasm = await artifact('database-subset-wasm', join(folder, 'database-subset.wasm'), '/api/slice/files/database-subset-wasm');
    const module = await artifact('database-subset-module', join(folder, 'database-subset.mjs'), '/api/slice/files/database-subset-module');
    const sourceMatches = await Promise.all(report.sources.map(async s => createHash('sha256').update(await readFile(join(root, s.file))).digest('hex') === s.sha256));
    const verified = report.status === 'native-kino-database-model-and-collision-verified' && report.gameplayReady === false
      && report.executable.wasm.sha256 === wasm.sha256 && report.executable.module.sha256 === module.sha256
      && report.executable.dol.sha256 === inputs.dol.sha256 && report.executable.rel.sha256 === inputs.rel.sha256 && sourceMatches.every(Boolean)
      && report.zones.filter(z => z.id !== 'boot-zombie').every(z => inputs.content.some(a => a.id === z.id && a.sha256 === z.sha256));
    return [{ id: 'native-database-collision', entry: '0x808C5244', status: verified ? report.status : 'native-database-subset-unverified',
      manifestRoute: '/api/native-kino', worker: '/web/runtime/native-kino-worker.mjs', wasm, module, gameplayReady: false,
      verification: verified ? { environment: report.environment, zones: report.zones.length, registeredAssets: report.zones.reduce((n, z) => n + z.assets, 0),
        collisionSubModels: report.collision.subModels, nativeWeaponRegistryReady: report.weaponRegistry?.status === 'original-m1911-registered', originalZoneLifecycle: report.lifecycle?.status === 'native-outer-zone-returned', worldRendered: false, gameFpsMeasured: false } : null }];
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

const bo = join(root, ".runtime", "host", "SC7E52", "DATA");
const mw3 = join(root, ".runtime", "host", "SM8E52", "DATA");

const slices = await Promise.all([
  slice({
    id: "kino", mode: "zombies", map: "Kino der Toten", mapId: "zombie_theater", discId: "SC7E52",
    dol: join(bo, "sys", "main.dol"), rel: join(bo, "files", "wii_t5zombie_revf_rel.rel"), relId: "zombies-rel", relBase: "0x80800000",
    runtimeDir: "kino-subset-wasm", runtimeStem: "kino", trace: "kino-subset-trace.json",
    content: [
      ["kino-zone", join(bo, "files", "zombie_theater.ff")], ["kino-load", join(bo, "files", "zombie_theater_load.ff")],
      ["kino-loose", join(bo, "files", "zombie_theater_loose.ff")], ["kino-pak", join(bo, "files", "zombie_theater.pak")],
      ["common-zombie", join(bo, "files", "common_zombie.ff")],
      ["common-zombie-pak", join(bo, "files", "common_zombie.pak")],
      ["kino-temp", join(bo, "files", "zombie_theater_temp.ff")],
      ["common-level-temp-zombie", join(bo, "files", "common_level_temp_zombie.ff")],
      ["highanim", join(bo, "files", "highanim.pak")],
    ],
  }),
  slice({
    id: "nuketown", mode: "multiplayer", map: "Nuketown", mapId: "mp_nuked", discId: "SC7E52",
    dol: join(bo, "sys", "main.dol"), rel: join(bo, "files", "wii_t5mp_revf_rel.rel"), relId: "multiplayer-rel", relBase: "0x80800000",
    runtimeDir: "nuketown-subset-wasm", runtimeStem: "multiplayer", trace: "nuketown-subset-trace.json",
    content: [
      ["nuketown-zone", join(bo, "files", "mp_nuked.ff")], ["nuketown-load", join(bo, "files", "mp_nuked_load.ff")],
      ["nuketown-loose", join(bo, "files", "mp_nuked_loose.ff")], ["nuketown-pak", join(bo, "files", "mp_nuked.pak")],
    ],
  }),
  slice({
    id: "underground", mode: "survival", map: "Underground", mapId: "mp_underground", discId: "SM8E52",
    dol: join(mw3, "sys", "main.dol"), rel: join(mw3, "files", "iw5so_revf_rel.rel"), relId: "survival-rel", relBase: "0x80800000",
    runtimeDir: "underground-subset-wasm", runtimeStem: "survival", trace: "underground-subset-trace.json",
    content: [
      ["underground-zone", join(mw3, "files", "mp_underground.ff")], ["underground-load", join(mw3, "files", "mp_underground_load.ff")],
      ["underground-survival", join(mw3, "files", "so_survival_mp_underground.ff")],
      ["underground-survival-loose", join(mw3, "files", "so_survival_mp_underground_loose.ff")],
      ["common-survival", join(mw3, "files", "common_survival.ff")], ["common-specialops", join(mw3, "files", "common_specialops.ff")],
    ],
  }),
]);

// Survival stand-ins: every multiplayer map the multiplayer loader verified
// (build/native-mp-status.json) can host the Survival AI's waves. They load
// through /api/native-mp like multiplayer; nothing here claims gameplay.
const mpStatus = await readFile(join(root, 'build', 'native-mp-status.json'), 'utf8').then(JSON.parse).catch(() => null);
const MP_TITLES = { mp_nuked: 'Nuketown', mp_firingrange: 'Firing Range', mp_mountain: 'Summit', mp_array: 'Array', mp_cosmodrome: 'Launch' };
for (const [mapId, record] of Object.entries(mpStatus?.maps ?? {})) {
  // Survival readiness (verify-native-mp): decodable soldier/dog bodies and landing spawns.
  if (record.status !== 'world-and-spawns-loaded' || !MP_TITLES[mapId] || record.survival?.ready !== true) { if (MP_TITLES[mapId]) console.log(`Survival stand-in ${mapId} not listed: ${record.survival?.reason ?? record.status}`); continue; }
  slices.push({ id: `survival-${mapId}`, mode: 'survival', map: MP_TITLES[mapId], mapId, discId: 'SC7E52', standIn: true, standInFor: 'mp_underground', nativeManifest: '/api/native-mp',
    executionModel: 'Ahead-of-time PowerPC to C to WebAssembly; no instruction interpreter',
    readiness: { translatedConstructor: false, retailWorldRendered: false, retailViewmodelRendered: false, retailCollisionLoaded: false, retailGameLoopRunning: false, retailDiveToProneVerified: false, gameplayReady: false } });
}

// More multiplayer maps (beyond the constructor-traced Nuketown): a verified
// map is listed when its own zones carry decodable team bodies (soldier and
// armor sets; mp-adapter passes them to mp-net-match) and at least 90% of the
// original spawns land on collision (chooseMpSpawn skips the rest). Otherwise other players would be invisible or fall.
for (const [mapId, record] of Object.entries(mpStatus?.maps ?? {})) {
  if (mapId === 'mp_nuked' || !MP_TITLES[mapId]) continue;
  const s = record.survival;
  if (record.status !== 'world-and-spawns-loaded' || !s?.soldier || !s.juggernaut || !(s.spawns > 0 && s.spawnsLanding >= Math.ceil(s.spawns * 0.9))) { console.log(`Multiplayer ${mapId} not listed: ${s?.reason ?? record.status}`); continue; }
  slices.push({ id: `multiplayer-${mapId}`, mode: 'multiplayer', map: MP_TITLES[mapId], mapId, discId: 'SC7E52', nativeManifest: '/api/native-mp',
    executionModel: 'Ahead-of-time PowerPC to C to WebAssembly; no instruction interpreter',
    readiness: { translatedConstructor: false, retailWorldRendered: false, retailViewmodelRendered: false, retailCollisionLoaded: false, retailGameLoopRunning: false, retailDiveToProneVerified: false, gameplayReady: false } });
}

// Campaign preview: World at War Wii Makin, once verify-native-t4 has loaded
// its zones, collision, entities and complete world (build/native-t4-status.json).
const t4Status = await readFile(join(root, 'build', 'native-t4-status.json'), 'utf8').then(JSON.parse).catch(() => null);
const mak = t4Status?.levels?.mak;
if (mak?.status === 'zones-loaded' && mak.world?.complete === true && mak.mapEnts?.entities > 0) {
  slices.push({ id: 'campaign-mak', mode: 'coop', map: 'Makin', mapId: 'campaign', level: 'mak', discId: 'RVYE52', nativeManifest: '/api/native-t4',
    executionModel: 'Ahead-of-time PowerPC to C to WebAssembly; no instruction interpreter',
    readiness: { translatedConstructor: false, retailWorldRendered: false, retailViewmodelRendered: false, retailCollisionLoaded: false, retailGameLoopRunning: false, retailDiveToProneVerified: false, gameplayReady: false } });
} else console.log(`Campaign preview (mak) not listed: ${mak?.status ?? 'no native-t4 record'}`);

// Zombies preview: World at War Wii Asylum (mp_asylum with the Kino zombie
// rules), once verify-native-t4mp has loaded its zones, collision and entities
// (build/native-t4mp-status.json). The world may still be partial; the adapter's
// preview stage says so.
const t4mpStatus = await readFile(join(root, 'build', 'native-t4mp-status.json'), 'utf8').then(JSON.parse).catch(() => null);
const asylum = t4mpStatus?.maps?.mp_asylum;
if (asylum?.status === 'zones-loaded' && asylum.collision?.subModels > 0 && asylum.mapEnts?.entities > 0) {
  slices.push({ id: 'zombies-zm_asylum', mode: 'zombies', map: 'Asylum', mapId: 'zm_asylum', level: 'mp_asylum', discId: 'RVYE52', nativeManifest: '/api/native-t4mp',
    executionModel: 'Ahead-of-time PowerPC to C to WebAssembly; no instruction interpreter',
    readiness: { translatedConstructor: false, retailWorldRendered: false, retailViewmodelRendered: false, retailCollisionLoaded: false, retailGameLoopRunning: false, retailDiveToProneVerified: false, gameplayReady: false } });
} else console.log(`Zombies preview (Asylum) not listed: ${asylum?.status ?? 'no native-t4mp record'}`);

const output = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  product: "cod.city",
  movementRequirements: {
    diveToProne: {
      required: true,
      donor: 'Black Ops Wii',
      status: 'native-gameplay-path-unverified',
      implementation: 'Original gameplay/animation path; no browser-physics substitute',
      acceptance: ['Sprint-to-prone input', 'Native airborne transition and landing collision', 'Native weapon interruption/recovery', 'Mouse/keyboard and gamepad bindings'],
    },
  },
  status: "three-constructor-tests-not-gameplay",
  slices,
};
await writeFile(join(root, "build", "playable-slices.json"), `${JSON.stringify(output, null, 2)}\n`, "utf8");
// Lobby rotations for /api/matchmaking (server.mjs readyMultiplayerMaps): every
// map with a launchable slice. `ready` means a verified preview slice exists in
// this build; no map is gameplayReady.
const rotation = mode => slices.filter(s => s.mode === mode && (mode !== 'survival' || s.standIn)).map(s => ({ id: s.mapId, name: s.map, ready: true, gameplayReady: false }));
await writeFile(join(root, "build", "multiplayer-maps.json"), `${JSON.stringify({ schemaVersion: 1, status: 'preview-slices-not-gameplay', maps: rotation('multiplayer'), survival: rotation('survival') }, null, 2)}\n`, "utf8");
console.log(slices.map((entry) => entry.standIn ? `${entry.map}: Survival stand-in (${entry.mapId})` : entry.mode === 'coop' ? `${entry.map}: campaign preview (${entry.level})` : entry.nativeManifest === '/api/native-t4mp' ? `${entry.map}: zombies preview (${entry.level})` : !entry.trace ? `${entry.map}: ${entry.mode} (${entry.mapId}, /api/native-mp)` : `${entry.map}: ${entry.trace.status}, ${entry.trace.dispatches} dispatches`).join("\n"));
