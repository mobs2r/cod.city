import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { mergeArmoryCatalog, weaponActionBindings, validateArmoryMotion, ORIGINAL_ACTION_SLOTS, primaryColorLink } from '../tools/build-unified-armory.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { readInlineWiiModel, findInlineWiiSkeletons } from '../web/runtime/t5-assets.mjs';
import { parseT5WiiZone } from '../tools/analyze-t5-zones.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { decodeCI8PaletteTexture } from '../tools/wii-native-weapon-model.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const folder=new URL('../.runtime/customization/',import.meta.url);
const fileFor=(route,extension)=>new URL(route.slice('/api/customization/files/'.length)+extension,folder);

test('the merged armory preserves preview assets and native M1911 without game-specific partitions',()=>{
  const pistol={id:'m1911_zm',motion:{sha256:'native-motion'},custom:'preserved'},card={id:'original-card',kind:'playercard'};
  const base={schema:1,weapons:[pistol,{id:'old-export',armoryExport:true}],images:[card],players:[],finishes:[{id:'authentic-shared-finish'}],sharedCamos:{identity:'merged'},sources:[{sha256:'source-proof'}],coverage:{waw:'not-extracted'}};
  const expanded=mergeArmoryCatalog(base,[{id:'m1911_zm',armoryExport:true},{id:'ak47_zm',armoryExport:true}],[{id:'missing',reason:'No source geometry.'}],[]);
  assert.strictEqual(expanded.weapons[0],pistol);assert.deepEqual(expanded.weapons.map(w=>w.id),['m1911_zm','ak47_zm']);
  assert.strictEqual(expanded.images,base.images);assert.strictEqual(expanded.coverage,base.coverage);
  for(const key of['finishes','sharedCamos','sources'])assert.strictEqual(expanded[key],base[key]);
  assert.equal(expanded.armory.identity,'one-unified-catalogue');assert.equal(expanded.armory.gameplayReady,false);
  assert.throws(()=>mergeArmoryCatalog({schema:2},[],[],[]));
});

test('CI8 tiles use the original bounded TLUT colors, including alpha, without invented palette entries',()=>{
  const pixels=new Uint8Array(32);pixels[0]=1;pixels[1]=2;
  const palette=new Uint8Array([0,0,0xfc,0,0x3f,0]);
  const rgba=decodeCI8PaletteTexture(pixels,8,4,palette,2);
  assert.deepEqual([...rgba.subarray(0,4)],[255,0,0,255]);
  assert.deepEqual([...rgba.subarray(4,8)],[255,0,0,109]);
  assert.deepEqual([...rgba.subarray(8,12)],[0,0,0,0]);
  assert.equal(rgba.length,128);
  assert.throws(()=>decodeCI8PaletteTexture(new Uint8Array([3,...new Uint8Array(31)]),8,4,palette,2),/index/);
  assert.throws(()=>decodeCI8PaletteTexture(pixels,8,4,palette,3),/TLUT/);
  assert.throws(()=>decodeCI8PaletteTexture(pixels.subarray(0,31),8,4,palette,2),/TLUT/);
  const rgb565=decodeCI8PaletteTexture(new Uint8Array(32),1,1,new Uint8Array([0x07,0xe0]),1);
  assert.deepEqual([...rgb565],[0,255,0,255]);
});

test('action bindings use actual 66-slot variant links, not compact animation-array indices',()=>{
  const links=[{slot:0,name:'not_idle'},{slot:1,name:'authored_idle'},{slot:3,name:'authored_fire'},{slot:9,name:'authored_reload'},{slot:45,name:'authored_dive'}];
  assert.deepEqual(weaponActionBindings(links,[{name:'authored_idle'},{name:'authored_fire'},{name:'authored_dive'}]),{idle:'authored_idle',fire:'authored_fire',dtp_in:'authored_dive'});
  assert.equal(ORIGINAL_ACTION_SLOTS.ads_up,64);assert.equal(ORIGINAL_ACTION_SLOTS.reload,9);
  assert.deepEqual(weaponActionBindings([{slot:58,name:'left_fire'},{slot:60,name:'left_idle'},{slot:63,name:'left_reload'}],[{name:'left_fire'},{name:'left_idle'},{name:'left_reload'}]),{fire:'left_fire',idle:'left_idle',reload:'left_reload'});
});

