import { readFile, readdir } from 'node:fs/promises';
import { probeT4Zones } from './probe-t4-zones.mjs';
import { readNativeCharacterModel, flattenCharacterModel, T4_XMODEL_LAYOUT } from '../web/runtime/native-xmodel.mjs';
import { readT4ActorData } from '../web/runtime/native-t4-actors.mjs';
import { createMpPlayerMotion, createPoseMapper } from '../web/game/mp-player-anim.mjs';
import * as THREE from '../web/vendor/three/three.module.js';
import { readNativeWorldT4 } from '../web/runtime/native-world-t4.mjs';
import { hiddenWorldLodSurfaces, buildWorldBatches } from '../web/game/kino-renderer.mjs';

const report = await probeT4Zones('mak');
if (report.status !== 'zones-loaded') throw Error(report.message);
try {
  const db = report.db, meta = JSON.parse(await readFile(new URL('../build/mp-player-motion.json', import.meta.url)));
  const motion = createMpPlayerMotion(meta, await readFile(new URL('../build/mp-player-motion.bin', import.meta.url)));
  const models = [];
  for (const name of ['charw_usa_raider_1', 'charw_usa_raider_sullivan', 'charw_jap_impinf_body5_1']) {
    const asset = db.zoneAssets(report.loaded.at(-1), 5).find(a => a.name === name);
    const model = readNativeCharacterModel(db.memory, asset.address, { layout: T4_XMODEL_LAYOUT });
    const actor = readT4ActorData(db.memory, asset.address, model), flat = flattenCharacterModel(model);
    const bind = actor.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(...b.slice(4)), new THREE.Quaternion(...b.slice(0, 4)), new THREE.Vector3(1, 1, 1)));
    const sampled = createPoseMapper(motion.boneNames, { names: actor.bones, bind: actor.bind, parents: actor.parents })(motion.sample('pb_stand_alert', 0));
    const matrices = bind.map((b, i) => new THREE.Matrix4().compose(new THREE.Vector3(...sampled.slice(i * 8 + 4, i * 8 + 7)), new THREE.Quaternion(...sampled.slice(i * 8, i * 8 + 4)), new THREE.Vector3(1, 1, 1)).multiply(b.clone().invert()));
    const bounds = { bind: [Infinity, -Infinity], posed: [Infinity, -Infinity] };
    model.surfaces.forEach((surface, i) => {
      surface.corners.forEach((corner, c) => {
        const p = new THREE.Vector3(...flat.surfaces[i].positions.slice(c * 3, c * 3 + 3));
        bounds.bind[0] = Math.min(bounds.bind[0], p.z); bounds.bind[1] = Math.max(bounds.bind[1], p.z);
        const influences = surface.influences?.[corner[0]] ?? surface.cornerInfluences?.[c] ?? [{ bone: surface.cornerBone?.[c] ?? surface.triBone?.[Math.floor(c / 3)] ?? 0, weight: 1 }];
        const result = new THREE.Vector3(), weight = influences.reduce((s, x) => s + x.weight, 0);
        for (const entry of influences) result.addScaledVector(p.clone().applyMatrix4(matrices[entry.bone]), entry.weight / weight);
        bounds.posed[0] = Math.min(bounds.posed[0], result.z); bounds.posed[1] = Math.max(bounds.posed[1], result.z);
      });
    });
    models.push({ name, bounds, bones: actor.bones.map((name, i) => ({ name, bind: actor.bind[i].slice(4), pose: [...sampled.slice(i * 8 + 4, i * 8 + 7)] })).filter(b => /ankle|ball|mainroot|origin|head/.test(b.name)) });
  }
  const pack = JSON.parse(await readFile(new URL('../build/ai-campaign-pack-mak.json', import.meta.url)));
  const origins = pack.spawners.filter(s => !s.spawner).slice(0, 12).map(s => {
    const [x,y,z] = s.origin, t = report.collisionCore.trace({ start:[x,y,z+64],end:[x,y,z-256],mins:[-8,-8,0],maxs:[8,8,8],mask:0x2810011 });
    const point = report.collisionCore.trace({start:[x,y,z+48],end:[x,y,z-160],mask:0x2810011});
    return { name:s.classname, x,y,z, floor:z+64-320*t.fraction, startSolid:t.startSolid, pointFloor:z+48-208*point.fraction, pointSolid:point.startSolid };
  });
  const folder = new URL('../.runtime/host/RVYE52/DATA/files/mak/',import.meta.url), cells=[];
  for(const name of (await readdir(folder)).filter(n=>n.endsWith('.sgm'))) cells.push({name,payload:await readFile(new URL(name,folder))});
  const world = readNativeWorldT4(db.memory,db.findAsset(17,'maps/mak.d3dbsp').address,{streamCells:cells,tolerant:true});
  const failures=world.materials.filter(m=>m.textures.some(t=>t.imageError)).map(m=>({name:m.name,errors:m.textures.filter(t=>t.imageError).map(t=>t.imageError)}));
  const hidden=hiddenWorldLodSurfaces(world.lodChains);
  const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),hit=new THREE.Vector3();
  for(const origin of origins) {
    const ray=new THREE.Ray(new THREE.Vector3(origin.x,origin.y,origin.z+128),new THREE.Vector3(0,0,-1)), hits=[];
    for(const surface of world.surfaces) {
      if(hidden.has(surface.surfaceId))continue;
      if(origin.x<surface.bounds[0]||origin.x>surface.bounds[3]||origin.y<surface.bounds[1]||origin.y>surface.bounds[4])continue;
      for(let k=0;k<surface.positions.length;k+=9) if(ray.intersectTriangle(a.fromArray(surface.positions,k),b.fromArray(surface.positions,k+3),c.fromArray(surface.positions,k+6),false,hit))hits.push({z:hit.z,material:world.materials.find(m=>m.id===surface.materialId)?.name});
    }
    origin.renderedSurfaces=hits.sort((a,b)=>b.z-a.z).slice(0,5);
  }
  const materials = world.materials.map(m => ({name:m.name, stateBits:m.stateBits, textures:m.textures.map(t=>({...t, image:world.images.find(i=>i.id===t.imageId)?.name})),
    sample:world.surfaces.find(s=>s.materialId===m.id)?.channels.map(c=>({id:c.gxId, name:c.name, range:c.values.reduce((range,x)=>[Math.min(range[0],x),Math.max(range[1],x)],[Infinity,-Infinity]), first:[...c.values.slice(0,8)]}))}));
  const batches = buildWorldBatches({...world,surfaces:world.surfaces.filter(s=>!hidden.has(s.surfaceId))});
  const tinted = batches.map(b=>({name:b.name,uvRange:b.uvs.reduce((range,x)=>[Math.min(range[0],x),Math.max(range[1],x)],[Infinity,-Infinity]),layers:b.layers.length,colored:b.colors.reduce((n,x,i)=>n+(i%3===1&&x<.2&&b.colors[i-1]>.9&&b.colors[i+1]>.9?1:0),0)})).filter(b=>b.colored);
  console.log(JSON.stringify({ models, origins, failures, materials, tinted, lodChains:world.lodChains.length, hiddenSurfaces:hidden.size }, null, 2));
  if (failures.length) process.exitCode = 1;
} finally { report.db.dispose(); }
