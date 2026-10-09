import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeMaterialReader } from '../web/runtime/native-world.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { encodePNG } from './channel-art.mjs';

// Original Kino prop models for other modes (the Mystery Box in Survival and
// DiRECTOR on multiplayer maps): LOD0 surfaces flattened from the verified
// Kino database (streams bound by the original callback at their verified
// ranges) with each surface's color map as PNG. Read-only use of the Kino
// loader; output: build/kino-prop-bundles/<model>.json (+ .bin, .png),
// served to the loopback developer only (/build/kino-*).
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root), out = new URL('build/kino-prop-bundles/', root);
export const PROP_BUNDLES = Object.freeze(['zombie_treasure_box', 'zombie_treasure_box_lid', 'zombie_teddybear', 'zombie_vending_jugg', 'zombie_vending_sleight', 'zombie_vending_doubletap', 'zombie_vending_revive', 'zombie_3rd_perk_bottle_jugg', 'zombie_3rd_perk_bottle_sleight', 'zombie_3rd_perk_bottle_doubletap', 'zombie_3rd_perk_bottle_revive']);
const sha = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
await mkdir(out, { recursive: true });
const index = { schemaVersion: 1, status: 'original-kino-prop-bundles', models: {}, gameplayReady: false };
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const materials = createNativeMaterialReader(db.memory, { tolerant: true }), paks = new Map();
  for (const name of PROP_BUNDLES) {
    const expected = manifest.props?.models.find(m => m.name === name), asset = db.findAsset(5, name);
    if (!asset) throw new Error(`${name} is not resident in the Kino database.`);
    const header = readNativeModelBounds(db.memory, asset.address);
    if (header.streamBytes) {
      if (!expected?.stream) throw new Error(`${name} is streamed but has no verified range.`);
      const file = expected.stream.route.endsWith('kino-pak') ? 'zombie_theater.pak' : 'common_zombie.pak';
      if (!paks.has(file)) paks.set(file, await readFile(new URL('files/' + file, host)));
      const payload = paks.get(file).subarray(expected.stream.offset, expected.stream.offset + expected.stream.size);
      if (sha(payload) !== expected.stream.sha256) throw new Error(`${name} stream differs from verification.`);
      db.bindModelStream(asset.address, Uint8Array.from(payload));
    }
    const flat = flattenCharacterModel(readNativeCharacterModel(db.memory, asset.address, { material: a => materials.material(a) }));
    const chunks = [], surfaces = []; let offset = 0;
    const put = array => { const b = Buffer.from(array.buffer, array.byteOffset, array.byteLength); chunks.push(b); const o = offset; offset += b.length; return { offset: o, length: array.length }; };
    for (const [i, s] of flat.surfaces.entries()) {
      const link = s.material?.textures.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? s.material?.textures.find(t => t.imageId !== null);
      let image = null;
      if (link) { const img = materials.images.get(link.imageId); const png = encodePNG(img.rgba, img.width, img.height), file = `${name}-${i}.png`; await writeFile(new URL(file, out), png); image = { route: `/build/kino-prop-bundles/${file}`, sha256: sha(png), width: img.width, height: img.height, samplerState: link.samplerState }; }
      surfaces.push({ material: s.material?.name ?? null, positions: put(s.positions), normals: s.normals ? put(s.normals) : null, uvs: s.uvs ? put(s.uvs) : null, triangles: s.triangles, image });
    }
    const bin = Buffer.concat(chunks); await writeFile(new URL(`${name}.bin`, out), bin);
    index.models[name] = { data: { route: `/build/kino-prop-bundles/${name}.bin`, bytes: bin.length, sha256: sha(bin) }, mins: header.mins, maxs: header.maxs, surfaces };
  }
} finally { db.dispose(); }
await writeFile(new URL('index.json', out), JSON.stringify(index) + '\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(index.models).map(([k, v]) => [k, `${v.surfaces.length} surfaces, ${v.surfaces.reduce((n, s) => n + s.triangles, 0)} triangles, ${v.data.bytes} bytes`]))));