test('resolved colorMap hash selects the gun atlas without guessing by filename or semantic alone',()=>{
  const color={nameHash:2695565377,semantic:3,imageAddress:100},background={nameHash:3948059469,semantic:3,imageAddress:200};
  assert.strictEqual(primaryColorLink([background,color]),color);
  assert.throws(()=>primaryColorLink([background]),/colorMap/);assert.throws(()=>primaryColorLink([color,{...color,imageAddress:300}]),/colorMap/);
});

test('generic armory motion rejects corrupt ranges, missing action clips and invalid native rotations',()=>{
  const data=new Float32Array([0,0,0,1,0,0,0,2,0,0,0,1,1,0,0,2]);
  const pack={schema:1,weapon:'ak47_zm',model:'t5_weapon_ak47_viewmodel_zm',boneNames:['tag_weapon'],stride:8,floatCount:16,encoding:'float32-le-global-model-space',
    clips:[{name:'original_ak47_idle',frames:1,samples:2,offset:0,framerate:30,duration:1/30,payloadSha256:'a'.repeat(64)}],actions:{idle:'original_ak47_idle'}};
  assert.strictEqual(validateArmoryMotion(pack,data),pack);
  for(const mutate of [p=>p.clips[0].offset=1,p=>p.actions.idle='fake_idle',p=>p.clips.push({...p.clips[0]}),p=>p.model='bad\0name']){
    const copy=structuredClone(pack);mutate(copy);assert.throws(()=>validateArmoryMotion(copy,data));
  }
  const corrupt=data.slice();corrupt.fill(0,0,4);assert.throws(()=>validateArmoryMotion(pack,corrupt),/rotation/);
  const still={...pack,floatCount:8,clips:[{...pack.clips[0],name:'original_static_idle',static:true,frames:0,samples:1,duration:0}],actions:{idle:'original_static_idle'}};
  assert.strictEqual(validateArmoryMotion(still,data.subarray(0,8)),still);
  assert.throws(()=>validateArmoryMotion({...still,clips:[{...still.clips[0],duration:1/30}]},data.subarray(0,8)),/range/);
});

test('local expanded rigs, per-surface texture links and native motion artifacts are hash-verifiable',async t=>{
  let catalog;try{catalog=JSON.parse(await readFile(new URL('catalog.json',folder)));}catch(e){if(e.code==='ENOENT'){t.skip('Build local customization and unified armory assets.');return;}throw e;}
  if(!catalog.armory){t.skip('Build the original unified armory first.');return;}
  const weapons=catalog.weapons.filter(w=>w.armoryExport),checkedMotion=new Set(),checkedTextures=new Set();
  assert.ok(weapons.length>=30);assert.ok(weapons.some(w=>w.id==='ak47_zm'));assert.ok(weapons.some(w=>w.id==='mp5k_zm'));
  assert.equal(new Set(catalog.weapons.map(w=>w.id)).size,catalog.weapons.length);assert.ok(catalog.armory.pending.every(p=>typeof p.reason==='string'&&p.reason.length));
  for(const entry of weapons){
    const bytes=await readFile(fileFor(entry.route,'.json')),bundle=JSON.parse(bytes);assert.equal(hash(bytes),entry.sha256);
    assert.equal(bundle.name,entry.modelName);assert.equal(bundle.bindPose.length,entry.bones);assert.equal(bundle.materials.length,bundle.surfaces.length);
    assert.equal(entry.originalLinks.model,bundle.name);assert.match(entry.originalLinks.fastfile.sha256,/^[a-f0-9]{64}$/);
    assert.equal(entry.binding,'native-name-hash-size-surface-order-and-all-triangle-counts');
    for(const surface of bundle.surfaces){assert.ok(Number.isInteger(surface.textureIndex)&&surface.textureIndex>=0&&surface.textureIndex<entry.textures.length);assert.equal(surface.positions.length,surface.triangleCount*9);}
    for(const texture of entry.textures){assert.equal(texture.semantic,3);if(checkedTextures.has(texture.route))continue;checkedTextures.add(texture.route);assert.equal(hash(await readFile(fileFor(texture.route,'.png'))),texture.sha256);}
    for(const mask of entry.skinBindings){assert.equal(mask.semantic,14);assert.equal(mask.uvSet,0);assert.equal(mask.maskChannel,'r');assert.equal(mask.evidence,'original-XModel-material-Handle-to-semantic14-image');assert.ok(mask.surfaceIndex>=0&&mask.surfaceIndex<bundle.surfaces.length);assert.equal(hash(await readFile(fileFor(mask.maskRoute,'.png'))),mask.maskSha256);}
    if(!entry.motion)continue;
    const motionBytes=await readFile(fileFor(entry.motion.route,'.json')),pack=JSON.parse(motionBytes);assert.equal(hash(motionBytes),entry.motion.sha256);
    assert.equal(pack.weapon,entry.id);assert.equal(pack.model,bundle.name);assert.equal(pack.boneNames.length,entry.bones);assert.equal(pack.gameplayReady,false);
    assert.equal(entry.animationReady,Boolean(pack.actions.idle),'Only genuinely bound idle motion is controller-ready.');
    if(checkedMotion.has(entry.motion.dataRoute))continue;checkedMotion.add(entry.motion.dataRoute);
    const binary=await readFile(fileFor(entry.motion.dataRoute,'.bin'));assert.equal(hash(binary),entry.motion.dataSha256);assert.equal(binary.length,entry.motion.bytes);
    const data=new Float32Array(binary.length/4);for(let i=0;i<data.length;i++)data[i]=binary.readFloatLE(i*4);validateArmoryMotion(pack,data);
  }
});

