import test from 'node:test';
import assert from 'node:assert/strict';
import { directorSectors, createDirectorCampaign, DIRECTOR_CAMPAIGN, directorSpeakerGain } from '../web/game/director-campaign.mjs';
import { directorCommand, directorVoiceSignal } from '../web/game/director-protocol.mjs';
import { directorSnapshotParts, createDirectorSnapshotAssembler, validDirectorSnapshotPart } from '../web/game/director-snapshot.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { channelOpen } from '../web/access-policy.mjs';
import { gateIntersection } from '../web/game/sector-collision.mjs';
import { createPathGraph } from '../web/game/ai/path-graph.mjs';
import { createSectorWorld } from '../web/game/sector-world.mjs';
import { directorCamera } from '../web/game/director-ui.mjs';
import * as THREE from '../web/vendor/three/three.module.js';

const sites = [[0,0,0],[1000,0,0],[0,1000,0],[1000,1000,0]];
function campaign(options = {}) { return createDirectorCampaign({ sectors: directorSectors(sites, sites[0]), players: ['p'], ...options }); }
const standing = { position: [0,0,0], downed: false };
const buy = (m, action, item, sector = 'sector_0', player = standing) => m.buy('p', {action,item,sector}, player);

test('Director is locked without a verified entitlement, including a disc list or loopback session', () => {
  assert.equal(channelOpen('director', null, 'www.cod.city'), false);
  assert.equal(channelOpen('director', {accountVerified:true}, 'www.cod.city', Date.now(), {discs:[{modes:['director']}]}), false);
  const local = {localDevelopment:{unlocked:true,scope:'loopback-dev-channels'}};
  assert.equal(channelOpen('director',local,'127.0.0.1'),false);
  assert.equal(channelOpen('director',local,'www.cod.city'),false);
  assert.equal(channelOpen('info',local,'127.0.0.1'),true);
});
test('sector sites are deterministic, walkable and well separated; snapshots are copies', () => {
  const a = directorSectors(sites,sites[0]); assert.deepEqual(a,directorSectors(sites,sites[0])); assert.equal(a.length,4);
  for(const s of a) assert.ok(sites.some(p=>p.every((v,i)=>v===s.origin[i])));
  const m = campaign(); const snap=m.state; snap.sectors[0].capacity=999; snap.survivors[0].points=999;
  assert.equal(m.state.sectors[0].capacity,8); assert.equal(m.state.survivors[0].points,1500);
});
test('host round credits are finite, phase-gated, carried and increased per round', () => {
  const m=campaign({rules:{...DIRECTOR_CAMPAIGN,preparation:.25,assault:.25,recovery:.25,rounds:2}});
  assert.equal(m.spend(100),false); m.step(.25,{survivors:[]}); assert.equal(m.state.phase,'preparation');
  m.step(.25,{survivors:[standing]}); assert.equal(m.state.phase,'assault'); assert.ok(m.spend(800));
  assert.equal(m.spend(201),false); m.step(.25,{alive:1,survivors:[standing]}); assert.equal(m.state.phase,'cleanup');
  m.step(.25,{alive:1,survivors:[standing]}); assert.equal(m.state.phase,'cleanup');
  m.step(.25,{alive:0,survivors:[standing]}); assert.equal(m.state.phase,'recovery'); assert.equal(m.state.survivors[0].points,2100);
  m.step(.25,{survivors:[standing]}); assert.equal(m.state.round,2); assert.equal(m.state.credits,1550);
  m.step(.25,{survivors:[standing]}); m.step(.25,{survivors:[standing]}); m.step(.25,{survivors:[standing]});
  assert.equal(m.state.winner,'survivors'); assert.equal(m.state.phase,'over');
  const wallet=m.state.survivors[0].points; m.step(.25,{survivors:[standing]}); assert.equal(m.state.survivors[0].points,wallet);
});
test('all survivors down ends the campaign exactly once, invalid dt never advances it', () => {
  const events=[],m=campaign({emit:e=>events.push(e)}); for(const dt of [NaN,Infinity,-1,1])m.step(dt,{survivors:[standing]});
  assert.equal(m.state.remaining,20); m.step(.1,{survivors:[{...standing,downed:true}]});m.finish('survivors');
  assert.equal(m.state.winner,'director');assert.equal(events.filter(e=>e==='director_over').length,1);
});
test('sector doors, power, capacity, installation caps and proximity are host checked', () => {
  const m=campaign();m.award('p',100000);
  assert.equal(buy(m,'install','sentry').reason,'no_power');
  assert.equal(buy(m,'power',null,'sector_0',{position:[999,999,0]}).reason,'too_far');
  assert.ok(buy(m,'power').ok); assert.ok(buy(m,'install','sentry').ok);assert.ok(buy(m,'install','sentry').ok);
  assert.equal(buy(m,'install','sentry').reason,'limit');assert.equal(buy(m,'install','medic').reason,'capacity');
  assert.ok(buy(m,'upgrade').ok);assert.equal(m.state.sectors[0].capacity,12);assert.ok(buy(m,'install','medic').ok);
  assert.ok(buy(m,'shutdown').ok);assert.equal(buy(m,'upgrade').reason,'no_power');assert.equal(buy(m,'power').cost,0);
  assert.equal(buy(m,'install','constructor').reason,'invalid');
  const s=m.state.sectors[1];assert.equal(buy(m,'power',null,s.id,{position:s.origin}).reason,'locked');
  assert.ok(buy(m,'unlock',null,s.id,{position:s.origin}).ok);
});
test('unavailable support never charges; perks need a powered machine and dismantling cannot farm refunds', () => {
  const m=campaign({install:()=>false});m.award('p',20000);buy(m,'power');const pts=m.state.survivors[0].points;
  assert.equal(buy(m,'install','sentry').reason,'not_ready');assert.equal(m.state.survivors[0].points,pts);
  const n=campaign();n.award('p',20000);buy(n,'power');assert.equal(buy(n,'perk','juggernog').reason,'not_ready');
  buy(n,'install','juggernog');assert.ok(buy(n,'perk','juggernog').ok);assert.equal(buy(n,'perk','juggernog').reason,'already_owned');
  const item=n.state.sectors[0].installations[0],before=n.state.survivors[0].points; assert.ok(buy(n,'salvage',item.id).ok);assert.equal(n.state.survivors[0].points,before);
  assert.equal(buy(n,'salvage',item.id).reason,'invalid');n.clearPerks('p');assert.deepEqual(n.state.survivors[0].perks,[]);
});
test('unit upgrades cap at three and only spend preparation credits', () => {
  const m=campaign(),kinds={zombie:{}}; assert.equal(m.upgrade('constructor',kinds).ok,false);
  assert.ok(m.upgrade('zombie',kinds).ok); assert.equal(m.unitScale('zombie'),1.25);m.ready();assert.equal(m.upgrade('zombie',kinds).reason,'phase');
  assert.equal(m.state.credits,700);
});
test('wall PA gain is spatial, smooth, bounded, and never amplified by overlaps', () => {
  assert.equal(directorSpeakerGain([0,0,0],[[0,0,0]]),1);assert.equal(directorSpeakerGain([650,0,0],[[0,0,0]]),0);
  const gain=directorSpeakerGain([365,0,0],[[0,0,0]]);assert.equal(gain,.5);assert.equal(directorSpeakerGain([365,0,0],[[0,0,0],[0,0,0]]),gain);
  assert.equal(directorSpeakerGain([NaN,0,0],sites),0);
});
test('Director commands and SDP reject oversized and malformed payloads', () => {
  assert.equal(directorCommand({req:'r1',action:'power',sector:'sector_0'},true)?.action,'power');
  for(const d of [{req:'r',action:'install',sector:'sector_0',item:'<x>'},{req:'r',action:'power',sector:'../../'}]) assert.equal(directorCommand(d,true),null);
  assert.equal(directorCommand({req:'r',action:'power',sector:'sector_0'}),null);
  assert.equal(directorVoiceSignal({to:'p',type:'offer',seq:1,parts:1,part:0,chunk:'x'.repeat(2801)}),null);
  assert.equal(directorVoiceSignal({to:'p',type:'offer',seq:1,parts:1,part:0,chunk:'sdp'})?.chunk,'sdp');
});
test('large sector snapshots, Unicode and escaped names fit frames and assemble once out of order', () => {
  const snap={campaign:{sectors:Array.from({length:4},(_,i)=>({id:i,installations:Array.from({length:20},()=>({owner:'📻\\"'.repeat(12)}))})),survivors:[{id:'p'}]},actors:Array.from({length:32},(_,id)=>({id,pos:[id,id,0]}))};
  const parts=directorSnapshotParts(snap,1);assert.ok(parts.length>1);
  for(const p of parts) { assert.ok(validDirectorSnapshotPart(p));assert.ok(Buffer.byteLength(JSON.stringify({type:'relay',kind:'zsnap',data:p}))<4096); }
  const assemble=createDirectorSnapshotAssembler();let result;for(const p of parts.toReversed())result=assemble(p)??result;assert.deepEqual(result,snap);assert.equal(assemble(parts[0]),null);
  assert.equal(assemble({...parts[0],parts:17}),null);
});
function room() { let now=0;const mm=createMatchmaking({now:()=>now,testFill:()=>true,readyMaps:()=>[{id:'mp_nuked',name:'Nuketown'}]});const members=[0,1,2].map(()=>({sent:[],closed:false,send(m){this.sent.push(m)}}));for(const c of members)mm.connect(c,{local:true});for(const c of members)mm.message(c,{type:'search',playlist:{id:'director'}});now=16000;mm.tick();return {mm,members,ids:members[0].sent.at(-1).players.map(p=>p.id)}; }
test('relay enforces host snapshots, survivor sector requests and Director-only PA offers', () => {
  const {mm,members:[d,a,b],ids}=room();const relay=(c,kind,data)=>mm.message(c,{type:'relay',kind,data});
  relay(a,'sector_action',{req:'p1',action:'power',sector:'sector_0'});assert.equal(d.sent.at(-1).kind,'sector_action');assert.notEqual(b.sent.at(-1).kind,'sector_action');
  relay(a,'coop',{e:'sector_heal',target:ids[1],amount:999});assert.notEqual(d.sent.at(-1).kind,'coop');
  const payload={to:ids[1],type:'offer',seq:1,parts:1,part:0,chunk:'x'.repeat(2000)};
  relay(d,'director_voice',payload);assert.equal(a.sent.at(-1).data.chunk.length,2000);assert.notEqual(b.sent.at(-1).kind,'director_voice');
  const before=b.sent.length;relay(a,'director_voice',{...payload,to:ids[2]});assert.equal(b.sent.length,before);
  const snap=directorSnapshotParts({actors:[],campaign:{sectors:[],survivors:[]},long:'x'.repeat(1800)},1)[0];relay(d,'zsnap',snap);assert.equal(a.sent.at(-1).data.chunk,snap.chunk);
  const count=d.sent.length;relay(a,'zsnap',snap);assert.equal(d.sent.length,count);
});
test('a departed Director closes a running match rather than transferring an absent simulation', () => {
  const {mm,members:[d,a,b]}=room();mm.disconnect(d);for(const c of[a,b]) {assert.equal(c.sent.at(-1).phase,'idle');assert.match(c.sent.at(-1).note,/disconnected/);}assert.equal(mm.stats.lobbies,0);
});
test('generic gates block swept player hulls and AI links, and purchases reopen both', () => {
  const bounds={mins:[-4,-60,0],maxs:[4,60,84]}, request={start:[-100,0,0],end:[100,0,0],mins:[-15,-15,0],maxs:[15,15,70]};
  const hit=gateIntersection(request,bounds);assert.equal(hit.fraction,.405);assert.deepEqual(hit.normal,[-1,0,0]);
  assert.equal(gateIntersection({start:[-4,0,20],end:[-20,0,20]},bounds),null);
  const graph=createPathGraph({nodes:[{origin:[800,0,0],links:[[1,200,0]]},{origin:[1000,0,0],links:[[0,200,0]]}]});
  const scene=new THREE.Scene(),world=createSectorWorld({THREE,scene,trace:()=>({fraction:1})}),m=campaign();
  world.update(m.state);world.syncNavigation(graph);assert.ok(graph.blockedCount>0);
  const s=m.state.sectors.find(s=>s.origin[0]===1000&&s.origin[1]===0);m.award('p',10000);buy(m,'unlock',null,s.id,{position:s.origin});world.update(m.state);assert.equal(graph.blockedCount,0);
  world.dispose();assert.equal(scene.children.length,0);
});
test('overhead projection and placement share exactly the same world axes', () => {
  const camera=directorCamera(sites,{clientWidth:1920,clientHeight:1080,getBoundingClientRect:()=>({width:1920,height:1080})});
  const p=camera.project([1000,0,0]),q=camera.point(p.x*1920,p.y*1080);assert.ok(Math.abs(q[0]-1000)<1e-9);assert.ok(Math.abs(q[1])<1e-9);
});
