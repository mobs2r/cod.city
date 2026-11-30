import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { createMotionSampler, validateMotionPack, loadViewmodelMotion, M1911Viewmodel, WeaponViewmodel } from '../web/game/viewmodel-motion.mjs';
import { createWeaponRig } from '../web/game/weapon-rig.mjs';
import * as THREE from '../web/vendor/three/three.module.js';
import { parseT5WiiZone } from '../tools/analyze-t5-zones.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { readInlineWiiModel } from '../web/runtime/t5-assets.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { validateWeaponBundle } from '../web/customization-preview.mjs';
const hash = b => createHash('sha256').update(b).digest('hex');
const prefix = 'viewmodel_colt1911_sw_';
test('ADS retains the original aimed endpoint, firing returns to aim, and speed-cola reload uses inventory timing', async t => {
  const f = await local(t); if (!f) return;
  const vm = new M1911Viewmodel(f.pack, f.data); vm.play('idle', { loop: true }); vm.command({ ads: true }); vm.update(.1);
  const held = vm.update(.25); assert.equal(held.ads, true); assert.equal(held.action, 'ads_up'); assert.equal(held.events.length, 0);
  const endpoint = createMotionSampler(f.pack, f.data).sample(prefix + 'ads_up_zm', .1); assert.deepEqual(held.pose, endpoint);
  vm.command({ ads: true }, { fireAccepted: true }); assert.equal(vm.clip.name, prefix + 'ads_fire_zm'); for (let i = 0; i < 10; i++) vm.update(.1);
  assert.equal(vm.update(.1).action, 'ads_up');
  vm.command({}, { reloadAccepted: true, reloadDuration: .815 }); assert.equal(vm.duration, .815);
  for (let i = 0; i < 4; i++) vm.update(.2); assert.equal(vm.action, 'reload'); vm.update(.015); assert.equal(vm.action, 'idle');
});
test('offhand pin and knife strikes play authored first-person clips', async t => {
  let catalog;
  try { catalog = JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json', import.meta.url))); }
  catch (error) { if (error.code === 'ENOENT') { t.skip('Build local offhand motion first.'); return; } throw error; }
  for (const [id, name] of [['frag_grenade_zm', 'viewmodel_m67_pullpin'], ['knife_zm', 'viewmodel_M4m203_knife_melee_1']]) {
    let json, bytes;
    const entry = catalog.weapons.find(w => w.id === id)?.motion;
    try { [json, bytes] = await Promise.all([[entry.route, '.json'], [entry.dataRoute, '.bin']].map(([route, extension]) => readFile(new URL('../.runtime/customization/' + route.split('/').pop() + extension, import.meta.url)))); }
    catch (error) { if (error.code === 'ENOENT') { t.skip('Build local offhand motion first.'); return; } throw error; }
    const pack = JSON.parse(json), data = new Float32Array(bytes.length / 4);
    for (let i = 0; i < data.length; i++) data[i] = bytes.readFloatLE(i * 4);
    const vm = new WeaponViewmodel(pack, data); vm.playClip(name);
    assert.equal(vm.update(.05).clip, name);
    assert.throws(() => vm.playClip('missing_clip'), /missing/);
  }
});
test('releasing ADS halfway reverses from the matching native transition fraction rather than restarting at full aim', async t => {
  const f = await local(t); if (!f) return; const vm = new M1911Viewmodel(f.pack, f.data);
  vm.play('idle', { loop: true }); vm.command({ ads: true }); vm.update(.04); vm.command({ ads: false });
  assert.equal(vm.action, 'ads_down'); assert.ok(Math.abs(vm.time - .06) < 1e-8); vm.update(.04); assert.equal(vm.action, 'idle');
});
async function local(t) {
  try { const [json, bytes] = await Promise.all(['m1911-motion.json','m1911-motion-data.bin'].map(n => readFile(new URL('../.runtime/customization/'+n, import.meta.url)))); const pack = JSON.parse(json), data = new Float32Array(bytes.length / 4); for(let i=0;i<data.length;i++)data[i]=bytes.readFloatLE(i*4); return { pack, data, json, bytes }; }
  catch(e) { if(e.code==='ENOENT'){t.skip('Build local original M1911 motion first.');return null;} throw e; }
}
test('22 single-wield clips are prebuilt from original native poses and retail variant timings',async t=>{
  const f=await local(t);if(!f)return;validateMotionPack(f.pack,f.data);
  assert.equal(f.pack.clips.length,22);assert.equal(f.pack.boneNames.length,10);assert.equal(hash(f.bytes),f.pack.data.sha256);
  assert.equal(f.pack.variant.clipSize,8);assert.equal(f.pack.variant.timingMs.reload,1630);assert.equal(f.pack.variant.timingMs.reloadEmpty,1800);assert.equal(f.pack.variant.timingMs.adsIn,100);assert.equal(f.pack.gameplayReady,false);
  assert.ok(f.pack.clips.some(c=>c.name===prefix+'dtp_in_zm'));assert.ok(f.pack.clips.find(c=>c.name===prefix+'reload_zm').notifies.some(n=>n.name==='rmbnt#reload_clipin'));
  const catalog=JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json',import.meta.url)));assert.equal(catalog.weapons[0].motion.sha256,hash(f.json));assert.equal(catalog.weapons[0].motion.dataSha256,hash(f.bytes));
});
test('corrupt ranges, duplicate clips, missing timings and invalid quaternions fail closed',async t=>{
  const f=await local(t);if(!f)return;
  for(const mutate of [p=>p.clips[1].offset++,p=>p.clips[1].name=p.clips[0].name,p=>p.boneNames[1]=p.boneNames[0],p=>p.variant.timingMs.adsIn=-1,p=>p.data.route='https://bad',p=>p.clips[0].duration=99]){const p=structuredClone(f.pack);mutate(p);assert.throws(()=>validateMotionPack(p,f.data));}
  const d=f.data.slice();d.fill(0,0,4);assert.throws(()=>validateMotionPack(f.pack,d),/rotation/);d[0]=NaN;assert.throws(()=>validateMotionPack(f.pack,d),/data/);
});
test('hash-verified browser loading rejects changed payloads and external routes',async t=>{
  const f=await local(t);if(!f)return;const entry={route:'/api/customization/files/m1911-motion',sha256:hash(f.json),dataRoute:f.pack.data.route,dataSha256:hash(f.bytes),bytes:f.bytes.length};
  const fetcher=async url=>({ok:true,arrayBuffer:async()=>Uint8Array.from(url===entry.route?f.json:f.bytes).buffer});
  const loaded=await loadViewmodelMotion(entry,fetcher);assert.deepEqual(loaded.data,f.data);
  await assert.rejects(loadViewmodelMotion({...entry,dataRoute:'https://bad'},fetcher),/routes/);
  await assert.rejects(loadViewmodelMotion({...entry,dataSha256:'0'.repeat(64)},fetcher),/hash/);
  await assert.rejects(loadViewmodelMotion(entry,async()=>({ok:false})),/unavailable/);
});
test('pose interpolation preserves normalized quaternions, moving magazine and stable reused output',async t=>{
  const f=await local(t);if(!f)return;const sampler=createMotionSampler(f.pack,f.data),name=prefix+'reload_zm',c=f.pack.clips.find(c=>c.name===name),magazine=f.pack.boneNames.indexOf('tag_clip');
  const start=Float32Array.from(sampler.sample(name,0)),middle=sampler.sample(name,c.duration*.5);assert.notDeepEqual([...start.slice(magazine*8+4,magazine*8+7)],[...middle.slice(magazine*8+4,magazine*8+7)]);
  assert.strictEqual(middle,sampler.sample(name,c.duration*.501));for(let i=0;i<10;i++)assert.ok(Math.abs(Math.hypot(...middle.slice(i*8,i*8+4))-1)<1e-6);
  const end=Float32Array.from(sampler.sample(name,c.duration));assert.deepEqual(sampler.sample(name,999),end);assert.throws(()=>sampler.sample(name,-1));assert.throws(()=>sampler.sample('fake',0));
});
test('input never authorizes a shot, original reload/ADS timing and empty/dive/sprint clips remain explicit',async t=>{
  const f=await local(t);if(!f)return;const vm=new M1911Viewmodel(f.pack,f.data);vm.play('idle',{loop:true});
  vm.command({fire:true,reload:true});assert.equal(vm.action,'idle');vm.command({},{fireAccepted:true});assert.equal(vm.clip.name,prefix+'fire_zm');
  vm.command({},{empty:true,fireAccepted:true});assert.equal(vm.clip.name,prefix+'lastshot_zm');
  vm.command({},{empty:true,reloadAccepted:true});assert.equal(vm.duration,1.8);assert.equal(vm.clip.name,prefix+'reload_empty_zm');
  vm.play('idle',{loop:true});vm.command({ads:true},{empty:false});assert.equal(vm.action,'ads_up');assert.equal(vm.duration,.1);vm.update(.1);vm.command({ads:true},{fireAccepted:true});assert.equal(vm.clip.name,prefix+'ads_fire_zm');
  vm.play('idle',{loop:true});vm.command({},{sprint:true});assert.equal(vm.action,'ads_down');vm.update(.1);assert.equal(vm.action,'sprint');
  vm.ads=true;vm.command({ads:true},{dive:'start',fireAccepted:true});assert.equal(vm.action,'dtp_in');assert.equal(vm.ads,false);vm.command({ads:true},{dive:'airborne'});assert.equal(vm.action,'dtp_loop');assert.equal(vm.ads,false);vm.command({ads:true},{dive:'recover'});assert.equal(vm.action,'dtp_out');assert.equal(vm.ads,false);assert.throws(()=>vm.command({},{dive:'fake'}));
});
test('animation notifies cross once even at low render FPS; paused time does not replay them',async t=>{
  const f=await local(t);if(!f)return;const vm=new M1911Viewmodel(f.pack,f.data);vm.play('reload',{duration:1.63});const events=[];
  for(let i=0;i<7;i++)events.push(...vm.update(.25).events);
  const expected=f.pack.clips.find(c=>c.name===prefix+'reload_zm').notifies;assert.equal(events.length,expected.length);assert.deepEqual(events.map(n=>n.name),expected.slice().sort((a,b)=>a.time-b.time).map(n=>n.name));assert.equal(vm.action,'idle');assert.deepEqual(vm.update(0).events,[]);assert.throws(()=>vm.update(1));
});
test('rig hierarchy applies model-space poses and skinning without double parent transforms',async t=>{
  const f=await local(t);if(!f)return;const bundle=JSON.parse(await readFile(new URL('../.runtime/customization/m1911.json',import.meta.url))),material=new THREE.MeshBasicMaterial(),rig=createWeaponRig(THREE,bundle,material),sampler=createMotionSampler(f.pack,f.data);
  try{const clip=f.pack.clips.find(c=>c.name===prefix+'reload_zm'),pose=sampler.sample(clip.name,clip.duration/2);rig.applyPose(pose);
    const world=new THREE.Vector3();for(let i=0;i<rig.bones.length;i++){rig.bones[i].getWorldPosition(world);for(let j=0;j<3;j++)assert.ok(Math.abs(world.getComponent(j)-pose[i*8+4+j])<1e-4);}
    const mesh=rig.root.children.find(c=>c.isSkinnedMesh);mesh.skeleton.update();const p=new THREE.Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'),0);mesh.applyBoneTransform(0,p);assert.ok([p.x,p.y,p.z].every(Number.isFinite));
  }finally{rig.dispose();material.dispose();}
});
test('baked reload frame matches fresh translated retail evaluation, not a procedural keyframe',async t=>{
  const f=await local(t);if(!f)return;let factory,zone,pak,dol,rel;
  try{factory=(await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;[zone,pak,dol,rel]=await Promise.all(['files/common_zombie.ff','files/highanim.pak','sys/main.dol','files/wii_t5zombie_revf_rel.rel'].map(n=>readFile(new URL('../.runtime/host/SC7E52/DATA/'+n,import.meta.url))));}catch(e){if(e.code==='ENOENT'||e.code==='ERR_MODULE_NOT_FOUND'){t.skip('Original sampling sources unavailable');return;}throw e;}
  zone=inflateSync(zone.subarray(12));const strings=parseT5WiiZone(zone).scriptStrings,model=readInlineWiiModel(zone,f.pack.model),animation=findInlineWiiAnimations(zone,strings).find(a=>a.name===prefix+'reload_zm'),payload=resolveWiiAnimationStream(pak,readWiiPak(pak),animation).payload,binder=createNativeAnimationBinder(await factory(),dol,rel);
  try{binder.bind(animation,payload);const frame=21,native=binder.sampleModel(model,zone,model.boneNames.map(i=>strings[i]),frame/animation.numFrames),clip=f.pack.clips.find(c=>c.name===animation.name);let o=clip.offset+frame*10*8;for(const b of native)for(const n of [...b.quaternion,...b.translation,b.matrixScale])assert.equal(f.data[o++],Math.fround(n));}finally{binder.dispose();}
});
test('every exported armory rig and author-action pack works in the browser controller, including LH and unlit sprites',async t=>{
  let c;try{c=JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json',import.meta.url)));}catch(e){if(e.code==='ENOENT'){t.skip('Build original local armory first');return;}throw e;}
  const at=(r,ext)=>new URL('../.runtime/customization/'+r.split('/').pop()+ext,import.meta.url);
  for(const w of c.weapons){
    const bundle=validateWeaponBundle(JSON.parse(await readFile(at(w.route,'.json'))));if(!w.motion)continue;
    const pack=JSON.parse(await readFile(at(w.motion.route,'.json'))),b=await readFile(at(w.motion.dataRoute,'.bin')),data=new Float32Array(b.length/4);
    for(let i=0;i<data.length;i++)data[i]=b.readFloatLE(i*4);
    const vm=new WeaponViewmodel(pack,data);vm.play('idle',{loop:true});assert.equal(vm.update(.01).pose.length,bundle.bindPose.length*8);
    for(const action of ['fire','reload','ads_up','sprint','dtp_in'])if(vm.supports(action)){vm.play(action);assert.ok(vm.update(.01).pose.every(Number.isFinite));}
    if(pack.variant===null){vm.play('idle',{loop:true});assert.throws(()=>vm.command({},{reloadAccepted:true}),/timing unavailable/);}
  }
});
