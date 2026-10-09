import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { probeMpZones } from './probe-mp-zones.mjs';
import { createNativeMaterialReader } from '../web/runtime/native-world.mjs';
import { readNativeCharacterModel, flattenCharacterModel } from '../web/runtime/native-xmodel.mjs';
import { encodePNG } from './channel-art.mjs';

const root = new URL('../', import.meta.url), folder = new URL('.runtime/customization/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
const actors = JSON.parse(await readFile(new URL('build/mp-actors.json', root))).actors;
const catalog = JSON.parse(await readFile(new URL('catalog.json', folder)));
await mkdir(folder, { recursive: true });
const report = await probeMpZones('mp_nuked'), db = report.db;
const players = [];
try {
  if (report.status !== 'collision-loaded') throw Error('Player source zones unavailable');
  const reader = createNativeMaterialReader(db.memory, { tolerant: true });
  for (const [modelName, skeleton] of Object.entries(actors)) {
    if (skeleton.absent || !/^c_(usa_cia|rus_spet)_mp_body_/.test(modelName)) continue;
    const asset = db.findAsset(5, modelName); if (!asset) continue;
    const model = readNativeCharacterModel(db.memory, asset.address, { material: a => reader.material(a) }), flat = flattenCharacterModel(model), textures = [];
    const surfaces = [];
    for (const [i, s] of model.surfaces.entries()) {
      const link = s.material?.textures?.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? s.material?.textures?.find(t => t.imageId !== null);
      const image = link && reader.images.get(link.imageId); if (!image) throw Error(`Player material missing: ${modelName} ${i}`);
      const png = encodePNG(image.rgba, image.width, image.height), imageHash = hash(png), id = 'player-atlas-' + imageHash.slice(0, 20);
      await writeFile(new URL(id + '.png', folder), png);
      let textureIndex = textures.findIndex(t => t.sha256 === imageHash);
      if (textureIndex < 0) { textureIndex = textures.length; textures.push({ route: '/api/customization/files/' + id, sha256: imageHash }); }
      const indices = [], weights = [];
      for (let c = 0; c < s.corners.length; c++) {
        const list = (s.kind === 'skinned' ? s.influences[s.corners[c][0]] : s.cornerInfluences?.[c] ?? [{ bone: s.kind === 'rigid' ? s.cornerBone?.[c] ?? s.triBone[Math.floor(c / 3)] : s.partBones[0] ?? 0, weight: 1 }]).slice(0, 4);
        const sum = list.reduce((n, w) => n + w.weight, 0); if (!(sum > 0)) throw Error('Invalid player skin weights');
        for (let k = 0; k < 4; k++) { indices.push(list[k]?.bone ?? 0); weights.push((list[k]?.weight ?? 0) / sum); }
      }
      surfaces.push({ material: s.material?.name, textureIndex, positions: [...flat.surfaces[i].positions], normals: [...flat.surfaces[i].normals], uvs: [...flat.surfaces[i].uvs], skinIndex: indices, skinWeight: weights });
    }
    const id = 'player-' + modelName, body = JSON.stringify({ schema: 1, name: modelName, bones: skeleton.bones, bind: skeleton.bind, surfaces });
    await writeFile(new URL(id + '.json', folder), body);
    const outfit = modelName.split('_body_')[1];
    players.push({ id: modelName, name: modelName.includes('usa_') ? 'CIA' : 'Spetsnaz', outfit, route: '/api/customization/files/' + id, sha256: hash(body), textures });
  }
} finally { db.dispose(); }
if (!players.length) throw Error('No original player models exported');
catalog.players = players;
await writeFile(new URL('catalog.json', folder), JSON.stringify(catalog, null, 2) + '\n');
console.log(`Exported ${players.length} original rigged player outfits.`);