test('Ray Gun and MP40 exports preserve original multi-rigid grouping and native palette provenance',async t=>{
  let catalog;try{catalog=JSON.parse(await readFile(new URL('catalog.json',folder)));}catch(error){if(error.code==='ENOENT'){t.skip('Build the local original armory.');return;}throw error;}
  for(const[id,triangles,bones]of[['ray_gun_zm',2827,11],['ray_gun_upgraded_zm',2827,11],['mp40_zm',2325,5]]){
    const entry=catalog.weapons.find(w=>w.id===id);assert.ok(entry,'Actual original '+id+' is exported.');
    assert.equal(entry.triangles,triangles);assert.equal(entry.bones,bones);
    const bundle=JSON.parse(await readFile(fileFor(entry.route,'.json')));
    assert.equal(bundle.geometryLayout,'original-multi-rigid-GX-directory-split');
    assert.ok(bundle.surfaces.length>bundle.originalSurfaceCount);
    assert.equal(bundle.surfaces.reduce((n,s)=>n+s.triangleCount,0),triangles);
    assert.ok(bundle.surfaces.every(s=>Number.isInteger(s.boneIndex)&&s.boneIndex>=0&&s.boneIndex<bones));
    assert.equal(entry.visibility.source,'original-WeaponVariantDef-32-hideTags');
    assert.equal(entry.visibility.unresolvedTagIds.length,0);
    if(id.startsWith('ray_gun')){
      const texture=entry.textures.find(t=>t.name==='weapon_red_dot_c');assert.equal(texture.format,9);
      assert.equal(texture.palette.format,2);assert.equal(texture.palette.entries,256);
      assert.match(texture.palette.sha256,/^[a-f0-9]{64}$/);assert.equal(texture.palette.source,'native-GfxImage-GXTLUT-object');
    }
  }
  for(const id of['thundergun_zm','m14_zm','commando_zm']){
    const entry=catalog.weapons.find(w=>w.id===id); assert.ok(entry,'Original weighted gun is exported.');
    const bundle=JSON.parse(await readFile(fileFor(entry.route,'.json')));
    assert.equal(bundle.geometryLayout,'original-native-GX-rigid-and-weighted');
    assert.ok(bundle.surfaces.some(s=>s.skinWeight?.some(w=>w>0&&w<1)),'Flexible surfaces keep their actual multiple bone weights.');
    assert.ok(!catalog.armory.pending.some(p=>p.id===id&&p.scope==='weapon-geometry'));
  }
});

