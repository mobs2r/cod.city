import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages, readInlineWiiModel } from '../web/runtime/t5-assets.mjs';
import { findInlineMW3Images } from '../web/runtime/wii-ui-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { decodeWiiStreamModel } from '../web/runtime/wii-stream-model.mjs';
import { encodePNG } from './channel-art.mjs';
import { expandSharedCamos } from './expand-shared-camos.mjs';
import { preserveSharedCosmetics } from './shared-cosmetic-catalog.mjs';
const root = new URL('../', import.meta.url), folder = new URL('../.runtime/customization/', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
await mkdir(folder, {recursive:true});
// Rebuilding cards/finishes must never collapse the shared armory to M1911.
const previous = await readFile(new URL('catalog.json',folder),'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const catalog = {schema:1, delivery:'local-prebuilt-assets-no-disc-mount', weapons:[], players:[], images:[], sources:[], coverage:{cod3:'not-extracted',cod4:'not-extracted',waw:'not-extracted','black-ops':'partial',mw3:'ui-images'}};
for (const [source, stem] of [['SC7E52','common_zombie'],['SC7E52','common_mp'],['SC7E52','zombie_theater'],['SM8E52','ui_mp']]) {
  const original = await readFile(new URL(`.runtime/host/${source}/DATA/files/${stem}.ff`,root));
  const bytes = inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset));
  catalog.sources.push({source,file:stem+'.ff',sha256:hash(original)});
  const images = source === 'SM8E52' ? findInlineMW3Images(bytes) : findInlineWiiImages(bytes);
  for (const image of images) {
    const kind = /cardtitle.*|emblem_bg_wii-rgb/.test(image.name) && image.width > image.height * 2 ? 'playercard' : /^(cardicon_|rank_prestige_)/.test(image.name) ? 'emblem' : /^(camo_|solid_camo_)/.test(image.name) && !/spec|alpha/.test(image.name) ? 'camo' : null;
    if (!kind) continue;
    let id = `${source.toLowerCase()}-${image.name.replace(/[^a-z0-9_-]/gi,'')}`;
    const rgba = decodeGXTexture(bytes.subarray(image.dataOffset,image.dataOffset+image.dataBytes),image.width,image.height,image.format);
    const png = encodePNG(rgba,image.width,image.height);
    const duplicate=catalog.images.find(i=>i.id===id);
    if(duplicate?.sha256===hash(png))continue;
    if(duplicate)id+='-'+hash(png).slice(0,8);
    await writeFile(new URL(id+'.png',folder),png);
    catalog.images.push({id,kind,name:image.name,source,fastfile:stem+'.ff',cosmeticId:kind+'-'+image.name.replace(/[^a-z0-9_-]/gi,''),unlockKind:kind==='playercard'?'calling-card':kind==='emblem'?'emblem':/packapunch/.test(image.name)?'pack-a-punch':/solid_camo|gold/.test(image.name)?'solid':'pattern',width:image.width,height:image.height,route:'/api/customization/files/'+id,rgbaSha256:hash(rgba),sha256:hash(png)});
  }
  if (stem === 'common_zombie') {
    const model = readInlineWiiModel(bytes,'t5_weapon_1911_viewmodel_zm');
    const pak = await readFile(new URL(`.runtime/host/${source}/DATA/files/common_zombie.pak`,root));
    const stream = decodeWiiStreamModel(pak,model), atlas = images.find(i=>i.name==='mtl_t5_weapon_m1911_c');
    if (!atlas) throw Error('Original M1911 atlas missing.');
    const texture = encodePNG(decodeGXTexture(bytes.subarray(atlas.dataOffset,atlas.dataOffset+atlas.dataBytes),atlas.width,atlas.height,atlas.format),atlas.width,atlas.height);
    await writeFile(new URL('m1911-atlas.png',folder),texture);
    const body = JSON.stringify({schema:1,name:model.name,bindPose:model.bindPose,parents:model.parents,numRootBones:model.numRootBones,surfaces:stream.surfaces.map(s=>({boneIndex:s.boneIndex,triangleCount:s.triangleCount,positions:[...s.positions],normals:[...s.normals],uvs:[...s.uvs]}))});
    await writeFile(new URL('m1911.json',folder),body);
    catalog.weapons.push({id:'m1911_zm',name:'M1911',modelName:model.name,source,route:'/api/customization/files/m1911',textureRoute:'/api/customization/files/m1911-atlas',sha256:hash(body),textureSha256:hash(texture),bones:model.numBones,triangles:stream.surfaces.reduce((n,s)=>n+s.triangleCount,0),skin:'standard',pakSha256:hash(pak),binding:stream.binding,pose:'original-rigid-bind-pose',animationReady:false});
  }
}
const camoCounts=new Map();for(const i of catalog.images.filter(i=>i.kind==='camo'))camoCounts.set(i.rgbaSha256,(camoCounts.get(i.rgbaSha256)||0)+1);
for(const i of catalog.images.filter(i=>i.kind==='camo'))i.distinctArtwork=camoCounts.get(i.rgbaSha256)===1;
catalog.finishes=[{id:'standard',name:'Original texture',available:true,scope:'all-weapons',unlockKind:'standard'},...catalog.images.filter(i=>i.kind==='camo'&&i.distinctArtwork).map(i=>({
  id:i.name==='camo_packapunch_c'?'pack-a-punch':i.name.replace(/_c$/,''),name:i.name==='camo_packapunch_c'?'Pack-a-Punch':i.name.replace(/^solid_camo_|^camo_|_c$/g,'').replaceAll('_',' '),
  kind:'camo',available:true,scope:'all-weapons',unlockKind:i.unlockKind,route:i.route,sha256:i.sha256,provenance:{source:i.source,fastfile:i.fastfile,image:i.name},binding:'verified-per-surface-semantic14-mask-required'
})),{id:'waw-pack-a-punch',name:'Legacy Pack-a-Punch · artwork pending',kind:'camo',available:false,scope:'all-weapons',unlockKind:'pack-a-punch',provenance:{source:'waw'},pending:'Original WaW Pack-a-Punch artwork is not verified in the extracted bundle.'}];
catalog.weapons.push(...(previous?.weapons??[]).filter(w=>w.armoryExport));
if(previous?.armory)catalog.armory=previous.armory;
catalog.identity='one-unified-game';
catalog.players=previous?.players??[];
preserveSharedCosmetics(catalog,previous);
await writeFile(new URL('catalog.json',folder),JSON.stringify(catalog,null,2)+'\n');
if (await stat(new URL('.runtime/animation-subset-wasm/animation-subset.wasm',root)).then(i=>i.isFile()).catch(()=>false)) {
  await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['tools/build-m1911-motion.mjs'],{cwd:root,stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Original M1911 motion build failed')));});
}
if((await Promise.all(['.runtime/analysis/RJAE52/DATA/files/english/common_mp.ff','.runtime/analysis/RVYE52/DATA/files/common_mp.ff'].map(path=>stat(new URL(path,root)).then(s=>s.isFile()).catch(e=>{if(e.code==='ENOENT')return false;throw e;})))).every(Boolean))await expandSharedCamos(root);
const built=JSON.parse(await readFile(new URL('catalog.json',folder),'utf8'));
console.log(JSON.stringify({weapons:built.weapons.length,players:built.players.length,images:built.images.length,finishes:built.finishes.filter(f=>f.available).length,kinds:built.images.reduce((o,i)=>(o[i.kind]=(o[i.kind]||0)+1,o),{})}));
