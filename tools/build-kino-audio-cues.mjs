// Generate code-owned, hash-locked ranges for additional original game cues.
// No audio bytes or private credentials enter the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readSoundBanks, decodeSoundEntry, decodeLoadedSound, SOUND_BANK_TYPE } from '../web/runtime/native-sound-banks.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { wiiPakNameHash } from '../web/runtime/wii-animation.mjs';
import { kinoSoundAliases } from '../web/game/kino-sound-events.mjs';
const base=process.env.CODCITY_TEST_ASSETS;
if(!base)throw Error('Set CODCITY_TEST_ASSETS to the existing prepared runtime.');
const pack=JSON.parse(await readFile(`${base}/playable-pack/cod-city-pack.json`)),routes=new Map(pack.files.map(f=>[f.route,f]));
const read=async r=>readFile(`${base}/playable-pack/${routes.get(r).path}`),manifest=JSON.parse(await read('/api/native-kino'));
const weapons=JSON.parse(await read('/build/kino-weapons.json')).weapons;
const factory=(await import(pathToFileURL(`${base}/database-subset-wasm/database-subset.mjs`))).default;
const db=createNativeDatabase(await factory(),await read(manifest.executable.dol.route),await read(manifest.executable.rel.route),{zoneLifecycle:true});
const aliases={},missing=[],banks=[];
try{
  db.installFileTable(await read(manifest.executable.fst.route));
  for(const z of manifest.zones){const l=db.loadOriginalZone(z.file.replace(/\.ff$/,''),await read(z.route));banks.push(...db.zoneAssets(l,SOUND_BANK_TYPE).map(a=>a.name));}
  const all=readSoundBanks(db.memory,[...new Set(banks)].map(name=>({name,address:db.findAsset(SOUND_BANK_TYPE,name).address}))),paks=[];
  for(const route of ['/api/slice/files/sound-pak','/api/slice/files/voice-pak']){const bytes=await read(route);paks.push({route,bytes,entries:new Map(readWiiPak(bytes).map(e=>[e.key,e]))});}
  for(const alias of kinoSoundAliases(weapons)){
    const a=all.get(alias),variants=[];
    for(const v of a?.variants??[]){
      if(v.type==='loaded'){const d=decodeLoadedSound(db.memory,v);variants.push({type:'loaded',path:v.path,samples:d.pcm.length,rate:d.rate});continue;}
      for(const pak of paks){const e=pak.entries.get(wiiPakNameHash(v.pakName));if(!e)continue;const bytes=pak.bytes.subarray(e.offset,e.offset+e.size);try{const d=decodeSoundEntry(bytes);variants.push({type:'streamed',path:v.path,route:pak.route,offset:e.offset,size:e.size,sha256:createHash('sha256').update(bytes).digest('hex'),samples:d.pcm.length,rate:d.rate});}catch(error){console.warn(alias,error.message);}break;}
    }
    if(variants.length)aliases[alias]={bank:a.bank,variants};else missing.push(alias);
  }
}finally{db.dispose();}
await writeFile(new URL('../build/kino-audio-cues.json',import.meta.url),JSON.stringify({schema:1,banks:[...new Set(banks)],aliases,missing},null,2)+'\n');
console.log(`${Object.keys(aliases).length} verified original cues; missing: ${missing.join(', ')}`);
