import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findT5WeaponVariantDefs } from './analyze-host-weapon-structs.mjs';
import { findInlineWiiSkeletons } from '../web/runtime/t5-assets.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { decodeGXTexture, gxLevelBytes } from '../web/runtime/gx-texture.mjs';
import { encodePNG } from './channel-art.mjs';
import { packInlineAnimation } from './pack-inline-animation.mjs';
import { readRegisteredWeaponSkeleton, readRegisteredWeaponAnimation, decodeRegisteredRigidWeaponStream, decodeRegisteredSkinnedWeapon, decodeCI8PaletteTexture } from './wii-native-weapon-model.mjs';

const root = new URL('../', import.meta.url), folder = new URL('.runtime/customization/', root);
const host = new URL('.runtime/host/SC7E52/DATA/', root), hash = b => createHash('sha256').update(b).digest('hex');
const route = id => '/api/customization/files/' + id;
// Actual 66-slot WeaponVariantDef links, corroborated by the M1911 registry.
// These are NOT the indices of the compact exported clips array.
export const ORIGINAL_ACTION_SLOTS = Object.freeze({ idle:1, empty_idle:2, fire:3, lastshot:5, reload:9, reload_empty:11,
  pullout:16, first_raise:17, putaway:18, sprint:26, empty_sprint:29, ads_fire:42,
  dtp_in:45, dtp_loop:46, dtp_out:47, empty_dtp_in:48, empty_dtp_loop:49, empty_dtp_out:50, ads_up:64, ads_down:65 });
export const ORIGINAL_LEFT_ACTION_SLOTS = Object.freeze({fire:58,lastshot:59,idle:60,reload_empty:62,reload:63});
export function weaponActionBindings(links, clips) {
  const names = new Set(clips.map(c => c.name)), slots = new Map(links.map(a => [a.slot, a.name]));
  const actions=Object.fromEntries(Object.entries(ORIGINAL_ACTION_SLOTS).filter(([,slot]) => names.has(slots.get(slot))).map(([action,slot]) => [action,slots.get(slot)]));
  // Left-hand variants link their actual idle/fire/reload in slots58–63.
  // Never substitute this route for a right-hand variant that has native idle.
  if(!actions.idle&&names.has(slots.get(60)))for(const[action,slot]of Object.entries(ORIGINAL_LEFT_ACTION_SLOTS))if(!actions[action]&&names.has(slots.get(slot)))actions[action]=slots.get(slot);
  return actions;
}
export function primaryColorLink(links) {
  // Native name hash identifies colorMap; semantic3 alone also includes the
  // separate reflex-crosshair background, which must not become the gun atlas.
  const colors=links.filter(t=>t.semantic===3&&t.nameHash===2695565377);
  if(colors.length!==1)throw Error('Original material needs exactly one resolved colorMap binding; found '+colors.length+'.');
  return colors[0];
}
export function validateArmoryMotion(pack, data) {
  const bones = pack?.boneNames?.length;
  if (pack?.schema !== 1 || !/^[a-z0-9_-]+$/i.test(pack.weapon) || !/^[a-z0-9_./-]+$/i.test(pack.model) || pack.stride !== 8 || pack.encoding !== 'float32-le-global-model-space' || !Number.isInteger(bones) || bones < 1 || bones > 160 || new Set(pack.boneNames).size !== bones || pack.boneNames.some(n => !/^[a-z0-9_]+$/i.test(n)) || !(data instanceof Float32Array) || data.length !== pack.floatCount || data.length > 1000000 || !data.length || data.some(n => !Number.isFinite(n) || Math.abs(n) > 1e8)) throw Error('Invalid original armory motion data.');
  let offset = 0; const names = new Set();
  if (!Array.isArray(pack.clips) || !pack.clips.length || pack.clips.length > 66) throw Error('Invalid original armory clips.');
  for (const c of pack.clips) {
    const timingValid=c.static===true?c.frames===0&&c.samples===1&&c.duration===0:Number.isInteger(c.frames)&&c.frames>=1&&c.samples===c.frames+1&&Number.isFinite(c.duration)&&c.duration>0&&c.duration<=60&&Math.abs(c.duration*c.framerate-c.frames)<.01;
    if (!/^[a-z0-9_./-]+$/i.test(c.name) || names.has(c.name) || !timingValid || c.offset !== offset || !Number.isFinite(c.framerate) || c.framerate <= 0 || !/^[a-f0-9]{64}$/.test(c.payloadSha256)) throw Error('Invalid original armory clip range.');
    names.add(c.name); offset += c.samples*bones*8;
  }
  if (offset !== data.length || Object.values(pack.actions ?? {}).some(name => !names.has(name))) throw Error('Unbound original armory action.');
  for (let o=0;o<data.length;o+=8) if (Math.hypot(...data.subarray(o,o+4)) < .00001 || data[o+7] <= 0) throw Error('Invalid original armory rotation.');
  return pack;
}
export function mergeArmoryCatalog(catalog, weapons, pending, sources) {
  if (catalog?.schema !== 1 || !Array.isArray(catalog.weapons) || !Array.isArray(catalog.images)) throw Error('Build the original customization catalogue first.');
  const preserved = catalog.weapons.filter(w => !w.armoryExport), ids = new Set(preserved.map(w=>w.id));
  for (let w of weapons) {
    if (ids.has(w.id)) continue;
    const previous = catalog.weapons.find(p => p.id === w.id);
    if (previous?.handMotion && previous.motion?.sha256 === w.motion?.sha256) w = { ...w, handMotion: previous.handMotion };
    ids.add(w.id); preserved.push(w);
  }
  return { ...catalog, weapons:preserved, armory:{ schema:1, identity:'one-unified-catalogue', scope:'existing-Black-Ops-Wii-Kino-dependencies',
    exported:weapons.length, pending, sources, gameplayReady:false,
    limitations:['Hand motion is exported separately and requires the selected player glove mesh.', 'Universal camo projection is a browser preview bridge; authentic source artwork does not establish native cross-game material/shader parity.', 'Other game weapon formats and campaign-only assets are not exported by this builder.'] } };
}

