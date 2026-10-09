import test from 'node:test';
import assert from 'node:assert/strict';
import {readWiiAnimationHeader} from '../web/runtime/wii-animation.mjs';
import {WeaponViewmodel,createMotionSampler,validateMotionPack} from '../web/game/viewmodel-motion.mjs';
test('retail zero-frame idle is static data, not a fabricated animation duration',()=>{
  const header=new Uint8Array(108),v=new DataView(header.buffer);v.setFloat32(52,30);v.setFloat32(56,0);header[28]=1;header[35]=1;header[39]=1;
  assert.equal(readWiiAnimationHeader(header).static,true);v.setFloat32(56,1);assert.throws(()=>readWiiAnimationHeader(header),/timing/);
  v.setUint16(18,1);v.setFloat32(56,0);assert.throws(()=>readWiiAnimationHeader(header),/timing/);
});
test('single native static pose stays finite at every time without frame interpolation or repeated data',()=>{
  const data=new Float32Array([0,0,0,1,3,4,5,2]),clip={name:'original_IDLE',static:true,frames:0,samples:1,offset:0,duration:0,framerate:30,payloadSha256:'b'.repeat(64),notifies:[]},pack={schema:1,weapon:'real_weapon',model:'real_model',boneNames:['tag_weapon'],stride:8,encoding:'float32-le-global-model-space',floatCount:8,data:{route:'/api/customization/files/static-data',sha256:'a'.repeat(64),bytes:32},variant:null,clips:[clip],actions:{idle:clip.name}};
  validateMotionPack(pack,data);const sampler=createMotionSampler(pack,data);assert.deepEqual([...sampler.sample(clip.name,999,true)],[...data]);
  const vm=new WeaponViewmodel(pack,data);for(let i=0;i<100;i++)assert.deepEqual([...vm.update(.1).pose],[...data]);
  assert.equal(clip.duration,0);assert.equal(clip.frames,0);assert.equal(clip.samples,1);
  assert.throws(()=>validateMotionPack({...pack,clips:[{...clip,static:false}]},data));
});

test('missing optional empty idle falls back to the authored base idle without stopping rendering',()=>{
  const data=new Float32Array([0,0,0,1,3,4,5,2]),clip={name:'original_IDLE',static:true,frames:0,samples:1,offset:0,duration:0,framerate:30,payloadSha256:'b'.repeat(64),notifies:[]},pack={schema:1,weapon:'real_weapon',model:'real_model',boneNames:['tag_weapon'],stride:8,encoding:'float32-le-global-model-space',floatCount:8,data:{route:'/api/customization/files/static-data',sha256:'a'.repeat(64),bytes:32},variant:null,clips:[clip],actions:{idle:clip.name}};
  const vm=new WeaponViewmodel(pack,data);
  assert.doesNotThrow(()=>vm.command({},{empty:true}));
  assert.equal(vm.action,'idle');
  assert.equal(vm.update(.1).clip,clip.name);
});
