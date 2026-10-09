// Portable original Kino bodies for DiRECTOR on every supported MP map. All
// outputs remain ignored/local, and are served by the retail-data route gate.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeMaterialReader } from '../web/runtime/native-world.mjs';
import { readNativeCharacterModel, flattenCharacterModel } from '../web/runtime/native-xmodel.mjs';
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root), out = new URL('build/kino-director-actors/', root);
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root))), actors = JSON.parse(await readFile(new URL('build/kino-actors.json', root))).actors;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const names = ['c_ger_honorguard_body1_zt', 'c_ger_zombie_head1', 'c_ger_zombie_head2', 'c_ger_zombie_head3', 'c_ger_zombie_head4', 'c_zom_quad_body', 'c_zom_quad_head', 'zombie_wolf'];
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
for (const [key, bytes] of [['dol',dol],['rel',rel],['fst',fst]]) if (sha(bytes) !== manifest.executable[key].sha256) throw Error(`Original ${key} verification changed`);
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
const index = { schema: 1, status: 'original-director-actors', models: {} }; await mkdir(out, { recursive: true });
try {
  db.installFileTable(fst); for (const z of manifest.zones) { const bytes = await readFile(new URL('files/' + z.file, host)); if (sha(bytes) !== z.sha256) throw Error(`Original zone verification changed: ${z.file}`); db.loadOriginalZone(z.file.replace(/\.ff$/, ''), bytes); }
  const materials = createNativeMaterialReader(db.memory, { tolerant: true });
  for (const name of names) {
    const asset = db.findAsset(5, name), skeleton = actors[name]; if (!asset || !skeleton || skeleton.absent) throw Error(`Missing original actor ${name}`);
    const model = readNativeCharacterModel(db.memory, asset.address, { material: a => materials.material(a) }), flat = flattenCharacterModel(model), images = [];
    const chunks = []; let offset = 0;
    const put = values => { const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength), range = { offset, bytes: bytes.length }; chunks.push(bytes); offset += bytes.length; return range; };
    for (const [id, image] of materials.images) { if (!model.surfaces.some(s => s.material?.textures.some(t => t.imageId === id))) continue; images.push({ id, width: image.width, height: image.height, rgba: put(image.rgba) }); }
    const surfaces = model.surfaces.map((s, i) => ({ kind: s.kind, corners: s.corners, influences: s.influences, cornerInfluences: s.cornerInfluences, cornerBone: s.cornerBone, triBone: s.triBone, partBones: s.partBones, material: s.material, positions: put(flat.surfaces[i].positions), normals: put(flat.surfaces[i].normals), uvs: put(flat.surfaces[i].uvs) }));
    const metadata = JSON.stringify({ schema: 1, name, skeleton, surfaces, images }, (_key, value) => ArrayBuffer.isView(value) ? [...value] : value), bytes = Buffer.concat(chunks);
    await writeFile(new URL(`${name}.json`, out), metadata); await writeFile(new URL(`${name}.bin`, out), bytes);
    index.models[name] = { metadata: { route: `/build/kino-director-actors/${name}.json`, sha256: sha(metadata) }, data: { route: `/build/kino-director-actors/${name}.bin`, sha256: sha(bytes) } };
    console.log(`${name}: ${bytes.length} bytes`);
  }
} finally { db.dispose(); }
await writeFile(new URL('index.json', out), JSON.stringify(index));