function memoryReader(memory) {
  const view=(a,n)=>{const b=memory.view(a,n);return new DataView(b.buffer,b.byteOffset,n);};
  const word=a=>view(a,4).getUint32(0), string=a=>{const b=memory.view(a,256),end=b.indexOf(0);if(end<0)throw Error('Unterminated original asset name.');return new TextDecoder().decode(b.subarray(0,end));};
  return { view,word,string };
}
// The native material resolves aliases. Semantic 3 is the original color map;
// invalid tiny specular placeholders must not block its valid diffuse image.
async function materialBindings(db, model, texturesByName) {
  const {view,word,string}=memoryReader(db.memory), handles=word(model.address+36), textures=[], materials=[], skinBindings=[], skinPending=[], textureIndices=new Map();
  const exportImage=async(address,prefix)=>{
    const image=view(address,84),name=string(image.getUint32(80)),width=image.getUint16(60),height=image.getUint16(62),format=image.getUint8(8),bytes=image.getUint32(56);
    const needed=format===9?Math.ceil(width/8)*Math.ceil(height/4)*32:gxLevelBytes(width,height,format);
    if(image.getUint32(0)!==3||!width||!height||width>2048||height>2048||bytes<needed)throw Error('Unsupported original '+prefix+' texture allocation: '+name+'.');
    let texture=texturesByName.get(name);
    if(!texture){let rgba,paletteInfo;
      if(format===9){const tlut=view(image.getUint32(16),28),paletteFormat=tlut.getUint32(12),paletteBytes=tlut.getUint32(16);
        if(paletteBytes<2||paletteBytes>512||paletteBytes%2)throw Error('Invalid original CI8 palette allocation.');const palette=db.memory.view(tlut.getUint32(20),paletteBytes);
        rgba=decodeCI8PaletteTexture(db.memory.view(image.getUint32(68),needed),width,height,palette,paletteFormat);paletteInfo={format:paletteFormat,entries:paletteBytes/2,sha256:hash(palette),source:'native-GfxImage-GXTLUT-object'};
      }else rgba=decodeGXTexture(db.memory.view(image.getUint32(68),needed),width,height,format);
      const png=encodePNG(rgba,width,height);
      const id='armory-'+prefix+'-'+hash(png).slice(0,24);await writeFile(new URL(id+'.png',folder),png);
      texture={id,name,route:route(id),sha256:hash(png),rgbaSha256:hash(rgba),width,height,format,...(paletteInfo?{palette:paletteInfo}:{}),source:'SC7E52'};texturesByName.set(name,texture);}
    return texture;
  };
  if (!handles) throw Error('Original model material handles missing.');
  for(let surface=0;surface<model.surfaces;surface++) {
    const address=word(handles+surface*4), mat=view(address,120), count=mat.getUint8(98);
    if(count<1||count>16)throw Error('Original material has unsupported texture count.');
    const table=view(mat.getUint32(108),count*16), links=[];
    for(let i=0;i<count;i++)links.push({nameHash:table.getUint32(i*16),semantic:table.getUint8(i*16+7),imageAddress:table.getUint32(i*16+12),samplerState:table.getUint8(i*16+6)});
    const color=primaryColorLink(links);
    const texture={...await exportImage(color.imageAddress,'atlas'),semantic:3,nameHash:color.nameHash},name=texture.name;
    if(!textureIndices.has(name)){textureIndices.set(name,textures.length);textures.push(texture);}
    const masks=links.filter(t=>t.semantic===14);
    if(masks.length===1){try{const mask=await exportImage(masks[0].imageAddress,'mask');skinBindings.push({surfaceIndex:surface,textureIndex:textureIndices.get(name),maskRoute:mask.route,maskSha256:mask.sha256,
      maskName:mask.name,width:mask.width,height:mask.height,rgbaSha256:mask.rgbaSha256,uvSet:0,maskChannel:'r',semantic:14,nameHash:masks[0].nameHash,source:'SC7E52',evidence:'original-XModel-material-Handle-to-semantic14-image'});}catch(error){skinPending.push({surfaceIndex:surface,material:string(mat.getUint32(0)),reason:error.message});}}
    materials.push({name:string(mat.getUint32(0)),textureIndex:textureIndices.get(name),shaderTranslated:false,
      links:links.map(t=>({nameHash:t.nameHash,semantic:t.semantic,samplerState:t.samplerState,name:string(view(t.imageAddress,84).getUint32(80))}))});
  }
  return {textures,materials,skinBindings,skinPending};
}

