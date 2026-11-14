import { readFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createNativeDatabase } from '../../web/runtime/native-database.mjs';
import { createNativeDatabaseCore } from '../../web/runtime/native-database-core.mjs';
import { createNativeCollision } from '../../web/runtime/native-collision.mjs';
import { createNativeCollisionCore, MP_COLLISION_ADDRESSES } from '../../web/runtime/native-collision-core.mjs';
import { createNativeMovement } from '../../web/runtime/native-movement.mjs';
import { validateNativeKinoManifest } from '../../web/runtime/native-kino-session.mjs';
import { validateNativeMpManifest } from '../../web/runtime/native-mp-session.mjs';
import { parseEntityString, originalZombiesSpawns, readNativeMapEntsHeader, readNativeStringTable, zombieStartingPoints } from '../../web/runtime/native-map-ents.mjs';
import { originalMultiplayerSpawns } from '../../web/runtime/native-mp-ents.mjs';
import { createKinoPmove } from '../../web/game/kino-pmove.mjs';
import { weaponMoveScale } from '../../web/game/weapon-speed.mjs';
import { ladderVolumesFromSession, withLadderVolumes } from '../../web/game/map-ladders.mjs';
import { readNativeStaticModels } from '../../web/runtime/native-world.mjs';
import { createEntityCollision } from '../../web/game/kino-entity-collision.mjs';
import { partitionSndBrushes } from '../../web/game/snd-brushes.mjs';
import { createDedicatedZombiesSystems } from './zombies-systems.mjs';
import { createMotionLibrary } from '../../web/game/ai/zombie-motion.mjs';
import { hitPlayerHulls } from './player-hulls.mjs';
import { readDedicatedBrushBounds, brushAxis } from './brush-bounds.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function verified(path, descriptor) {
  const bytes = await readFile(path);
  if (bytes.length !== descriptor?.bytes || hash(bytes) !== descriptor.sha256) throw new Error('Dedicated native asset verification failed: ' + descriptor?.id);
  return bytes;
}
async function range(path, descriptor) {
  if (!Number.isSafeInteger(descriptor?.size) || descriptor.size < 1 || descriptor.size > 4 * 1024 * 1024 || !Number.isSafeInteger(descriptor.offset) || descriptor.offset < 0) throw new Error('Invalid dedicated entity stream.');
  const file = await open(path, 'r');
  try {
    const bytes = Buffer.alloc(descriptor.size); let at = 0;
    while (at < bytes.length) { const r = await file.read(bytes, at, bytes.length - at, descriptor.offset + at); if (!r.bytesRead) break; at += r.bytesRead; }
    if (at !== bytes.length || hash(bytes) !== descriptor.sha256) throw new Error('Dedicated entity stream verification failed.');
    return bytes;
  } finally { await file.close(); }
}

