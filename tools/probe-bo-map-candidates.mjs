// Read-only candidate audit, not a readiness manifest or a gameplay unlock.
import {readFile} from 'node:fs/promises';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {MAP_DIRECTORY} from '../web/map-catalog.mjs';
import {MP_MAPS,mpZoneChain} from '../web/runtime/native-mp-maps.mjs';
import {createNativeDatabaseCore} from '../web/runtime/native-database-core.mjs';
import {createNativeCollisionCore,MP_COLLISION_ADDRESSES} from '../web/runtime/native-collision-core.mjs';
import {readNativeWorldStreamDirectory} from '../web/runtime/native-world.mjs';
import {readNativeWorldMp} from '../web/runtime/native-world-mp.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),assets=process.env.CODCITY_TEST_ASSETS;
if(!assets)throw Error('Set CODCITY_TEST_ASSETS to prepared private runtime inputs');
const base=join(assets,'host/SC7E52/DATA'),[dol,rel,fst,profile]=await Promise.all([
 readFile(join(base,'sys/main.dol')),readFile(join(base,'files/wii_t5mp_revf_rel.rel')),readFile(join(base,'sys/fst.bin')),readFile(join(root,'build/native-mp-profile.json'),'utf8').then(JSON.parse)]);
const factory=(await import(pathToFileURL(join(assets,'database-mp-subset-wasm/database-mp-subset.mjs')).href)).default;
for(const candidate of MAP_DIRECTORY.filter(m=>m.source==='SC7E52'&&!MP_MAPS.some(v=>v.map===m.mapId))){
 let db,runtime;const started=Date.now();
 try{
  runtime=await factory();db=createNativeDatabaseCore(runtime,dol,rel,{profile});db.installFileTable(fst);
  const entry={map:candidate.mapId,slug:candidate.mapId.slice(3)};
  for(const z of mpZoneChain(entry))db.loadOriginalZone(z.file.replace(/\.ff$/,''),await readFile(join(base,'files',z.file)));
  const collision=createNativeCollisionCore(db,MP_COLLISION_ADDRESSES),clip=collision.loadMap(`maps/mp/${entry.map}.d3dbsp`),asset=db.findAsset(17,`maps/mp/${entry.map}.d3dbsp`);
  if(!asset)throw Error('No original world asset');const cells=[],paks=new Map();
  for(const stream of readNativeWorldStreamDirectory(db.memory,asset.address)){
   const file=db.resolvePackedFile(stream.name);if(!file)throw Error('Missing packed world cell');
   if(!paks.has(file.file))paks.set(file.file,await readFile(join(base,'files',file.file)));
   const payload=paks.get(file.file).subarray(file.offset,file.offset+file.size);if(payload.length!==stream.bytes)throw Error('World cell size mismatch');cells.push({name:stream.name,payload});
  }
  const world=readNativeWorldMp(db.memory,asset.address,{streamCells:cells});
  console.log(JSON.stringify({map:entry.map,status:world.complete?'native-world-decoded-not-published':'world-incomplete',surfaces:world.surfaces.length,triangles:world.surfaces.reduce((n,s)=>n+s.triangleCount,0),collisionModels:clip.subModels,ms:Date.now()-started}));
 }catch(error){console.log(JSON.stringify({map:candidate.mapId,status:'stopped',error:error.message,missing:runtime?`0x${(runtime._codtendo_get_missing_address()>>>0).toString(16)}`:null,ms:Date.now()-started}));}
 finally{db?.dispose();}
}