test('an expanded M16 reload frame matches fresh original Wii native hierarchy evaluation',async t=>{
  let entry,pack,binary,compressed,pak,dol,rel,factory;
  const host=new URL('../.runtime/host/SC7E52/DATA/',import.meta.url);
  try{
    const catalog=JSON.parse(await readFile(new URL('catalog.json',folder)));entry=catalog.weapons.find(w=>w.id==='m16_zm');if(!entry?.motion){t.skip('Build unified original armory motion.');return;}
    pack=JSON.parse(await readFile(fileFor(entry.motion.route,'.json')));binary=await readFile(fileFor(entry.motion.dataRoute,'.bin'));
    [compressed,pak,dol,rel]=await Promise.all(['files/'+entry.originalLinks.fastfile.file,'files/highanim.pak','sys/main.dol','files/wii_t5zombie_revf_rel.rel'].map(n=>readFile(new URL(n,host))));
    factory=(await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
  }catch(e){if(e.code==='ENOENT'||e.code==='ERR_MODULE_NOT_FOUND'){t.skip('Original native animation sources unavailable.');return;}throw e;}
  const zone=inflateSync(compressed.subarray(parseFastfileEnvelope(compressed).zlibOffset)),strings=parseT5WiiZone(zone).scriptStrings,model=readInlineWiiModel(zone,entry.modelName);
  const clip=pack.clips.find(c=>c.name===pack.actions.reload);assert.ok(clip,'The original M16 reload is linked and baked.');
  const animation=findInlineWiiAnimations(zone,strings).find(a=>a.name===clip.name);assert.ok(animation);
  const payload=resolveWiiAnimationStream(pak,readWiiPak(pak),animation).payload;assert.equal(hash(payload),clip.payloadSha256);
  const binder=createNativeAnimationBinder(await factory(),dol,rel);
  try{binder.bind(animation,payload);const frame=Math.floor(animation.numFrames*.5),pose=binder.sampleModel(model,zone,model.boneNames.map(i=>strings[i]),frame/animation.numFrames);let offset=clip.offset+frame*model.numBones*8;
    for(const bone of pose)for(const n of [...bone.quaternion,...bone.translation,bone.matrixScale])assert.equal(binary.readFloatLE(offset++*4),Math.fround(n));
  }finally{binder.dispose();}
});

test('MP40 zero-frame idle matches the original static endpoint without inventing a clip duration',async t=>{
  const host=new URL('../.runtime/host/SC7E52/DATA/',import.meta.url);let entry,pack,binary,compressed,pak,dol,rel,factory;
  try{
    const catalog=JSON.parse(await readFile(new URL('catalog.json',folder)));entry=catalog.weapons.find(w=>w.id==='mp40_zm');if(!entry?.motion){t.skip('Build original MP40 assets.');return;}
    pack=JSON.parse(await readFile(fileFor(entry.motion.route,'.json')));binary=await readFile(fileFor(entry.motion.dataRoute,'.bin'));
    [compressed,pak,dol,rel]=await Promise.all(['files/'+entry.originalLinks.fastfile.file,'files/highanim.pak','sys/main.dol','files/wii_t5zombie_revf_rel.rel'].map(n=>readFile(new URL(n,host))));
    factory=(await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
  }catch(error){if(error.code==='ENOENT'||error.code==='ERR_MODULE_NOT_FOUND'){t.skip('Original animation subset sources unavailable.');return;}throw error;}
  const zone=inflateSync(compressed.subarray(parseFastfileEnvelope(compressed).zlibOffset)),strings=parseT5WiiZone(zone).scriptStrings;
  const skeleton=findInlineWiiSkeletons(zone,strings).find(m=>m.name===entry.modelName);assert.ok(skeleton);
  const clip=pack.clips.find(c=>c.name===pack.actions.idle),animation=findInlineWiiAnimations(zone,strings).find(a=>a.name===clip.name);
  assert.ok(animation);assert.equal(animation.numFrames,0);assert.equal(animation.frequency,0);assert.equal(animation.framerate,30);assert.equal(animation.streamBytes,1472);
  assert.equal(clip.static,true);assert.equal(clip.frames,0);assert.equal(clip.samples,1);assert.equal(clip.duration,0);assert.equal(entry.animationReady,true);
  // Snapshot only independently validated serialized skeleton arrays; geometry
  // is irrelevant to the original native pose evaluator.
  const v=new DataView(zone.buffer,zone.byteOffset,zone.length),children=skeleton.numBones-skeleton.numRootBones,boneOffsets={};
  let cursor=skeleton.headerOffset+252+new TextEncoder().encode(skeleton.name).length+1;
  for(const[field,name,length]of[[8,'names',skeleton.numBones*2],[12,'parents',children],[16,'quats',children*8],[20,'translations',children*16],[24,'classification',skeleton.numBones],[28,'baseMat',skeleton.numBones*32]]){
    assert.equal(v.getUint32(skeleton.headerOffset+field),0xffffffff);boneOffsets[name]=cursor;cursor+=length;
  }
  const model={...skeleton,parents:skeleton.parentDistances,boneOffsets},payload=resolveWiiAnimationStream(pak,readWiiPak(pak),animation).payload;
  assert.equal(hash(payload),clip.payloadSha256);const binder=createNativeAnimationBinder(await factory(),dol,rel);
  try{
    binder.bind(animation,payload);const pose=binder.sampleModel(model,zone,skeleton.boneNames,1);let offset=clip.offset;
    for(const bone of pose)for(const n of[...bone.quaternion,...bone.translation,bone.matrixScale])assert.equal(binary.readFloatLE(offset++*4),Math.fround(n));
  }finally{binder.dispose();}
});
