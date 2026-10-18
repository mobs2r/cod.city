import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { probeMpZones } from './probe-mp-zones.mjs';
import { readNativeWorldStreamDirectory } from '../web/runtime/native-world.mjs';
import { readNativeWorldMp as readNativeWorld } from '../web/runtime/native-world-mp.mjs';
import { readNativeMapEntsHeader, parseEntityString, worldspawnSettings } from '../web/runtime/native-map-ents.mjs';
import { originalMultiplayerSpawns, spawnCensus } from '../web/runtime/native-mp-ents.mjs';
import { mpMap } from '../web/runtime/native-mp-maps.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';

// Multiplayer map world + entities from the multiplayer-REL database: the
// GfxWorld (type 17) with its .sgm stream cells resolved by the original PAK
// lookup, and the MapEnts (type 16) text. Returns the browser descriptors
// (pak ranges + SHA-256) that build/native-mp-status.json records per map.
const root = new URL('../', import.meta.url);
const runtimeRoot = process.env.CODCITY_RUNTIME_ROOT
  ? pathToFileURL(resolve(process.env.CODCITY_RUNTIME_ROOT) + sep)
  : new URL('.runtime/', root);
const host = new URL('host/SC7E52/DATA/files/', runtimeRoot);
const sha = b => createHash('sha256').update(b).digest('hex');

export async function probeMpWorld(map) {
  const entry = mpMap(map), report = await probeMpZones(map);
  if (report.status !== 'collision-loaded') { report.db.dispose(); throw new Error(`${map}: ${report.status} (${report.message})`); }
  const db = report.db;
  try {
    const name = `maps/mp/${map}.d3dbsp`, paks = new Map();
    const pakBytes = async file => { if (!paks.has(file)) paks.set(file, await readFile(new URL(file, host))); return paks.get(file); };
    const asset = db.findAsset(17, name); if (!asset) throw new Error(`${name} GfxWorld is absent.`);
    const cells = [], streams = [];
    for (const source of readNativeWorldStreamDirectory(db.memory, asset.address)) {
      const file = db.resolvePackedFile(source.name);
      if (!file) throw new Error(`World stream ${source.name} has no PAK entry.`);
      const pak = await pakBytes(file.file), payload = pak.subarray(file.offset, file.offset + file.size);
      if (payload.length !== file.size || source.bytes !== file.size) throw new Error(`World stream ${source.name} size mismatch.`);
      cells.push({ name: source.name, payload });
      streams.push({ name: source.name, file: file.file, route: `/api/slice/files/${file.file === 'common_mp.pak' ? 'common-mp-pak' : entry.slug + '-pak'}`, key: file.key, offset: file.offset, size: file.size, sha256: sha(payload) });
    }
    const world = readNativeWorld(db.memory, asset.address, { streamCells: cells });
    const entsAsset = db.findAsset(16, name); if (!entsAsset) throw new Error(`${name} MapEnts is absent.`);
    const header = readNativeMapEntsHeader(db.memory, entsAsset.address);
    let text, entsStream = null;
    if (header.entityStringAddress) text = new TextDecoder('latin1').decode(db.memory.view(header.entityStringAddress, header.numEntityChars)).replace(/\0+$/, '');
    else {
      // Same rule as Kino (tools/probe-world-render.mjs): the text is the ONE
      // map .pak entry whose size equals the resident numEntityChars.
      const pakFile = `${map}.pak`, pak = await pakBytes(pakFile), candidates = readWiiPak(pak).filter(e => e.size === header.numEntityChars);
      if (candidates.length !== 1) throw new Error(`${name} entity text: ${candidates.length} exact-size PAK entries (need exactly one).`);
      const bytes = pak.subarray(candidates[0].offset, candidates[0].offset + candidates[0].size);
      text = new TextDecoder('latin1').decode(bytes);
      entsStream = { file: pakFile, route: `/api/slice/files/${entry.slug}-pak`, key: candidates[0].key, offset: candidates[0].offset, size: candidates[0].size, sha256: sha(bytes) };
    }
    const entities = parseEntityString(text);
    const propStreams = [];
    const propNames = new Set([...world.staticModels.map(p => p.name), ...entities.filter(e => e.classname === 'script_model' && e.model && !e.model.startsWith('*')).map(e => e.model)]);
    for (const propName of propNames) {
      const a = db.findAsset(5, propName); if (!a) continue;
      const h = readNativeModelBounds(db.memory, a.address); if (!h.streamBytes) continue;
      const f = db.resolvePackedFile(propName + '.xgm');
      if (!f || f.size !== h.streamBytes || !['common_mp.pak', `${map}.pak`].includes(f.file)) throw new Error(`Unresolved prop stream: ${propName}`);
      const bytes = (await pakBytes(f.file)).subarray(f.offset, f.offset + f.size);
      propStreams.push({ name: propName, file: f.file, key: f.key, offset: f.offset, size: f.size, route: `/api/slice/files/${f.file === 'common_mp.pak' ? 'common-mp-pak' : entry.slug + '-pak'}`, sha256: sha(bytes) });
    }
    const result = {
      propStreams,
      map, name, world: { surfaceCount: world.surfaces.length, materials: world.materials.length, images: world.images.length, triangles: world.surfaces.reduce((n, s) => n + s.triangleCount, 0), degenerateTriangles: world.degenerateTriangles, complete: world.complete, surfacesWithoutRetailGeometry: world.surfacesWithoutRetailGeometry, brushModels: world.brushModels?.length ?? 0, streams },
      entities: { count: entities.length, resident: !!header.entityStringAddress, numEntityChars: header.numEntityChars, stream: entsStream, census: spawnCensus(entities), worldspawn: worldspawnSettings(entities) },
      spawns: { tdm: (() => { try { const s = originalMultiplayerSpawns(entities, 'tdm'); return { start: s.start.map(l => l.length), respawn: s.respawn.length, first: s.start[0][0] }; } catch (e) { return { error: e.message }; } })(),
        ffa: (() => { try { return { respawn: originalMultiplayerSpawns(entities, 'ffa').respawn.length }; } catch (e) { return { error: e.message }; } })() },
      collision: report.collision, gameplayReady: false,
    };
    return { result, world, entities, db, collision: report.collisionApi };
  } catch (error) { db.dispose(); throw error; }
}