export async function buildUnifiedArmory({ motion=true }={}) {
  const catalog=JSON.parse(await readFile(new URL('catalog.json',folder),'utf8'));
  const [dol,rel,fst] = await Promise.all(['sys/main.dol','files/wii_t5zombie_revf_rel.rel','sys/fst.bin'].map(n=>readFile(new URL(n,host))));
  const dbFactory=(await import('../.runtime/database-subset-wasm/database-subset.mjs')).default;
  const db=createNativeDatabase(await dbFactory(),dol,rel), models=new Map(), animationHeaders=new Map(), scriptStringNames=new Map(),variants=new Map(), zones=[], paks=new Map(), pending=[], entries=[], sources=[];
  let binder=null, animationPak=null, animationEntries=null, nativeModule=null,nativeWasm=null;
  await mkdir(folder,{recursive:true});
  try {
    db.installFileTable(fst);
    for(const stem of ['code_post_gfx_zombie','common_zombie','zombie_theater_loose','common_level_temp_zombie','zombie_theater_temp','zombie_theater']) {
      const compressed=await readFile(new URL('files/'+stem+'.ff',host)),bytes=inflateSync(compressed.subarray(parseFastfileEnvelope(compressed).zlibOffset)),directory=parseT5WiiZone(bytes);
      const registered=db.loadZone(bytes), source={file:stem+'.ff',sha256:hash(compressed),assets:registered.assets};
      const registeredMemory=memoryReader(db.memory),stringTable=registeredMemory.word(registered.assetListAddress+4);
      if(directory.scriptStrings.length&&stringTable){const ids=registeredMemory.view(stringTable,directory.scriptStrings.length*4);directory.scriptStrings.forEach((name,i)=>{const id=ids.getUint32(i*4);if(id&&name){if(scriptStringNames.has(id)&&scriptStringNames.get(id)!==name)throw Error('Original zone string remap mismatch.');scriptStringNames.set(id,name);}});}
      const zone={bytes,strings:directory.scriptStrings,source,registered}; zones.push(zone);sources.push(source);
      for(const skeleton of findInlineWiiSkeletons(bytes,directory.scriptStrings))models.set(skeleton.name,{skeleton,zone});
      for(const animation of findInlineWiiAnimations(bytes,directory.scriptStrings))animationHeaders.set(animation.name,{animation,zone});
      for(const variant of findT5WeaponVariantDefs(bytes))variants.set(variant.internalName,variant);
    }
    const weapons=zones.flatMap(z=>db.zoneAssets(z.registered,24)), existing=new Set(catalog.weapons.filter(w=>!w.armoryExport).map(w=>w.id));
    if(motion) {
      try {
        const animationFactory=(await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
        [animationPak,nativeModule,nativeWasm]=await Promise.all(['files/highanim.pak','.runtime/animation-subset-wasm/animation-subset.mjs','.runtime/animation-subset-wasm/animation-subset.wasm'].map(n=>readFile(n.startsWith('files/')?new URL(n,host):new URL(n,root))));
        animationEntries=readWiiPak(animationPak);binder=createNativeAnimationBinder(await animationFactory(),dol,rel);
      } catch(error) {pending.push({scope:'animations',reason:error.message});}
    }
    const nativeReader=memoryReader(db.memory),boneNameLookup=new Map(scriptStringNames),modelSource=new Map();
    for(const zone of zones)for(const asset of db.zoneAssets(zone.registered,5))modelSource.set(asset.name,zone.source);
    for(const[name,local]of models){const asset=db.findAsset(5,name);if(!asset)continue;const header=nativeReader.view(asset.address,252);
      if(header.getUint8(4)!==local.skeleton.boneNames.length)continue;const ids=nativeReader.view(header.getUint32(8),local.skeleton.boneNames.length*2);
      local.skeleton.boneNames.forEach((name,i)=>{const id=ids.getUint16(i*2);if(boneNameLookup.has(id)&&boneNameLookup.get(id)!==name)throw Error('Original global bone string ID disagrees across models.');boneNameLookup.set(id,name);});}
    for (const [name, { animation }] of animationHeaders) {
      const asset = db.findAsset(4, name); if (!asset) continue;
      const header = nativeReader.view(asset.address, 108), pointer = header.getUint32(68);
      if (!pointer) continue;
      animation.boneNames.forEach((name, i) => {
        const id = nativeReader.view(pointer + i * 2, 2).getUint16(0);
        if (boneNameLookup.has(id) && boneNameLookup.get(id) !== name) throw Error('Original animation bone alias mismatch.');
        boneNameLookup.set(id, name); scriptStringNames.set(id, name);
      });
    }
    const texturesByName=new Map(), geometryCache=new Map(), motionCache=new Map(), seen=new Set();
    for(const weapon of weapons) {
      if(seen.has(weapon.name)||existing.has(weapon.name))continue;seen.add(weapon.name);
      const record={id:weapon.name,source:'SC7E52',reason:null};
      try {
        const native=db.describeWeapon(weapon.name), descriptor=native?.viewmodels[0];
        if(!descriptor)throw Error('Original variant has no first-person weapon model.');
        const local=models.get(descriptor.name),source=modelSource.get(descriptor.name)??local?.zone.source;
        if(!source)throw Error('Original registered model source zone is unresolved.');
        const model=readRegisteredWeaponSkeleton(db,descriptor,boneNameLookup);
        if(model.numBones!==descriptor.bones||model.numSurfs!==descriptor.surfaces||model.numRootBones!==descriptor.roots)throw Error('Serialized skeleton differs from registered original model.');
        let exported=geometryCache.get(model.name);
        if(!exported) {
          const streamInfo=model.streamBytes ? db.resolvePackedFile(model.name+'.xgm') : null;
          if(model.streamBytes&&!streamInfo)throw Error('Original streamed model PAK entry is absent.');
          if(streamInfo&&!paks.has(streamInfo.file))paks.set(streamInfo.file,await readFile(new URL('files/'+streamInfo.file,host)));
          const pak=streamInfo?paks.get(streamInfo.file):null,payload=streamInfo?pak.subarray(streamInfo.offset,streamInfo.offset+streamInfo.size):null;
          let decoded;
          if (!payload || model.surfaces.some(s => s.weighted)) {
            if (payload) db.bindModelStream(descriptor.address, payload);
            decoded = decodeRegisteredSkinnedWeapon(db, descriptor, boneNameLookup);
          } else decoded=decodeRegisteredRigidWeaponStream(payload,model);
          const bindings=await materialBindings(db,descriptor,texturesByName);
          const splitMaterials=decoded.surfaces.map(s=>bindings.materials[s.sourceSurfaceIndex]),splitSkinBindings=decoded.surfaces.flatMap((s,surfaceIndex)=>bindings.skinBindings.filter(b=>b.surfaceIndex===s.sourceSurfaceIndex).map(b=>({...b,surfaceIndex,sourceSurfaceIndex:s.sourceSurfaceIndex})));
          const id='armory-model-'+hash(model.name).slice(0,24),bundle={schema:1,name:model.name,bindPose:model.bindPose,parents:model.parents,numRootBones:model.numRootBones,boneNames:model.resolvedBoneNames,geometryLayout:decoded.layout,originalSurfaceCount:decoded.originalSurfaceCount,materials:splitMaterials,
            surfaces:decoded.surfaces.map((s,i)=>({boneIndex:s.boneIndex,...(s.skinIndex?{skinIndex:s.skinIndex,skinWeight:s.skinWeight,partBones:s.partBones}:{}),triangleCount:s.triangleCount,sourceSurfaceIndex:s.sourceSurfaceIndex,normalsSource:s.normalsSource,textureIndex:splitMaterials[i].textureIndex,positions:[...s.positions],normals:[...s.normals],uvs:[...s.uvs]}))};
          const json=JSON.stringify(bundle);await writeFile(new URL(id+'.json',folder),json);
          exported={route:route(id),sha256:hash(json),textures:bindings.textures,skinBindings:splitSkinBindings,skinPending:bindings.skinPending,bones:model.numBones,triangles:decoded.surfaces.reduce((n,s)=>n+s.triangleCount,0),pakSha256:pak?hash(pak):null,binding:decoded.binding,
            originalLinks:{model:model.name,fastfile:source,pak:streamInfo?{file:streamInfo.file,bytes:streamInfo.size,payloadSha256:hash(payload)}:null,materials:bindings.materials.map(m=>m.name)}};
          geometryCache.set(model.name,exported);
        }
        const entry={id:weapon.name,name:weapon.name,modelName:model.name,source:'SC7E52',...exported,textureRoute:exported.textures[0].route,textureSha256:exported.textures[0].sha256,
          skin:'standard',pose:'original-rigid-bind-pose',animationReady:false,armoryExport:true,variant:variants.get(weapon.name)??null,
          hands:{name:native.hands?.name??null,geometryReady:false},alternateViewmodels:native.viewmodels.map((m,slot)=>m&&({slot,name:m.name})).filter(Boolean)};
        const hidePointer=nativeReader.word(native.address+24),hideIds=hidePointer?Array.from({length:32},(_,i)=>nativeReader.view(hidePointer+i*2,2).getUint16(0)).filter(Boolean):[];
        entry.visibility={source:'original-WeaponVariantDef-32-hideTags',hideTagIds:hideIds,hideTags:hideIds.map(id=>boneNameLookup.get(id)??null),hiddenBoneIndices:hideIds.map(id=>model.boneNames.indexOf(id)).filter(i=>i>=0),unresolvedTagIds:hideIds.filter(id=>!boneNameLookup.has(id))};
        if(binder) {
          try {
            const links=native.animations.filter(a=>a.name), key=hash(JSON.stringify([model.name,links.map(a=>[a.slot,a.name])]));
            let cached=motionCache.get(key);
            if(!cached) {
              const floats=[],clips=[],omitted=[];
              for(const name of new Set(links.map(a=>a.name))) {
                let header=animationHeaders.get(name);if(!header){try{header={animation:readRegisteredWeaponAnimation(db,name,scriptStringNames)};}catch(error){omitted.push({name,reason:error.message});continue;}}
                try {
                  let payload;
                  if (header.animation.streamBytes) ({ payload } = resolveWiiAnimationStream(animationPak,animationEntries,header.animation));
                  else {
                    const asset = db.findAsset(4, name);
                    if (!asset) throw Error('Original inline animation is unregistered.');
                    let h = Uint8Array.from(db.memory.view(asset.address, 108)), a = header.animation;
                    const delta = nativeReader.word(asset.address + 104);
                    if ((a.flagsWord & 4) && delta && !nativeReader.word(delta) && !nativeReader.word(delta + 4)) {
                      new DataView(h.buffer).setUint32(20, a.flagsWord & ~4); a = { ...a, flagsWord: a.flagsWord & ~4 };
                    }
                    ({ payload } = packInlineAnimation(db.memory, asset.address, h, a));
                  }
                  const offset=floats.length;
                  binder.bind(header.animation,payload);
                  const clipFloats=[];
                  for(let frame=0;frame<=header.animation.numFrames;frame++) {
                    const pose=binder.sampleModel(model,model.zoneBytes,model.resolvedBoneNames,header.animation.numFrames===0?1:frame/header.animation.numFrames);
                    for(const bone of pose)clipFloats.push(...bone.quaternion,...bone.translation,bone.matrixScale);
                  }
                  if(floats.length+clipFloats.length>1000000)throw Error('Motion bundle exceeds bounded browser resource limit.');
                  floats.push(...clipFloats);
                  clips.push({name,...(header.animation.numFrames===0?{static:true}:{}),frames:header.animation.numFrames,samples:header.animation.numFrames+1,framerate:header.animation.framerate,duration:header.animation.numFrames===0?0:1/header.animation.frequency,offset,
                    slots:links.filter(a=>a.name===name).map(a=>a.slot),notifies:header.animation.notifies.map(({name,time})=>({name,time})),payloadSha256:hash(payload)});
                } catch(error) {omitted.push({name,reason:error.message});}
              }
              if(!clips.length)throw Error('No original motion clips could be sampled.');
              const binary=Buffer.alloc(floats.length*4);for(let i=0;i<floats.length;i++)binary.writeFloatLE(floats[i],i*4);
              const id='armory-motion-data-'+key.slice(0,24);await writeFile(new URL(id+'.bin',folder),binary);
              cached={clips,omitted,data:{route:route(id),bytes:binary.length,sha256:hash(binary)},floats:new Float32Array(floats)};motionCache.set(key,cached);
            }
            const motionId='armory-motion-'+weapon.name, pack={schema:1,weapon:weapon.name,model:model.name,boneNames:model.resolvedBoneNames,stride:8,floatCount:cached.floats.length,
              encoding:'float32-le-global-model-space',sampling:'retail-Wii-pose-evaluator-at-authored-frame-boundaries',browserInterpolation:'quaternion-slerp-and-linear-translation',
              clips:cached.clips,actions:weaponActionBindings(native.animations,cached.clips),omitted:cached.omitted,variant:entry.variant,
              sources:{fastfile:source.sha256,animationPak:hash(animationPak),dol:hash(dol),rel:hash(rel),nativeModule:hash(nativeModule),nativeWasm:hash(nativeWasm)},data:cached.data,
              gameplayReady:false,pending:['Original hands attachment','Authoritative weapon state/combat','Map/player/Zombies integration']};
            validateArmoryMotion(pack,cached.floats);
            const json=JSON.stringify(pack);await writeFile(new URL(motionId+'.json',folder),json);
            entry.motion={route:route(motionId),sha256:hash(json),dataRoute:cached.data.route,dataSha256:cached.data.sha256,bytes:cached.data.bytes};
            entry.animationReady=Boolean(pack.actions.idle);entry.animationScope=entry.animationReady?'original-rigid-weapon-only-no-hands-or-combat':'partial-original-rigid-clips-authored-idle-not-exported';entry.animationClips=cached.clips.length;
            if(!entry.animationReady)pending.push({id:weapon.name,scope:'animation-controller',reason:'Authored idle is not exported; valid original clips are retained without claiming a usable weapon controller.'});
            if(cached.omitted.length)pending.push({id:weapon.name,scope:'partial-animation',reason:'Some original linked clips remain unsupported.',clips:cached.omitted});
          } catch(error) {pending.push({id:weapon.name,scope:'animation',reason:error.message});}
        }
        entries.push(entry);
      } catch(error) {pending.push({...record,reason:error.message,scope:'weapon-geometry'});}
    }
    const output=mergeArmoryCatalog(catalog,entries,pending,sources);
    await writeFile(new URL('catalog.json',folder),JSON.stringify(output,null,2)+'\n');
    console.log(JSON.stringify({weapons:output.weapons.length,newVariants:entries.length,uniqueModels:geometryCache.size,animated:entries.filter(w=>w.animationReady).length,uniqueMotionPacks:motionCache.size,pending:pending.length,gameplayReady:false}));
    return output;
  } finally {binder?.dispose();db.dispose();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await buildUnifiedArmory({motion:!process.argv.includes('--no-motion')});