// Loads PRIVATE, admin-mounted inputs only. Nothing here serves retail files or
// accepts client asset paths. Uses the same original DB/CM/PM WASM as the game.
// No graphics, WebGL, browser globals or display server are needed.
export async function loadDedicatedNativeArena({ root, mapId, mode }) {
  const zombies = mode === 'zombies';
  if (!(zombies ? mapId === 'zombie_theater' : ['tdm', 'ffa'].includes(mode) && mapId === 'mp_nuked')) throw new Error('Dedicated native map is not mounted.');
  const json = async name => JSON.parse(await readFile(join(root, 'build', name + '.json'), 'utf8'));
  const manifest = await json(zombies ? 'native-database-status' : 'native-mp-status');
  if (zombies) validateNativeKinoManifest(manifest); else validateNativeMpManifest(manifest, mapId);
  const host = join(root, '.runtime', 'host', 'SC7E52', 'DATA'), files = join(host, 'files');
  const record = zombies ? manifest : manifest.maps[mapId], e = manifest.executable;
  const subset = zombies ? 'database-subset' : 'database-mp-subset';
  // Use the descriptor's known ID to select the fixed generated module name;
  // do not turn route strings from manifests into filesystem paths.
  const dbName = zombies ? 'database-subset' : 'database-mp-subset';
  const dbPath = join(root, '.runtime', subset + '-wasm', dbName + '.mjs');
  const movePath = join(root, '.runtime', 'movement-subset-wasm', 'movement-subset.mjs');
  const [dol, rel, fst, , wasmBinary, moveRel, , moveWasm] = await Promise.all([
    verified(join(host, 'sys', 'main.dol'), e.dol),
    verified(join(files, zombies ? 'wii_t5zombie_revf_rel.rel' : 'wii_t5mp_revf_rel.rel'), e.rel),
    verified(join(host, 'sys', 'fst.bin'), e.fst), verified(dbPath, e.module),
    verified(dbPath.replace(/\.mjs$/, '.wasm'), e.wasm),
    zombies ? verified(join(files, 'wii_t5zombie_revf_rel.rel'), e.rel) : verified(join(files, 'wii_t5zombie_revf_rel.rel'), manifest.movement.rel),
    verified(movePath, manifest.movement.module), verified(movePath.replace(/\.mjs$/, '.wasm'), manifest.movement.wasm),
  ]);
  let database, movement, disposed = false;
  try {
    const factory = (await import(pathToFileURL(dbPath).href)).default;
    const runtime = await factory({ wasmBinary });
    database = zombies ? createNativeDatabase(runtime, dol, rel, { zoneLifecycle: true }) : createNativeDatabaseCore(runtime, dol, rel, { profile: manifest.profile });
    database.installFileTable(fst);
    for (const z of record.zones) {
      if (!/^[a-z0-9_]+\.ff$/.test(z.file)) throw new Error('Invalid dedicated zone path.');
      const loaded = database.loadOriginalZone(z.file.replace(/\.ff$/, ''), await verified(join(files, z.file), z));
      if (loaded.assets !== z.assets || loaded.decompressedBytes !== z.decompressedBytes) throw new Error('Dedicated zone lifecycle differs from verification.');
    }
    const moveFactory = (await import(pathToFileURL(movePath).href)).default;
    movement = createNativeMovement(await moveFactory({ wasmBinary: moveWasm }), dol, moveRel);
    const collision = zombies ? createNativeCollision(database) : createNativeCollisionCore(database, MP_COLLISION_ADDRESSES);
    collision.loadMap(zombies ? undefined : record.collision.name);
    const ents = record.mapEnts, asset = database.findAsset(16, ents.name);
    if (!asset) throw new Error('Dedicated map entities are absent.');
    const header = readNativeMapEntsHeader(database.memory, asset.address);
    if (header.numEntityChars !== ents.numEntityChars) throw new Error('Dedicated map entity count differs from verification.');
    const bytes = header.entityStringAddress ? database.memory.view(header.entityStringAddress, header.numEntityChars)
      : await range(join(files, mapId + '.pak'), ents.stream);
    const entities = parseEntityString(new TextDecoder('latin1').decode(bytes).replace(/\0+$/, ''));
    const spawns = zombies ? originalZombiesSpawns(entities) : originalMultiplayerSpawns(entities, mode);
    const weapons = await json(zombies ? 'kino-weapons' : 'mp-weapons');
    if (weapons.source.relSha256 !== e.rel.sha256) throw new Error('Dedicated weapon definitions are for a different executable.');
    const map = zombies ? await json('kino-map') : null;
    const worldAsset = database.findAsset(17, ents.name);
    if (!worldAsset) throw new Error('Dedicated brush bounds are absent.');
    const brushModels = readDedicatedBrushBounds(database.memory, worldAsset.address);
    const clip = createEntityCollision({ traceWorld: r => collision.trace(r), traceModel: r => collision.traceModel(r), brushModels, anglesToAxis: brushAxis });
    const vec = text => String(text ?? '0 0 0').split(/\s+/).map(Number);
    const rawBrushes = map?.brushEntities ?? entities.filter(e => e.classname === 'script_brushmodel' && /^\*[1-9][0-9]*$/.test(e.model ?? ''));
    const sndSplit = partitionSndBrushes(rawBrushes, { map: mapId, gametype: mode });
    const kept = new Set(sndSplit.kept);
    const brushEntities = rawBrushes.filter(e => kept.has(e)).map(e => ({ model: Number(String(e.model).replace('*', '')), origin: Array.isArray(e.origin) ? e.origin : vec(e.origin), angles: Array.isArray(e.angles) ? e.angles : vec(e.angles) }));
    for (const e of brushEntities) clip.add('brush:' + e.model, { model: e.model, origin: e.origin, angles: e.angles });
    let staticModels = [];
    try { staticModels = readNativeStaticModels(database.memory, worldAsset.address); } catch { staticModels = []; }
    const ladders = ladderVolumesFromSession({ map: mapId, entities, staticModels, brushModels, database });
    const alive = () => { if (disposed) throw new Error('Dedicated native arena is disposed.'); };
    let aiData;
    if (zombies) {
      const motion = async name => {
        const metadata = await json(name), binary = await readFile(join(root, 'build', name + '.bin'));
        return createMotionLibrary(metadata, binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength));
      };
      const [sources, blockers, paths, zombieMotion, dogMotion, quadMotion] = await Promise.all([
        json('ai-kino-sources'), json('ai-kino-blockers'), json('kino-paths'), motion('ai-zombie-motion'), motion('ai-dog-motion'), motion('ai-quad-motion'),
      ]);
      aiData = { sources, blockers, paths, motion: zombieMotion, dogMotion, quadMotion };
    }
    const arena = {
      // Deliberate fail-closed gate. Snapshot interpolation and hitscan rewind
      // are in place; animated bone hitboxes are not. No switch turns this ranked.
      competitiveReady: false,
      coverage: { nativeCollision: true, nativeMovement: true, weaponTiming: true, zombiesAI: zombies,
        interactions: zombies, animatedPlayerHitboxes: false, browserTransport: true },
      trace(request) { alive(); return clip.trace(request); },
      hitPlayers: hitPlayerHulls,
      createMovement(player, index, respawn) {
        alive();
        const choices = zombies ? spawns : !respawn && mode === 'tdm' ? spawns.start[player.team ?? index % 2] : spawns.respawn;
        if (!choices?.length) throw new Error('Dedicated spawn points are absent.');
        const spawn = choices[index % choices.length];
        return createKinoPmove({ trace: withLadderVolumes(r => arena.trace(r), ladders.volumes), accelerate: r => movement.accelerate(r), clipVelocity: (v, n) => movement.clipVelocity(v, n), spawn,
          weaponSpeedScale: ads => weaponMoveScale(player.inventory?.current?.stats, ads) });
      },
      async createZombies(host) {
        if (!zombies) throw new Error('No Zombies rules on this map.');
        const table = database.findAsset(38, 'mp/zombiemode.csv');
        if (!table) throw Error('Original Zombies starting-points table is absent.');
        const startingPoints = zombieStartingPoints(readNativeStringTable(database.memory, table.address), host.combatants().length, 1);
        return createDedicatedZombiesSystems({ map, stats: weapons.weapons, aiData, clip, host, traceWorld: r => collision.trace(r), brushModels, startingPoints, entities, mapId });
      },
      dispose() { if (disposed) return; disposed = true; database.dispose(); movement.dispose(); },
    };
    return { arena, stats: weapons.weapons, weapon: zombies ? 'm1911_zm' : 'mp5k_mp' };
  } catch (error) { database?.dispose(); movement?.dispose(); throw error; }
}
