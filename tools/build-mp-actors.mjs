import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { probeMpZones, MP_ZONE_CHAIN } from './probe-mp-zones.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findInlineWiiAnimations } from '../web/runtime/wii-animation.mjs';

// Multiplayer player skeletons for the actor service (same format as
// build/kino-actors.json): bone names, parents, XModel baseMat bind pose, the
// original per-bone hit boxes (XBoneInfo +172) and hit-location classes
// (partClassification +24), read from the multiplayer-REL database. Bone
// names come from pairing each DB-resident animation's bone-id array (+68)
// with its zone record, as for Kino.
// Several maps merge (first map wins): Nuketown's CIA/Spetsnaz, Array's winter
// sets, Firing Range's Cuban sets. Bone ids are per-load script strings, so each
// map resolves its own names.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/files/', root), maps = process.argv.length > 2 ? process.argv.slice(2) : ['mp_nuked', 'mp_array', 'mp_firingrange'];
export const MP_PLAYER_BODIES = Object.freeze(['c_usa_cia_mp_body_standard', 'c_usa_cia_mp_body_armor', 'c_usa_cia_mp_body_camo', 'c_usa_cia_mp_body_flak', 'c_usa_cia_mp_body_utility',
  'c_rus_spet_mp_body_standard', 'c_rus_spet_mp_body_armor', 'c_rus_spet_mp_body_camo', 'c_rus_spet_mp_body_flak', 'c_rus_spet_mp_body_utility',
  ...['c_usa_ciawin', 'c_rus_spetwin', 'c_cub_tropas', 'c_cub_rebels'].flatMap(set => ['standard', 'armor', 'camo', 'flak', 'utility'].map(kind => `${set}_mp_body_${kind}`))]);
// Survival infantry stand-ins from the same zones: attack dog and helicopters.
export const MP_INFANTRY_MODELS = Object.freeze(['german_shepherd', 'vehicle_cobra_helicopter_mp_dark', 't5_veh_helo_hind_killstreak']);
const actors = {};
for (const map of maps) {
const report = await probeMpZones(map);
if (report.status !== 'collision-loaded') throw new Error(`${map}: ${report.status}`);
const db = report.db, names = new Map([[1, 'tag_origin']]);
try {
  const mem = db.memory, dv = (a, n) => { const b = mem.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const u32 = a => dv(a, 4).getUint32(0), u16 = a => dv(a, 2).getUint16(0), f32 = a => dv(a, 4).getFloat32(0);
  let conflicts = 0;
  for (const name of MP_ZONE_CHAIN(map)) {
    const bytes = await readFile(new URL(name + '.ff', host)), zone = inflateSync(bytes.subarray(parseFastfileEnvelope(bytes).zlibOffset));
    for (const a of findInlineWiiAnimations(zone, parseT5WiiZone(zone).scriptStrings)) {
      const asset = db.findAsset(4, a.name); if (!asset) continue;
      const ids = u32(asset.address + 68); if (!ids) continue;
      a.boneNames.forEach((n, i) => { const id = u16(ids + i * 2); if (names.has(id) && names.get(id) !== n) conflicts++; names.set(id, n); });
    }
  }
  if (conflicts) throw new Error(`${conflicts} conflicting bone-name ids.`);
  for (const name of [...MP_PLAYER_BODIES, ...MP_INFANTRY_MODELS]) {
    if (actors[name] && !actors[name].absent) continue;
    const asset = db.findAsset(5, name); if (!asset) { actors[name] = { absent: true }; continue; }
    const m = asset.address, numBones = mem.view(m + 4, 1)[0], numRoot = mem.view(m + 5, 1)[0];
    const ids = Array.from({ length: numBones }, (_, i) => u16(u32(m + 8) + i * 2));
    const distances = numBones > numRoot ? [...mem.view(u32(m + 12), numBones - numRoot)] : [];
    const parents = ids.map((_, i) => i < numRoot ? -1 : i - distances[i - numRoot]);
    const base = u32(m + 28), bind = Array.from({ length: numBones }, (_, i) => Array.from({ length: 7 }, (_, k) => +f32(base + i * 32 + k * 4).toFixed(6)));
    const info = u32(m + 172), hitBoxes = info ? Array.from({ length: numBones }, (_, i) => {
      const o = info + i * 44, box = Array.from({ length: 6 }, (_, k) => f32(o + k * 4));
      return box.every(v => v === 0) ? null : { mins: box.slice(0, 3).map(v => +v.toFixed(3)), maxs: box.slice(3).map(v => +v.toFixed(3)), radiusSquared: +f32(o + 36).toFixed(3) };
    }) : null;
    const parts = u32(m + 24), partClassification = parts ? [...mem.view(parts, numBones)] : null;
    actors[name] = { map, numBones, numRootBones: numRoot, boneIds: ids, bones: ids.map(id => names.get(id) ?? `#${id}`), parents, bind, hitBoxes, partClassification };
  }
} finally { db.dispose(); }
}
const out = { schemaVersion: 1, status: 'original-multiplayer-actor-skeletons', map: maps[0], maps, encoding: { bind: 'model-space quat xyzw + translation xyz (XModel baseMat)', hitBoxes: 'XBoneInfo bone-local bounds', partClassification: 'u8 hit-location class per bone' }, actors, gameplayReady: false };
await writeFile(new URL('build/mp-actors.json', root), JSON.stringify(out) + '\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(actors).map(([k, v]) => [k, v.absent ? 'absent' : `${v.numBones} bones, ${v.bones.filter(n => n.startsWith('#')).length} unnamed, ${v.hitBoxes?.filter(Boolean).length ?? 0} hit boxes, parts ${v.partClassification ? [...new Set(v.partClassification)].join('/') : '-'}`]))));