// Player-hull traces from every original spawn through the browser's entity
// clip (world + script_brushmodel via CM_TransformedBoxTrace), the same calls
// the adapter makes when placing the player.
export async function probeMpClip(map) {
  const { createEntityCollision } = await import('../web/game/kino-entity-collision.mjs');
  const { anglesToAxis } = await import('../web/game/kino-renderer.mjs');
  const { result, world, entities, db, collision } = await probeMpWorld(map);
  const clip = createEntityCollision({ traceWorld: r => collision.trace(r), traceModel: r => collision.traceModel(r), brushModels: world.brushModels, anglesToAxis });
  const brush = entities.filter(e => /^\*\d+$/.test(e.model ?? '') && e.classname === 'script_brushmodel').map(e => ({ model: Number(e.model.slice(1)), origin: (e.origin ?? '0 0 0').split(/\s+/).map(Number), angles: (e.angles ?? '0 0 0').split(/\s+/).map(Number) }));
  for (const e of brush) if (e.model > 0 && e.model < world.brushModels.length) clip.add('brush:' + e.model, e);
  const points = [...originalMultiplayerSpawns(entities, 'tdm').start.flat(), ...originalMultiplayerSpawns(entities, 'tdm').respawn, ...originalMultiplayerSpawns(entities, 'ffa').respawn];
  let landed = 0;
  for (const s of points) {
    const t = clip.trace({ start: [s.origin[0], s.origin[1], s.origin[2] + 1], end: [s.origin[0], s.origin[1], s.origin[2] - 256], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
    const shot = clip.trace({ start: [s.origin[0], s.origin[1], s.origin[2] + 60], end: [s.origin[0] + 4000 * Math.cos(s.angles[1] * Math.PI / 180), s.origin[1] + 4000 * Math.sin(s.angles[1] * Math.PI / 180), s.origin[2] + 60], mask: 0x2802831 });
    if (t.fraction < 1 && !t.startSolid && shot.fraction <= 1) landed++;
  }
  return { result: { ...result, clip: { brushEntities: brush.length, spawnsTraced: points.length, landed } }, db };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const map = process.argv[2] ?? 'mp_nuked';
  if (process.argv.includes('--grow-report')) {
    // Report shape the grow loop reads (status / missing / zone).
    let out;
    try { const { result, db } = await probeMpClip(map); db.dispose(); out = { status: 'clip-verified', clip: result.clip }; }
    catch (error) { const missing = /stopped at (0x[0-9a-f]+)/i.exec(error.message)?.[1]; out = { status: 'stopped', zone: 'clip', message: error.message, missing: missing ? '0x' + Number(missing).toString(16).toUpperCase() : null }; }
    console.log(JSON.stringify(out)); process.exit(out.status === 'clip-verified' ? 0 : 1);
  }
  const { result, db } = await probeMpWorld(map);
  db.dispose();
  console.log(JSON.stringify({ ...result, world: { ...result.world, streams: result.world.streams.length } }, null, 2));
}
