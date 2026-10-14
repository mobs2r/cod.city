import test from 'node:test';
import assert from 'node:assert/strict';
import {WeaponPreviewSequence} from '../web/game/weapon-preview-sequence.mjs';
import {readFile} from 'node:fs/promises';
import {WeaponViewmodel} from '../web/game/viewmodel-motion.mjs';
import {sharedArmory} from '../web/game/armory-catalog.mjs';
import {finishAvailable} from '../web/customization-preview.mjs';
function fake(capacity=8,{empty=true,last=true}={}) {
  const calls=[],pack={variant:{clipSize:capacity,timingMs:{reload:1000,reloadEmpty:1200}},actions:{idle:'idle',fire:'fire',reload:'reload',...(empty?{reload_empty:'empty'}:{}),...(last?{lastshot:'last'}:{})}};
  return {calls,sampler:{pack},duration:.1,play(action,{duration=null}={}){calls.push(action);this.duration=duration??.1;this.action=action;},update(dt){return {pose:[],action:this.action,dt};}};
}
test('automatic preview fires exactly one source-sized mag, reloads once and stops',()=>{
  const controller=fake(),s=new WeaponPreviewSequence(controller);
  for(let i=0;i<300;i++)s.update(.05);
  assert.equal(s.shots,8);assert.equal(s.reloads,1);assert.equal(s.phase,'hold');assert.equal(s.done,true);
  assert.equal(controller.calls.filter(a=>a==='fire').length,7);assert.equal(controller.calls.filter(a=>a==='lastshot').length,1);assert.equal(controller.calls.filter(a=>a==='reload_empty').length,1);
  const calls=controller.calls.length,snapshot=s.update(.1);assert.equal(controller.calls.length,calls);assert.equal(snapshot.action,'idle');
});
test('changing a camo holds the gun without replaying; unknown ammo never invents a mag',()=>{
  for(const [capacity,enabled]of [[8,false],[0,true],[null,true]]){
    const controller=fake(capacity),s=new WeaponPreviewSequence(controller,{enabled});s.update(.1);
    assert.equal(s.done,true);assert.deepEqual(controller.calls,['idle']);assert.equal(s.shots,0);
  }
});
test('authored fallback clips, last-shot absence and uneven frame intervals remain bounded',()=>{
  const controller=fake(3,{empty:false,last:false}),s=new WeaponPreviewSequence(controller,{leadIn:0});
  for(let i=0;i<10;i++)s.update(.25);
  assert.equal(s.done,true);assert.equal(s.shots,3);assert.equal(s.reloads,1);assert.equal(controller.calls.filter(a=>a==='fire').length,3);assert.equal(controller.calls.filter(a=>a==='reload').length,1);
  assert.throws(()=>s.update(NaN));assert.throws(()=>s.update(-1));assert.throws(()=>s.update(1));
});
test('original M1911 legacy motion manifest uses its resolved action registry',async t=>{
  let c;try{c=JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json',import.meta.url)));}catch{t.skip('Local assets absent');return;}
  const entry=c.weapons.find(w=>w.id==='m1911_zm'),stem=entry.motion.route.split('/').pop(),pack=JSON.parse(await readFile(new URL('../.runtime/customization/'+stem+'.json',import.meta.url))),bytes=await readFile(new URL('../.runtime/customization/'+entry.motion.dataRoute.split('/').pop()+'.bin',import.meta.url));
  const data=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)),controller=new WeaponViewmodel(pack,data),s=new WeaponPreviewSequence(controller);
  for(let i=0;i<1000&&!s.done;i++)s.update(.05);
  assert.equal(s.done,true);assert.equal(s.shots,8);assert.equal(s.reloads,1);assert.equal(s.snapshot.action,'idle');
});
test('every merged decoded firearm accepts the shared finishes and completes exactly one native-sized mag',async t=>{
  let c;try{c=JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json',import.meta.url)));}catch{t.skip('Local assets absent');return;}
  const file=(route,ext)=>new URL('../.runtime/customization/'+route.split('/').pop()+ext,import.meta.url);
  for(const {entry:w}of sharedArmory(c.weapons)){
    assert.ok(c.finishes.filter(f=>f.available).every(f=>finishAvailable(w,f)),w.id);
    const pack=JSON.parse(await readFile(file(w.motion.route,'.json'))),b=await readFile(file(w.motion.dataRoute,'.bin')),data=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
    const s=new WeaponPreviewSequence(new WeaponViewmodel(pack,data));
    for(let i=0;i<10000&&!s.done;i++)s.update(.25);
    assert.equal(s.done,true,w.id);
    if(pack.variant.clipSize>0&&s.actions.fire&&(s.actions.reload_empty||s.actions.reload)){assert.equal(s.shots,pack.variant.clipSize,w.id);assert.equal(s.reloads,1,w.id);}
    else{assert.equal(s.shots,0);assert.equal(s.reloads,0);}
  }
});
