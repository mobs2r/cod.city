import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import {createPillRun,pillsMarkup,pillsPoppedText,PILLS} from '../web/game/zombie-pills.mjs';
import {createMatchRecorder,settleMatch} from '../web/game/match-results.mjs';
import {readFile} from 'node:fs/promises';
import {dispenserPlacement,createPillDispenser} from '../web/game/pill-dispenser.mjs';
import {createKinoEconomy} from '../web/game/kino-economy.mjs';
import {appendPillPalm,createPillPalm} from '../web/game/pill-palm.mjs';
import {createOmertaIntegration} from '../runtime/omerta-integration.mjs';
import {createEntityCollision} from '../web/game/kino-entity-collision.mjs';
const tick=async()=>{for(let i=0;i<5;i++)await Promise.resolve();};
function fixture({fail=false,pill='free-fire'}={}){
 const matchId=crypto.randomUUID(),offer_id=crypto.randomUUID(),calls=[];let consumed=0,reject=fail,resolve;
 const run=createPillRun({matchId,api:async(action,input)=>{calls.push({action,input});if(action==='draw')return {match_id:matchId,offer_id,pill};if(reject)throw Error('offline');return new Promise(r=>resolve=r);},consume:()=>consumed++});
 return {run,calls,get consumed(){return consumed;},retry(){reject=false;},confirm(){resolve({offer_id,pill,consumed:true});}};
}
test('collection costs no inventory and swallowing waits for the animation and server receipt',async()=>{
 const f=fixture();await f.run.collect();assert.equal(f.calls.length,1);assert.equal(f.consumed,0);f.run.use();f.run.step(.64);assert.equal(f.calls.length,1);f.run.step(.02);assert.equal(f.calls.length,2);assert.equal(f.consumed,0);assert.equal(f.run.animation,1);
 f.confirm();await tick();assert.equal(f.consumed,1);assert.equal(f.run.unlimitedAmmo,true);f.run.step(.5);assert.equal(f.run.busy,false);f.run.step(31);assert.equal(f.run.unlimitedAmmo,false);
});
test('the collector exposes a physical dispense lifecycle before a held pill is shown',async()=>{
 const f=fixture();const pending=f.run.collect();f.run.step(.2);assert.equal(f.run.state.dispensing,true);assert.ok(f.run.dispenseAnimation>0,'cabinet can animate while its signed draw is pending');
 await pending;f.run.step(.2);assert.equal(f.run.state.held,'free-fire');assert.ok(f.run.dispenseAnimation>.78,'confirmed pill travels into the pickup tray');
});
test('uncertain network outcome keeps the same offer for retry, never grants an unconfirmed effect',async()=>{
 const f=fixture({fail:true});await f.run.collect();f.run.use();f.run.step(.7);await tick();f.run.step(.6);assert.equal(f.consumed,0);assert.equal(f.run.state.held,'free-fire');
 f.retry();f.run.use();f.run.step(.7);f.confirm();await tick();assert.equal(f.consumed,1);assert.equal(f.calls[1].input.offer_id,f.calls[2].input.offer_id);
});
test('leaving before the swallow point cannot consume; late confirmations never run effects after exit',async()=>{
 const a=fixture();await a.run.collect();a.run.use();a.run.dispose();a.run.step(2);assert.equal(a.calls.length,1);
 const b=fixture();await b.run.collect();b.run.use();b.run.step(.7);b.run.dispose();b.confirm();await tick();assert.equal(b.consumed,0);
});
test('downing before hand reaches mouth cancels without spending the held pill',async()=>{
 let alive=true,calls=0;const matchId=crypto.randomUUID();const p=createPillRun({matchId,canSwallow:()=>alive,api:async()=>{calls++;return {match_id:matchId,offer_id:crypto.randomUUID(),pill:'free-fire'};}});
 await p.collect();p.use();alive=false;p.step(1);assert.equal(calls,1);assert.equal(p.state.held,'free-fire');assert.equal(p.busy,false);
});
test('Overtime only doubles this player’s zombie points, never COiNS or team awards',()=>{
 const e=createKinoEconomy({start:500});e.setPillScalar(2);e.add(50,'zombie_kill');e.add(10,'zombie_damage');e.add(400,'nuke_powerup');assert.equal(e.points,1020);e.setPillScalar(1);e.add(50,'zombie_kill');assert.equal(e.points,1070);
});
const clearTrace=r=>r.start[2]===32?{fraction:1}:{fraction:24/88,normal:[0,0,1]};
test('cabinet only places on reachable level floor; it exposes collection, never a charge',()=>{
 const spawn={origin:[0,0,0],angles:[0,0,0]};assert.ok(dispenserPlacement(spawn,clearTrace));assert.equal(dispenserPlacement(spawn,()=>({startSolid:true,fraction:0})),null);
 const scene=new THREE.Scene();let collected=0;const run={available:true,collect:()=>collected++,state:{held:null},color:'#aabbcc'};
 const cabinet=createPillDispenser({THREE,scene,spawn,trace:clearTrace,run});assert.equal(scene.children.length,1);assert.match(cabinet.interactable.hint(),/Draw a random owned PiLL/);cabinet.interactable.use();assert.equal(collected,1);cabinet.update();cabinet.dispose();assert.equal(scene.children.length,0);
});
test('cabinet collision blocks movement and shots, then disappears on disposal',()=>{
 const clip=createEntityCollision({traceWorld:()=>({fraction:1,startSolid:false,allSolid:false,normal:[0,0,1]}),traceModel:()=>({fraction:1})});
 clip.addBox('cabinet',{mins:[20,-10,0],maxs:[40,10,55]});const shot={start:[0,0,30],end:[100,0,30],mask:1};
 const hit=clip.trace(shot);assert.ok(hit.fraction>.19&&hit.fraction<.21);assert.deepEqual(hit.normal,[-1,0,0]);assert.equal(hit.entity,'cabinet');
 const swept=clip.trace({...shot,mins:[-15,-15,0],maxs:[15,15,50]});assert.ok(swept.fraction<.06);
 assert.equal(clip.trace({...shot,mask:2}).fraction,1);assert.equal(clip.trace({start:[30,0,20],end:[31,0,20],mask:1}).allSolid,true);
 clip.remove('cabinet');assert.equal(clip.trace(shot).fraction,1);
});
test('open palm uses original left-hand surfaces and a stable wrist basis',()=>{
 const resources=[],palm=createPillPalm(THREE,resources),bundle={bones:['j_wrist_le','j_mid_le_1','j_thumb_le_1'],bind:[[0,0,0,1,0,0,0],[0,0,0,1,2,0,0],[0,0,0,1,1,1,0]]};
 appendPillPalm({THREE,group:palm.root,bundle,maps:new Map(),resources,parts:[{part:'skin',positions:[0,0,0,2,0,0,1,1,0],normals:[0,0,1,0,0,1,0,0,1],uvs:[0,0,1,0,0,1],skinIndex:[0,0,0,0,1,0,0,0,2,0,0,0],skinWeight:[1,0,0,0,1,0,0,0,1,0,0,0]}]});
 assert.equal(palm.root.children.length,2);for(const n of palm.root.children[1].geometry.attributes.position.array)assert.ok(Number.isFinite(n));palm.update(.5,'#ff0000');assert.equal(palm.root.visible,true);palm.update(0,'#ffffff');assert.equal(palm.root.visible,false);for(const r of resources)r.dispose();
});
test('shop displays the complete random collection without a manual loadout; escapes server errors',()=>{
 const html=pillsMarkup({data:{balance:5000,catalog:PILLS.map(p=>({...p,quantity:1}))},message:'<script>'});
 assert.equal((html.match(/data-pill-slot=/g)||[]).length,0);assert.match(html,/1,000 COiNS/);assert.match(html,new RegExp(`1 in ${PILLS.length}`));assert.match(html,/random from PiLL types you currently own/);assert.match(html,/Perkaholic/);assert.match(html,/Tactical Diffusion/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
 assert.doesNotMatch(html,/assisted|don’t set records/);assert.match(html,/PiLLS POPPED: —/);
});
test('charged PiLLs remain locally usable after their single server-confirmed swallow',async()=>{
 const matchId=crypto.randomUUID(),offer_id=crypto.randomUUID(),effects=[];let consumed=0;
 const run=createPillRun({matchId,consume:()=>consumed++,onEffect:(kind,data)=>effects.push({kind,data}),api:async action=>action==='draw'?{match_id:matchId,offer_id,pill:'anywhere-but-here'}:{offer_id,pill:'anywhere-but-here',consumed:true}});
 await run.collect();run.use();run.step(.7);await tick();run.step(.5);assert.equal(consumed,1);assert.equal(run.state.charges,1);assert.equal(effects.filter(x=>x.kind==='teleport').length,1);
 assert.equal(run.use(),true);assert.equal(run.state.charges,0);assert.equal(effects.filter(x=>x.kind==='teleport').length,2);
});
test('round and score PiLL effects are event driven rather than free browser grants',async()=>{
 const matchId=crypto.randomUUID(),offer_id=crypto.randomUUID(),effects=[];
 const run=createPillRun({matchId,onEffect:(kind,data)=>effects.push({kind,data}),api:async action=>action==='draw'?{match_id:matchId,offer_id,pill:'alchemical-antithesis'}:{offer_id,pill:'alchemical-antithesis',consumed:true}});
 await run.collect();run.use();run.step(.7);await tick();assert.equal(run.trigger('points',{amount:29}),true);assert.equal(effects.find(x=>x.kind==='reserveAmmo')?.data.amount,2);run.step(61);assert.equal(run.state.active,null);
});
test('confirmed pill use counts as core gameplay and remains record-eligible on both maps',async()=>{
 for(const map of ['Kino','Asylum']){
  const recorder=createMatchRecorder({mode:'zombies',map}),matchId=crypto.randomUUID(),offer_id=crypto.randomUUID();
  const run=createPillRun({matchId,consume:()=>recorder.activity('pillsPopped'),api:async action=>action==='draw'?{match_id:matchId,offer_id,pill:'free-fire'}:{offer_id,pill:'free-fire',consumed:true}});
  await run.collect();run.use();run.step(.7);await tick();
  for(let i=0;i<110;i++)recorder.tick(.1);recorder.round(3);
  const result=recorder.finish(),saved=settleMatch(null,result).profile;
  assert.equal(result.assisted,false);assert.equal(result.activities.pillsPopped,1);assert.equal(saved.zombieRecords[0].rounds,3);assert.equal(saved.stats.pillsPopped,1);
  const source=await readFile(new URL(`../web/game/${map==='Kino'?'kino':'asylum'}-adapter.mjs`,import.meta.url),'utf8');
  assert.match(source,/consume:p=>\{recorder\?\.activity\('pillsPopped'\)/);assert.doesNotMatch(source,/consume:p=>\{recorder\?\.assist/);
 }
});
test('account counter distinguishes zero from unavailable and never trusts malformed totals',()=>{
 assert.equal(pillsPoppedText(0),'0');assert.equal(pillsPoppedText(1234),'1,234');
 for(const value of [null,undefined,NaN,Infinity,-1,'12','<img>'])assert.equal(pillsPoppedText(value),'—');
 assert.match(pillsMarkup({data:{balance:0,pills_popped:23}}),/PiLLS POPPED: 23/);
});
test('pill proxy derives identity from verified session and forwards only explicitly allowed fields',async()=>{
 const linkId=crypto.randomUUID(),calls=[];const api=createOmertaIntegration({origin:'https://omerta.example',apiKey:'server-only-secret-with-enough-length',fetchImpl:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({catalog:[]})};}});
 await assert.rejects(api.pills({linkId,verified:false},'roll',{request_id:crypto.randomUUID()}),/Sign in/);
 await api.pills({linkId,verified:true},'roll',{link_id:crypto.randomUUID(),account_id:'attacker',price:0,pill:'forged',request_id:'request'});
 const body=JSON.parse(calls[0].options.body);assert.deepEqual(body,{link_id:linkId,request_id:'request'});assert.equal(calls[0].options.headers['X-CodCity-Key'],'server-only-secret-with-enough-length');
});
