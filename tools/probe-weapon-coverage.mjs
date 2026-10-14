import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { readNativeCharacterModel, flattenCharacterModel } from '../web/runtime/native-xmodel.mjs';
const host=new URL('../.runtime/host/SC7E52/DATA/',import.meta.url);
const [dol,rel,fst]=await Promise.all(['sys/main.dol','files/wii_t5zombie_revf_rel.rel','sys/fst.bin'].map(p=>readFile(new URL(p,host))));
const db=createNativeDatabase(await factory(),dol,rel), strings=new Map();
const view=(a,n)=>{const b=db.memory.view(a,n);return new DataView(b.buffer,b.byteOffset,n);};
try {
  db.installFileTable(fst);
  for(const stem of ['code_post_gfx_zombie','common_zombie','zombie_theater_loose','common_level_temp_zombie','zombie_theater_temp','zombie_theater']) {
    const file=await readFile(new URL('files/'+stem+'.ff',host)),bytes=inflateSync(file.subarray(parseFastfileEnvelope(file).zlibOffset));
    const names=parseT5WiiZone(bytes).scriptStrings,zone=db.loadZone(bytes),pointer=view(zone.assetListAddress+4,4).getUint32(0);
    if(pointer)names.forEach((name,i)=>{if(name)strings.set(view(pointer+i*4,4).getUint32(0),name);});
  }
  for(const id of process.argv.slice(2)) {
    try {
      const weapon=db.describeWeapon(id),m=weapon.viewmodels[0],h=view(m.address,252);
      console.log(id,JSON.stringify({model:m,streamBytes:h.getUint32(212),bones:Array.from({length:h.getUint8(4)},(_,i)=>{const id=view(h.getUint32(8)+i*2,2).getUint16(0);return[id,strings.get(id)];})}));
      const stream=db.resolvePackedFile(m.name+'.xgm');
      if(stream){const pak=await readFile(new URL('files/'+stream.file,host));db.bindModelStream(m.address,pak.subarray(stream.offset,stream.offset+stream.size));}
      const base=h.getUint32(32);
      console.log('surfaces',Array.from({length:h.getUint8(6)},(_,i)=>{const s=view(base+i*84,84),d=view(s.getUint32(64),32);return {i,flags:s.getUint8(0),groups:s.getUint8(1),arrayCount:s.getUint32(56),blendCount:s.getUint32(76),display:[...Array(8)].map((_,j)=>d.getUint32(j*4))};}));
      const model=readNativeCharacterModel(db.memory,m.address,{boneName:id=>strings.get(id)});
      console.log('decoded',flattenCharacterModel(model).surfaces.map(s=>[s.index,s.kind,s.triangles]));
    }catch(error){console.log(id,error.stack);}
  }
}finally{db.dispose();}
