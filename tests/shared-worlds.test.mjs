import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {MAP_DIRECTORY,sharedMapChoices} from '../web/map-catalog.mjs';
import {buildNuketownZombies,withNuketownZombies} from '../web/game/nuketown-zombies.mjs';
import {bindWeaponRigs,sharedBoxMap} from '../web/game/shared-weapons.mjs';
import {createAI} from '../web/game/ai/zombies-ai.mjs';
import {createMotionLibrary} from '../web/game/ai/zombie-motion.mjs';
test('one map directory separates native availability from the complete planned rotation',()=>{
 assert.equal(MAP_DIRECTORY.length,54);assert.equal(new Set(MAP_DIRECTORY.map(m=>m.id)).size,54);assert.ok(!MAP_DIRECTORY.some(m=>m.source==='RCDE52'));
 assert.equal(MAP_DIRECTORY.filter(m=>m.modes.includes('survival')).length,16);
 const ready={id:'SC7E52:mp_nuked',name:'Nuketown',available:true};const choices=sharedMapChoices('multiplayer',[ready]);assert.equal(choices.length,54);assert.equal(choices.filter(m=>m.available).length,1);assert.equal(choices[0].name,'Nuketown');
 assert.ok(MAP_DIRECTORY.some(m=>m.name==='Seelow'));assert.ok(!MAP_DIRECTORY.some(m=>m.id==='RVYE52:mp_airfield'));
});
test('Nuketown remix inherits only a mounted BO1 Nuketown slice and never marks itself verified',()=>{
 assert.equal(withNuketownZombies({slices:[]}).slices.length,0);
 const report={slices:[{mode:'multiplayer',mapId:'mp_nuked',discId:'SC7E52',readiness:{gameplayReady:false}},{mode:'zombies',mapId:'zm_asylum'}]};
 const next=withNuketownZombies(report);assert.equal(next.slices.length,2);assert.equal(report.slices[1].mapId,'zm_asylum');assert.equal(next.slices[1].customRemix,true);assert.equal(next.slices[1].readiness.gameplayReady,false);assert.deepEqual(withNuketownZombies(next),next);
});
test('actual exported rigs supersede stale flags; box drops deduplicate guns and retain upgrade links',()=>{
 const catalog={weapons:[{id:'m14_zm',route:'/model',sha256:'hash',motion:{}},{id:'ak47_zm',route:'/ak',sha256:'hash',motion:{}}]};
 const stats=bindWeaponRigs({m14_zm:{viewmodelRig:false,weaponType:0},ak47_mp:{weaponType:0},missing:{viewmodelRig:true,weaponType:0}},catalog);
 assert.equal(stats.m14_zm.viewmodelRig,true);assert.equal(stats.ak47_mp.rig,'ak47_zm');assert.equal(stats.missing.viewmodelRig,false);
 const map=sharedBoxMap({weapons:{m14_zm:{inBox:false,upgrade:'m14_upgraded_zm'}},box:{limited:{m14_zm:0}}},stats);
 assert.equal(map.weapons.m14_zm.inBox,true);assert.equal(map.weapons.m14_zm.upgrade,'m14_upgraded_zm');assert.equal(map.weapons.ak47_mp.inBox,true);assert.deepEqual(map.box.limited,{});assert.ok(!map.weapons.missing);
});
test('native Nuketown path graph builds distinct connected stations with Kino rules',async context=>{
 const base=process.env.CODCITY_TEST_BUILD;if(!base)return context.skip('Set CODCITY_TEST_BUILD to prepared build metadata');
 const [pack,kino]=await Promise.all(['ai-survival-pack-mp_nuked.json','ai-kino-sources.json'].map(async f=>JSON.parse(await readFile(base+'/'+f))));
 const before=JSON.stringify(pack),out=buildNuketownZombies(pack,kino);assert.equal(out.paths.count,316);assert.equal(out.map.perks.length,4);assert.equal(out.sources.spawners.length>4,true);assert.equal(out.sources.level,'mp_nuked');assert.equal(out.sources.windows.length,0);assert.equal(JSON.stringify(pack),before);
 assert.equal(new Set([out.spawn.origin,...out.map.perks.map(p=>p.machine.origin),out.sources.box[0].origin].map(p=>p.join(','))).size,6);
 assert.ok(out.sources.spawners.every(s=>s.scriptString==='zombie_chaser'));assert.throws(()=>buildNuketownZombies({...pack,map:'mp_asylum'},kino));
});
test('Nuketown chasers reach the player and a completed wave advances without Kino window assumptions',async context=>{
 const base=process.env.CODCITY_TEST_BUILD;if(!base)return context.skip('Prepared native paths/motion required');
 const json=async file=>JSON.parse(await readFile(base+'/'+file));const [pack,kino,meta,bin]=await Promise.all([json('ai-survival-pack-mp_nuked.json'),json('ai-kino-sources.json'),json('ai-zombie-motion.json'),readFile(base+'/ai-zombie-motion.bin')]);
 const data=buildNuketownZombies(pack,kino),motion=createMotionLibrary(meta,bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.length));let hits=0;const rounds=[];
 const world={...data,aiData:{sources:data.sources,blockers:data.blockers,motion},random:()=>.25,barriers:{windows:[],tear:()=>{}},zoneFlags:()=>new Set(),power:{on:true},player:{state:()=>({position:data.spawn.origin,eyeHeight:60,health:100,maxHealth:100,downed:false}),damage:()=>{hits++;return {health:100,downed:false};}},emit:(event,p)=>{if(event==='round_start')rounds.push(p.round);}};
 const ai=await createAI(world,{startDelay:0,dogRounds:false});
 try{for(let i=0;i<7200;i++){ai.step(1/60);if(i>3600&&i%120===0)for(const a of ai.state.actors)if(a.state!=='dead')ai.damageActor(a.id,{amount:100000,hitLocation:'head',mod:'MOD_RIFLE_BULLET'});}assert.ok(hits>0,'zombies must reach the actual start area');assert.ok(rounds.includes(2),'round one must complete');}finally{ai.dispose();}
});
