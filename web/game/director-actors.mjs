import { sha256Hex } from '../runtime/slice-loader.mjs';
import { createActorService } from './kino-actors.mjs';
// A small verified character bundle, not a second native map/database instance.
export async function loadDirectorActors({ THREE, scene, makeTexture, materialPresentation, fetcher = fetch, eyeTracers = false }) {
  const r = await fetcher('/build/kino-director-actors/index.json'); if (!r.ok) throw Error('Run node tools/build-director-actors.mjs to prepare cross-map zombies.');
  const index = await r.json(); if (index?.schema !== 1 || index.status !== 'original-director-actors' || Object.keys(index.models ?? {}).length > 32) throw Error('Invalid Director actor index');
  const verified = async entry => { if (!/^\/build\/kino-director-actors\/[a-z0-9_]+\.(json|bin)$/.test(entry.route)) throw Error('Invalid Director actor route'); const response = await fetcher(entry.route); if (!response.ok) throw Error('Director actor data missing'); const bytes = new Uint8Array(await response.arrayBuffer()); if (await sha256Hex(bytes) !== entry.sha256) throw Error('Director actor hash mismatch'); return bytes; };
  const actors = {}, characters = new Map();
  for (const [name, entry] of Object.entries(index.models)) {
    const [metadata, bytes] = await Promise.all([verified(entry.metadata), verified(entry.data)]), data = JSON.parse(new TextDecoder().decode(metadata));
    if (data.name !== name || data.schema !== 1 || !data.skeleton?.bones?.length || !data.surfaces?.length) throw Error('Invalid Director character');
    const slice = range => { if (!range || !Number.isInteger(range.offset) || !Number.isInteger(range.bytes) || range.offset < 0 || range.bytes < 1 || range.offset + range.bytes > bytes.length) throw Error('Invalid Director buffer range'); return bytes.buffer.slice(bytes.byteOffset + range.offset, bytes.byteOffset + range.offset + range.bytes); };
    actors[name] = data.skeleton;
    characters.set(name, { model: { surfaces: data.surfaces }, flat: { surfaces: data.surfaces.map(s => ({ positions: new Float32Array(slice(s.positions)), normals: new Float32Array(slice(s.normals)), uvs: new Float32Array(slice(s.uvs)) })) }, images: new Map(data.images.map(i => [i.id, { ...i, id: `director:${i.id}`, rgba: new Uint8Array(slice(i.rgba)) }])) });
  }
  return createActorService({ THREE, scene, makeTexture, materialPresentation, actors, idStart: 10000, eyeTracers, session: { loadCharacter: name => { const c = characters.get(name); if (!c) throw Error(`Director character ${name} unavailable`); return c; } } });
}
export function portableZombieData(data, survivalData) {
  return { ...data, paths: survivalData.pack.paths, blockers: { blockers: [], nodeGround: survivalData.pack.nodeGround }, sources: { ...data.sources, windows: [], spawners: [], zones: { arena: { volumes: [{ mins: [-65536, -65536, -65536], maxs: [65536, 65536, 65536] }], spawners: [], dogLocations: [], riseLocations: [] } }, initialZones: ['arena'], zoneAdjacency: [] } };
}
