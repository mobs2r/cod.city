import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createWeaponProjectiles} from '../web/game/weapon-projectiles.mjs';
import {createInventory} from '../web/game/kino-weapon.mjs';
import {createPillRun,PILLS,pillsMarkup} from '../web/game/zombie-pills.mjs';
import {roundMarkup} from '../web/game/round-ticker.mjs';
import {viewmodelFov} from '../web/game/viewmodel-framing.mjs';
import {enemySound,POWERUP_ANNOUNCERS} from '../web/game/kino-sound-events.mjs';
import {menuCaps} from '../web/menu-case.mjs';
import {materialPresentation} from '../web/game/kino-renderer.mjs';
import {runtimeReleaseReady} from '../runtime/runtime-release.mjs';
const stats={weaponType:2,projectileSpeed:3200,damage:1000,explosionRadius:64,explosionInnerDamage:1500,explosionOuterDamage:300,clipSize:20,fireTime:330,maxRounds:160,startRounds:160,raiseTime:1,fireType:0};
test('Ray Gun launches a swept projectile, not an immediate rifle bullet',()=>{
  const shots=[];let traces=0;
  const inv=createInventory({stats:{ray_gun_zm:stats},trace:()=>{traces++;return {fraction:1};},onProjectile:p=>shots.push(p)});inv.give('ray_gun_zm');
  const player={position:[0,0,0],eyeHeight:60,dive:'none',sprint:false};inv.step({yaw:0,pitch:0,pressed:{}},.02,player);inv.step({yaw:0,pitch:0,fire:true,pressed:{fire:true}},.02,player);
  assert.equal(shots.length,1);assert.equal(traces,0);assert.equal(inv.takeHits().length,0);assert.equal(inv.state.clip,19);
  const impacts=[],moves=[],p=createWeaponProjectiles({trace:r=>({fraction:.5,normal:[-1,0,0],actor:{actorId:7}}),onImpact:i=>impacts.push(i),onMove:m=>moves.push(m)});
  p.launch(shots[0]);p.step(1/60);assert.equal(impacts.length,1);assert.equal(impacts[0].actor.actorId,7);assert.ok(impacts[0].distance>0);assert.equal(impacts[0].stats.explosionRadius,64);assert.equal(p.count,0);p.step(1/60);assert.equal(impacts.length,1);
});
test('projectiles stay bounded, expire and reject malformed launches',()=>{
  const p=createWeaponProjectiles({trace:()=>({fraction:1})});assert.equal(p.launch({weapon:'x',stats,origin:[0,0,0],dir:[2,0,0]}),false);
  for(let i=0;i<64;i++)assert.ok(p.launch({weapon:'x',stats,origin:[0,0,0],dir:[1,0,0]}));assert.equal(p.launch({weapon:'x',stats,origin:[0,0,0],dir:[1,0,0]}),false);
  for(let i=0;i<170;i++)p.step(1/60);assert.equal(p.count,0);
});
test('pills require collection and confirmed swallowing before an effect; expiry cleans up',async()=>{
  let used=0,swallows=0;const matchId=crypto.randomUUID(),offerId=crypto.randomUUID();
  const p=createPillRun({matchId,api:async(action)=>action==='draw'?{match_id:matchId,offer_id:offerId,pill:'free-fire'}:(swallows++,{offer_id:offerId,pill:'free-fire',consumed:true}),consume:()=>used++});
  assert.equal(p.use(),false);await p.collect();assert.equal(swallows,0);assert.equal(p.use(),true);assert.equal(p.use(),false);assert.equal(used,0);p.step(.65);await Promise.resolve();assert.equal(used,1);assert.equal(p.unlimitedAmmo,true);p.step(31);assert.equal(p.unlimitedAmmo,false);assert.equal(p.state.active,null);
  assert.equal(createPillRun().use(),false);const html=pillsMarkup({});assert.match(html,/1,000 COiNS/);assert.match(html,/random from PiLL types you currently own/);assert.doesNotMatch(html,/Free ·|Leave behind/);
});
test('menu house casing, round tallies, separate enemy cues and compact hip framing',()=>{
  assert.equal(menuCaps('Kino der Toten'),'KiNO DER TOTEN');assert.equal(menuCaps('Zombies Records'),'ZOMBiES RECORDS');
  assert.equal((roundMarkup(10).match(/class="slash"/g)??[]).length,2);assert.match(roundMarkup(21),/>21</);assert.doesNotMatch(roundMarkup('<svg>'),/<svg>/);
  assert.notEqual(enemySound('dog','death'),enemySound('zombie','death'));assert.notEqual(enemySound('quad','ambient'),enemySound('zombie','ambient'));assert.match(POWERUP_ANNOUNCERS.full_ammo,/ann_maxammo/);
  assert.ok(viewmodelFov('ray_gun_zm')>viewmodelFov('mp40_zm'));assert.equal(viewmodelFov('ray_gun_zm',1),65);
  assert.equal(materialPresentation('wc/sky_day',false).hidden,true);assert.notEqual(materialPresentation('w/eb_art_window_white_grimy',true).hidden,true);
  assert.equal(materialPresentation('w/global_black', false).hidden, true, 'Kino void-mask geometry must not occlude playable rooms');
});
test('game binds cue manifests and pill controls without changing account inventory',async()=>{
  const code=await readFile(new URL('../web/game/kino-adapter.mjs',import.meta.url),'utf8');assert.match(code,/onProjectile:/);assert.match(code,/explosionInnerDamage/);assert.match(code,/recorder\?\.assist/);assert.match(code,/data-pill/);
  const pills=await readFile(new URL('../web/game/zombie-pills.mjs',import.meta.url),'utf8');assert.doesNotMatch(pills,/fetch\(|localStorage|supabase|spend\(/);
});
test('Asylum cannot combine the new manifest with an older hosted runtime',()=>{
  const manifest={executable:{module:{route:'/module',sha256:'a'.repeat(64),bytes:12},wasm:{route:'/wasm',sha256:'b'.repeat(64),bytes:100}}};
  const entries=[{route:'/module',path:`data/${'a'.repeat(24)}.mjs`,bytes:12},{route:'/wasm',path:`data/${'b'.repeat(24)}.wasm`,bytes:100}];
  assert.equal(runtimeReleaseReady(manifest,entries),true);assert.equal(runtimeReleaseReady(manifest,[entries[0],{...entries[1],bytes:99}]),false);assert.equal(runtimeReleaseReady(manifest,[entries[0],{...entries[1],path:'data/old.wasm'}]),false);
});
