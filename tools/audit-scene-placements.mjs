// Read-only audit: node tools/audit-scene-placements.mjs [--mp]
import { readFile } from 'node:fs/promises';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readNativeStaticModels, readNativeWorldLods } from '../web/runtime/native-world.mjs';
import { readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';
import { hiddenWorldLodSurfaces } from '../web/game/kino-renderer.mjs';
import { probeMpWorld } from './probe-mp-world.mjs';
const host = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url), mp = process.argv.includes('--mp');
let db, world;
if (mp) { const result = await probeMpWorld('mp_nuked'); db = result.db; world = result.world; }
else {
  db = createNativeDatabase(await factory(), await readFile(new URL('sys/main.dol', host)), await readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)), { zoneLifecycle: true });
  db.installFileTable(await readFile(new URL('sys/fst.bin', host)));
  for (const z of JSON.parse(await readFile(new URL('../build/native-database-status.json', import.meta.url))).zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
}
try {
  const asset = db.findAsset(17, mp ? 'maps/mp/mp_nuked.d3dbsp' : 'maps/zombie_theater.d3dbsp'), bytes = db.memory.view(asset.address, 28), count = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(24);
  const placements = readNativeStaticModels(db.memory, asset.address), chains = readNativeWorldLods(db.memory, asset.address, count), hidden = hiddenWorldLodSurfaces(chains);
  console.log(JSON.stringify({ placements: placements.length, lodChains: chains.length, hiddenDistantSurfaces: hidden.size,
    affectedProps: placements.filter(p => /chand|teleport|curtain/.test(p.name)).map(p => ({ ...p, bounds: readNativeModelBounds(db.memory, db.findAsset(5, p.name).address) })),
    levels: chains.map(c => ({ origin: c.origin, levels: c.levels.map(l => ({ distance: l.distance, surfaces: l.surfaceIds.length })) })),
    ...(world ? { hiddenMaterials: [...new Set(world.surfaces.filter(s => hidden.has(s.surfaceId)).map(s => world.materials.find(m => m.id === s.materialId)?.name))] } : {})
  }, null, 2));
} finally { db.dispose(); }
