import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {MAP_DIRECTORY,sharedMapChoices} from '../web/map-catalog.mjs';
import {buildNuketownZombies,fitNuketownStations,withNuketownZombies} from '../web/game/nuketown-zombies.mjs';
import {createPathGraph} from '../web/game/ai/path-graph.mjs';
import {applyBlockers} from '../web/game/ai/kino-navigation.mjs';
import {createZoneManager} from '../web/game/ai/zone-manager.mjs';
import {createBarriers} from '../web/game/kino-barriers.mjs';
import {createAsylumDoors} from '../web/game/asylum-doors.mjs';
import {createKinoPower,createPackAPunch} from '../web/game/kino-pap.mjs';
import {createWallBuys} from '../web/game/kino-buyables.mjs';
import {createKinoEconomy} from '../web/game/kino-economy.mjs';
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
test('solid perk stations fit off the path and cannot cut off enemy routes or float',()=>{
 const nodes=Array.from({length:8},(_,i)=>({origin:[i*400,0,0],links:[...(i?[[i-1,400,0]]:[]),...(i<7?[[i+1,400,0]]:[])]}));
 const pack={map:'mp_nuked',status:'survival-pack',paths:{count:8,nodes},nodeGround:nodes.map(()=>0),spawns:nodes.map(n=>({origin:n.origin}))};
 const make=()=>buildNuketownZombies(pack,{zombieVars:{}}),data=make(),floor=r=>({fraction:r.start[2]===r.end[2]?1:r.start[2]/(r.start[2]-r.end[2]),normal:[0,0,1]});
 fitNuketownStations(data,floor);assert.equal(data.blockers.blockers.length,4);
 for(const p of data.map.perks){assert.equal(p.machine.origin[2],.125);assert.notEqual(p.machine.origin[1],0,'must not stand on the only route between spawns');}
 assert.ok(data.blockers.blockers.every(b=>b.links.length===0));assert.throws(()=>fitNuketownStations(make(),()=>({fraction:1})),/No safe/);
});
test('actual exported rigs supersede stale flags; box drops deduplicate guns and retain upgrade links',()=>{
 const catalog={weapons:[{id:'m14_zm',route:'/model',sha256:'hash',motion:{}},{id:'ak47_zm',route:'/ak',sha256:'hash',motion:{}}]};
 const stats=bindWeaponRigs({m14_zm:{viewmodelRig:false,weaponType:0},ak47_mp:{weaponType:0},missing:{viewmodelRig:true,weaponType:0}},catalog);
 assert.equal(stats.m14_zm.viewmodelRig,true);assert.equal(stats.ak47_mp.rig,'ak47_zm');assert.equal(stats.missing.viewmodelRig,false);
 const map=sharedBoxMap({weapons:{m14_zm:{inBox:false,upgrade:'m14_upgraded_zm'}},box:{limited:{m14_zm:0}}},stats);
 assert.equal(map.weapons.m14_zm.inBox,true);assert.equal(map.weapons.m14_zm.upgrade,'m14_upgraded_zm');assert.equal(map.weapons.ak47_mp.inBox,true);assert.deepEqual(map.box.limited,{});assert.ok(!map.weapons.missing);
});
function houseGraph(){
 const nodes=[];
 const add=(x,y)=>nodes.push({origin:[x,y,0],links:[]});
 for(const x of [-400,-200,0,200,400])for(const y of [0,200,400,600,800])add(x,y);
 for(const y of [0,200,400,600,800])add(680,y);
 for(const x of [960,1160,1360,1560,1760])for(const y of [0,200,400,600,800])add(x,y);
 for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
  const d=Math.hypot(nodes[i].origin[0]-nodes[j].origin[0],nodes[i].origin[1]-nodes[j].origin[1]);
  if(d>0&&d<=280){nodes[i].links.push([j,d,0]);nodes[j].links.push([i,d,0]);}
 }
 return {map:'mp_nuked',status:'survival-pack',paths:{count:nodes.length,nodes},nodeGround:nodes.map(()=>0),spawns:nodes.filter((_,i)=>i%2===0).map(n=>({origin:n.origin.slice(),angles:[0,90,0]}))};
}
test('Nuketown zones board the spawn house, sell the street, and keep power off the perks',()=>{
 const pack=houseGraph(),out=buildNuketownZombies(pack,{zombieVars:{}}),floor=r=>({fraction:r.start[2]===r.end[2]?1:(r.start[2]-0)/(r.start[2]-r.end[2]),normal:[0,0,1]});
 assert.equal(out.sources.layout.id,'bo2-zones');assert.equal(out.sources.gameplayReady,false);assert.equal(out.map.gameplayReady,false);
 assert.equal(out.sources.initialZones[0],'green_house');
 assert.ok(out.sources.windows.some(w=>w.zone==='green_house'&&w.mantle.animscript==='zombie_mantle_over_40'));
 assert.ok(out.map.windows.every(w=>w.chunks.length===6&&w.cost===10));
 assert.ok(out.sources.doors.some(d=>d.flag==='enter_street'&&d.cost===1000));
 assert.ok(out.sources.doors.some(d=>d.kind==='debris'));
 assert.ok(out.map.power.origin.every(Number.isFinite));assert.equal(out.map.packAPunch.cost,5000);
 assert.ok(out.map.wallBuys.some(b=>b.weapon==='m14_zm'&&b.zone==='green_house'));
 assert.equal(new Set([out.spawn.origin,...out.map.perks.map(p=>p.machine.origin),out.sources.box[0].origin].map(p=>p.join(','))).size,6);
 const before=out.sources.windows.length;fitNuketownStations(out,floor);assert.equal(out.sources.windows.length,before);
 assert.equal(out.blockers.blockers.filter(b=>String(b.id).startsWith('perk-machine')).length,4);
 const graph=createPathGraph(out.paths,{ground:out.blockers.nodeGround}),nav=applyBlockers(graph,out.blockers,out.sources);
 const zones=createZoneManager(out.sources),flags=new Set();
 nav.update(flags);zones.applyFlags(flags);
 const active=()=>zones.update([out.spawn.origin]).enemy.map(s=>s.zone);
 assert.ok(active().every(z=>z==='green_house'));
 const street=out.sources.doors.find(d=>d.flag==='enter_street');
 const doors=createAsylumDoors({doors:out.sources.doors,blockers:out.blockers,nodes:out.paths.nodes,flags});
 const economy=createKinoEconomy({start:5000});
 assert.equal(doors.interactables.find(i=>i.hint().includes('1000')).use({economy}).bought,true);
 nav.update(flags);zones.applyFlags(flags);
 assert.ok(active().includes('street'));
 assert.equal(street.flag,'enter_street');
 const power=createKinoPower(out.map),perksBlocked=power.perkOn(1)===false;
 assert.equal(perksBlocked,true);assert.equal(power.interactable.use().kind,'power');power.step(1);assert.equal(power.packAPunchOn,true);
 const buys=createWallBuys({weapons:{m14_zm:{upgrade:'m14_upgraded_zm'}},wallBuys:out.map.wallBuys.filter(b=>b.weapon==='m14_zm')},{equippable:()=>true});
 const spent=economy.points;assert.equal(buys[0].use({economy,inventory:{has:()=>false,give(){}}}).bought,true);assert.ok(economy.points<spent);
 const barriers=createBarriers({windows:out.map.windows,random:()=>.2});
 assert.equal(barriers.tear(0,1),1);assert.equal(barriers.windows[0].chunks.filter(c=>c.state!=='repaired').length,1);
 const pap=createPackAPunch({map:{weapons:{m14_zm:{upgrade:'m14_upgraded_zm'}},packAPunch:out.map.packAPunch},stats:{m14_upgraded_zm:{raiseTime:100},zombie_knuckle_crack:{raiseTime:100}},power,equippable:()=>true});
 assert.equal(pap.interactable.hint({inventory:{current:{name:'m14_zm'},state:{phase:'ready'}}}),'Press E to Pack-a-Punch [Cost: 5000]');
});
test('native Nuketown path graph builds distinct connected stations with Kino rules',async context=>{
 const base=process.env.CODCITY_TEST_BUILD;if(!base)return context.skip('Set CODCITY_TEST_BUILD to prepared build metadata');
 const [pack,kino]=await Promise.all(['ai-survival-pack-mp_nuked.json','ai-kino-sources.json'].map(async f=>JSON.parse(await readFile(base+'/'+f))));
 const before=JSON.stringify(pack),out=buildNuketownZombies(pack,kino);assert.equal(out.paths.count,316);assert.equal(out.map.perks.length,4);assert.equal(out.sources.spawners.length>4,true);assert.equal(out.sources.level,'mp_nuked');assert.equal(out.sources.gameplayReady,false);assert.equal(JSON.stringify(pack),before);
 assert.equal(new Set([out.spawn.origin,...out.map.perks.map(p=>p.machine.origin),out.sources.box[0].origin].map(p=>p.join(','))).size,6);
 if(out.sources.layout?.id==='bo2-zones'){assert.ok(out.sources.windows.length>=4);assert.ok(out.sources.doors.length>=2);assert.ok(out.map.power?.origin);assert.equal(out.sources.initialZones[0],'green_house');assert.ok(out.sources.spawners.some(s=>s.zone==='green_house'&&s.scriptString==null));}
 else{assert.equal(out.sources.windows.length,0);assert.ok(out.sources.spawners.every(s=>s.scriptString==='zombie_chaser'));}
 assert.throws(()=>buildNuketownZombies({...pack,map:'mp_asylum'},kino));
});
test('Nuketown chasers reach the player and a completed wave advances without Kino window assumptions',async context=>{
 const base=process.env.CODCITY_TEST_BUILD;if(!base)return context.skip('Prepared native paths/motion required');
 const json=async file=>JSON.parse(await readFile(base+'/'+file));const [pack,kino,meta,bin]=await Promise.all([json('ai-survival-pack-mp_nuked.json'),json('ai-kino-sources.json'),json('ai-zombie-motion.json'),readFile(base+'/ai-zombie-motion.bin')]);
 const data=buildNuketownZombies(pack,kino),motion=createMotionLibrary(meta,bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.length));let hits=0;const rounds=[];
 const world={...data,aiData:{sources:data.sources,blockers:data.blockers,motion},random:()=>.25,barriers:{windows:[],tear:()=>{}},zoneFlags:()=>new Set(),power:{on:true},player:{state:()=>({position:data.spawn.origin,eyeHeight:60,health:100,maxHealth:100,downed:false}),damage:()=>{hits++;return {health:100,downed:false};}},emit:(event,p)=>{if(event==='round_start')rounds.push(p.round);}};
 const ai=await createAI(world,{startDelay:0,dogRounds:false});
 try{for(let i=0;i<7200;i++){ai.step(1/60);if(i>3600&&i%120===0)for(const a of ai.state.actors)if(a.state!=='dead')ai.damageActor(a.id,{amount:100000,hitLocation:'head',mod:'MOD_RIFLE_BULLET'});}assert.ok(hits>0,'zombies must reach the actual start area');assert.ok(rounds.includes(2),'round one must complete');}finally{ai.dispose();}
});
