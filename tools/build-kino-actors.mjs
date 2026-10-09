import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findInlineWiiAnimations } from '../web/runtime/wii-animation.mjs';

// Actor skeleton data for the game's actor service (ai-hooks.mjs): for each
// Kino character XModel, bone names, parent indices, bind pose in model space
// (XModel baseMat: quat xyzw + trans), the original per-bone hit boxes
// (XBoneInfo at +172: bone-local mins/maxs, center, radius^2; 44 bytes) and
// the per-bone hit-location class (partClassification, u8 per bone at +24).
// Bone names: global script-string ids resolved by pairing each DB-resident
// animation's bone-id array (+68) with its zone record's names. Global id 1
// (the unanimated actor root) is named tag_origin by convention (inferred).
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const MODELS = ['c_ger_honorguard_body1_zt', 'c_ger_zombie_head1', 'c_ger_zombie_head2', 'c_ger_zombie_head3', 'c_ger_zombie_head4',
  'char_ger_honorguard_body1_g_upclean', 'char_ger_honorguard_body1_g_rarmoff_1', 'char_ger_honorguard_body1_g_larmoff_1', 'char_ger_honorguard_body1_g_torso_1', 'char_ger_honorguard_body1_g_behead',
  'char_ger_honorguard_body1_g_lowclean', 'char_ger_honorguard_body1_g_rlegoff_1', 'char_ger_honorguard_body1_g_llegoff_1', 'char_ger_honorguard_body1_g_legsoff_1',
  'c_zom_quad_body', 'c_zom_quad_head', 'zombie_wolf',
  // Co-op player bodies: the four Kino characters (GX matrix-skinned, resident).
  'c_usa_dempsey_fb', 'c_rus_nikolai_fb', 'c_jap_takeo_fb', 'c_ger_richtofen_zombie_body', 'c_ger_richtofen_head'];
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
const actors = {}, names = new Map([[1, 'tag_origin']]);
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const mem = db.memory, dv = (a, n) => { const b = mem.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const u32 = a => dv(a, 4).getUint32(0), u16 = a => dv(a, 2).getUint16(0), f32 = a => dv(a, 4).getFloat32(0);
  let conflicts = 0;
  for (const z of manifest.zones) {
    const bytes = await readFile(new URL('files/' + z.file, host)), zone = inflateSync(bytes.subarray(parseFastfileEnvelope(bytes).zlibOffset));
    for (const a of findInlineWiiAnimations(zone, parseT5WiiZone(zone).scriptStrings)) {
      const asset = db.findAsset(4, a.name); if (!asset) continue;
      const ids = u32(asset.address + 68); if (!ids) continue;
      a.boneNames.forEach((n, i) => { const id = u16(ids + i * 2); if (names.has(id) && names.get(id) !== n) conflicts++; names.set(id, n); });
    }
  }
  if (conflicts) throw new Error(`${conflicts} conflicting bone-name ids.`);
  for (const name of MODELS) {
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
    actors[name] = { numBones, numRootBones: numRoot, boneIds: ids, bones: ids.map(id => names.get(id) ?? `#${id}`), parents, bind, hitBoxes, partClassification };
  }
} finally { db.dispose(); }
const report = { schemaVersion: 1, status: 'original-kino-actor-skeletons', encoding: { bind: 'model-space quat xyzw + translation xyz (XModel baseMat)', hitBoxes: 'XBoneInfo bone-local bounds', partClassification: 'u8 hit-location class per bone' }, actors, gameplayReady: false };
await writeFile(new URL('build/kino-actors.json', root), JSON.stringify(report) + '\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(actors).map(([k, v]) => [k, v.absent ? 'absent' : `${v.numBones} bones, ${v.bones.filter(n => n.startsWith('#')).length} unnamed, ${v.hitBoxes?.filter(Boolean).length ?? 0} hit boxes, parts ${v.partClassification ? [...new Set(v.partClassification)].join('/') : '-'}`]))));
