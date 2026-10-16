import test from 'node:test';
import assert from 'node:assert/strict';
import {createWeaponDrops} from '../web/game/weapon-drops.mjs';
import {chooseNpcWeapon,validNpcWeapon} from '../web/game/npc-arsenal.mjs';
const catalog={weapons:[{id:'m16_zm'}],finishes:[{id:'standard',available:true},{id:'blue',available:true}]},stats={m16_mp:{weaponType:0,rig:'m16_zm'}};
const cosmetic={weapon:'m16_mp',finish:'blue'};
function links(){const callbacks={host:[],client:[],director:[]},players=[{id:'host',host:true,role:'player'},{id:'client',host:false,role:'player'},{id:'director',host:false,role:'director'}],sent=[];const result={sent};for(const you of Object.keys(callbacks))result[you]={you,players,relay(kind,data){sent.push({from:you,kind,data});for(const [to,callbacksFor]of Object.entries(callbacks))if(to!==you)for(const fn of callbacksFor)fn({from:you,kind,data:structuredClone(data)});},onRelay(fn){callbacks[you].push(fn);return ()=>callbacks[you].splice(callbacks[you].indexOf(fn),1);}};return result;}
test('NPC skins are catalog-backed; missing weapons/finishes and projectile weapons fail closed',()=>{
 assert.deepEqual(chooseNpcWeapon('iw5_m16_mp',stats,catalog,()=>0),{weapon:'m16_mp',rig:'m16_zm',finish:'blue'});assert.equal(validNpcWeapon({...cosmetic,finish:'fake'},stats,catalog),null);assert.equal(chooseNpcWeapon('absent',stats,catalog),null);assert.equal(validNpcWeapon(cosmetic,{m16_mp:{...stats.m16_mp,weaponType:2}},catalog),null);
});
test('host owns drops; co-op collection grants the same match-only finish exactly once',()=>{
 const net=links(),people=[{id:'host',position:[0,0,0]},{id:'client',position:[10,0,0]},{id:'director',position:[0,0,0],role:'director'}],got=[],validate=v=>validNpcWeapon(v,stats,catalog),host=createWeaponDrops({net:net.host,players:()=>people,validate,onGrant:()=>true}),client=createWeaponDrops({net:net.client,players:()=>people,validate,onGrant:v=>got.push(v)}),director=createWeaponDrops({net:net.director,players:()=>people,validate});
 const id=host.add([12,0,3],cosmetic);assert.equal(client.drops.length,1);assert.equal(director.request(id),false);assert.equal(client.add([0,0,0],cosmetic),null);assert.ok(client.request(id));assert.equal(got.length,1);assert.equal(got[0].finish,'blue');assert.equal(host.drops.length,0);assert.equal(client.request(id),false);net.host.relay('coop',{e:'weapon_drop_taken',id,to:'client',cosmetic});assert.equal(got.length,1);assert.ok(net.sent.some(m=>m.kind==='zhit'&&m.data.pickup===id));host.dispose();client.dispose();director.dispose();
});
test('range, obstruction, invalid placement, TTL and max-count are enforced by host',()=>{
 let t=0,blocked=true,pos=[500,0,0],grants=0;const host=createWeaponDrops({now:()=>t,players:()=>[{id:'local',position:pos}],validate:v=>validNpcWeapon(v,stats,catalog),trace:()=>({fraction:blocked?.5:1}),onGrant:()=>{grants++;return true;}});
 const id=host.add([0,0,3],cosmetic);assert.equal(host.request(id),false);pos=[0,0,0];t=1;assert.equal(host.request(id),false);blocked=false;t=2;assert.equal(host.request(id),true);assert.equal(grants,1);assert.equal(host.add([Infinity,0,0],cosmetic),null);for(let i=0;i<20;i++)host.add([i,0,3],cosmetic);assert.equal(host.drops.length,12);t=63;host.step();assert.equal(host.drops.length,0);host.dispose();
});
test('non-host fake snapshots/grants and malformed host snapshots cannot grant or replace pickups',()=>{
 const net=links(),people=[{id:'client',position:[0,0,0]}],got=[],validate=v=>validNpcWeapon(v,stats,catalog),host=createWeaponDrops({net:net.host,players:()=>people,validate}),client=createWeaponDrops({net:net.client,players:()=>people,validate,onGrant:v=>got.push(v)});const id=host.add([0,0,3],cosmetic);net.director.relay('coop',{e:'weapon_drop_snapshot',seq:99,drops:[]});assert.equal(client.drops.length,1);net.host.relay('coop',{e:'weapon_drop_snapshot',seq:99,drops:[{id:'bad',origin:[0,0,0],cosmetic}]});assert.equal(client.drops.length,1);net.director.relay('coop',{e:'weapon_drop_taken',id,to:'client',cosmetic});assert.equal(got.length,0);host.dispose();client.dispose();
});
