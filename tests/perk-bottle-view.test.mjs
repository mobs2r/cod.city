import test from 'node:test';
import assert from 'node:assert/strict';
import {createPerkBottleView,PERK_BOTTLES,perkDrinkPacket} from '../web/game/perk-bottle-view.mjs';
import {createInventory} from '../web/game/kino-weapon.mjs';
import {createPerks} from '../web/game/kino-perks.mjs';
import {createKinoEconomy} from '../web/game/kino-economy.mjs';
import {handViewOrigin} from '../web/game/viewmodel-hands.mjs';
import {VIEWMODEL_OFFSET} from '../web/game/kino-renderer.mjs';
const PLAYER={position:[0,0,0],eyeHeight:60,stance:'stand',sprint:false,dive:'none'};
const GUN={clipSize:8,fireTime:100,damage:20,startRounds:32,maxRounds:80,raiseTime:300,firstRaiseTime:300,dropTime:200,reloadTime:1000,reloadEmptyTime:1200};
const STATS={m1911_zm:GUN,mp5k_zm:{...GUN,clipSize:30},...Object.fromEntries(PERK_BOTTLES.map(id=>[id,{firstRaiseTime:2800,raiseTime:2100,dropTime:900}]))};
function setup({ready=true,stats=STATS}={}){
 const inventory=createInventory({stats,trace:()=>({fraction:1})});inventory.give('m1911_zm');
 const economy=createKinoEconomy({start:10000}),perks=createPerks({map:{perks:[{perk:'specialty_quickrevive',origin:[0,0,40],machine:{origin:[0,0,0],angles:[0,0,0]}}]},stats,power:{on:true,perkOn:()=>true},bottleReady:()=>ready});
 const ctx={inventory,economy};const tick=s=>{for(let t=0;t<s;t+=1/60){inventory.step({pressed:{}},1/60,PLAYER);perks.step(1/60,ctx);}};tick(.5);return {inventory,economy,perks,ctx,tick,buy:()=>perks.interactables[0].use(ctx)};
}
test('native bottle occupies presentation only: lower gun, drink, restore same gun and ammo',()=>{
 const f=setup();f.inventory.give('mp5k_zm');f.tick(.5);f.inventory.step({fire:true,pressed:{fire:true}},.01,PLAYER);const before=f.inventory.weapons;
 assert.equal(f.buy().bought,true);assert.equal(f.inventory.bottle,null);assert.equal(f.inventory.state.phase,'dropping-to-drink');f.tick(.25);
 assert.equal(f.inventory.state.weapon,null);assert.equal(f.inventory.bottle.weapon,'zombie_perk_bottle_revive');assert.equal(f.inventory.bottle.duration,2.8);assert.ok(f.inventory.bottle.elapsed>0);assert.deepEqual(f.inventory.weapons,before);
 f.inventory.step({fire:true,pressed:{fire:true,reload:true,switchWeapon:true}},.01,PLAYER);assert.deepEqual(f.inventory.weapons,before);
 f.tick(3.3);assert.equal(f.inventory.bottle,null);assert.equal(f.inventory.state.weapon,'mp5k_zm');assert.equal(f.inventory.state.phase,'ready');assert.deepEqual(f.inventory.weapons,before);assert.equal(f.perks.has('specialty_quickrevive'),true);
});
test('missing bottle assets or timing never charge points or start a blank drink',()=>{
 const cold=setup({ready:false});assert.equal(cold.buy().reason,'bottle_loading');assert.equal(cold.economy.points,10000);assert.equal(cold.inventory.drinking,false);
 const missing=setup({stats:{m1911_zm:GUN}});assert.equal(missing.buy().reason,'unavailable');assert.equal(missing.economy.points,10000);
});
test('downing cancels native bottle immediately; no late perk, no lost gun, no replay after revival',()=>{
 const f=setup();f.buy();f.tick(.4);assert.ok(f.inventory.bottle);f.perks.playerDowned(f.ctx);assert.equal(f.inventory.bottle,null);assert.equal(f.inventory.drinking,false);f.tick(4);assert.deepEqual(f.perks.owned,[]);assert.equal(f.inventory.state.weapon,'m1911_zm');
});
test('Pack-a-Punch occupation is never misidentified as a perk bottle',()=>{
 const f=setup();f.inventory.occupy(2);assert.equal(f.inventory.bottle,null);assert.equal(f.inventory.cancelDrink(),false);f.tick(3);assert.equal(f.inventory.state.weapon,'m1911_zm');
});
function viewFixture({missingHands=false,fail=false}={}){
 const plays=[],updates=[],sounds=[],warmed=[];let loads=0,time=0,stops=0;
 const entry={id:PERK_BOTTLES[0],hands:missingHands?null:{},rig:{root:{visible:true},applyPose:pose=>updates.push(pose)},motion:{pack:{clips:[{notifies:[{name:'sndnt#evt_perk_bottle_open'},{name:'sndnt#evt_perk_swallow'}]}]}},viewmodel:{supports:()=>true,play:(...args)=>plays.push(args),update:dt=>({pose:[dt],events:dt?[{name:'sndnt#evt_perk_swallow'}]:[]})}};
 const view=createPerkBottleView({library:{load:async()=>{loads++;if(fail)throw Error('missing');return entry;}},now:()=>time,sound:alias=>sounds.push(alias),warmSounds:list=>warmed.push(...list),stopSounds:()=>stops++});
 return {view,entry,plays,updates,sounds,warmed,get loads(){return loads;},get stops(){return stops;},advance:()=>time+=2100};
}
test('warm shares the native cache; play follows inventory clock and emits the original sound notifies',async()=>{
 const f=viewFixture();await Promise.all([f.view.warm(PERK_BOTTLES[0]),f.view.warm(PERK_BOTTLES[0])]);assert.equal(f.loads,1);assert.ok(f.view.ready(PERK_BOTTLES[0]));assert.deepEqual(f.warmed,['evt_perk_bottle_open','evt_perk_swallow']);
 const bottle={weapon:PERK_BOTTLES[0],duration:2.8,elapsed:.25};assert.equal(f.view.step(bottle),f.entry);assert.equal(f.plays[0][0],'first_raise');assert.deepEqual(f.plays[0][1],{duration:2.8});assert.equal(f.entry.viewmodel.ads,false);assert.deepEqual(f.sounds,['evt_perk_swallow']);
 f.view.step(bottle);assert.equal(f.plays.length,1);assert.equal(f.sounds.length,1,'same simulation frame must not repeat sound markers');f.view.step({...bottle,elapsed:.5});assert.equal(f.plays.length,1);assert.equal(f.updates.at(-1)[0],.25);
 f.view.step(null);f.view.step(bottle);assert.equal(f.plays.length,2,'later purchase starts from the beginning');f.view.cancel();assert.equal(f.entry.rig.root.visible,false);assert.equal(f.stops,1);
});
test('failed/missing hand assets are not ready and retries are bounded; exit cannot resurrect presentation',async()=>{
 for(const options of [{fail:true},{missingHands:true}]){const f=viewFixture(options);assert.equal(await f.view.warm(PERK_BOTTLES[0]),null);assert.equal(f.view.ready(PERK_BOTTLES[0]),false);await f.view.warm(PERK_BOTTLES[0]);assert.equal(f.loads,1);f.advance();await f.view.warm(PERK_BOTTLES[0]);assert.equal(f.loads,2);f.view.dispose();assert.equal(await f.view.warm(PERK_BOTTLES[0]),null);assert.equal(f.view.step({weapon:PERK_BOTTLES[0],duration:2.8,elapsed:1}),null);}
});
test('soda uses native camera framing without moving the bottle above the head; guns keep prior framing',()=>{
 assert.deepEqual(handViewOrigin('zombie_perk_bottle_revive',[-.5,-14.6,-21.3],0),VIEWMODEL_OFFSET.map(n=>-n));
 assert.deepEqual(handViewOrigin('m1911_zm',[12,3,-5],0),[-12,-3,5]);assert.deepEqual(handViewOrigin('m1911_zm',[12,3,-5],1),VIEWMODEL_OFFSET.map(n=>-n));
});
test('drinking blocks aim, sprint, diving, firing and switching, without blocking ordinary movement',()=>{
 const p=perkDrinkPacket({moveX:.5,moveY:1,sprint:true,diveRequested:true,ads:true,fire:true,reload:true,melee:true,switchWeapon:true,pressed:{fire:true,usePill:true}}, {...PLAYER,stance:'prone'});
 assert.equal(p.moveX,.5);assert.equal(p.moveY,1);assert.equal(p.stance,'crouch');for(const key of ['fire','sprint','ads','diveRequested','reload','melee','switchWeapon'])assert.equal(p[key],false);assert.equal(p.pressed.usePill,false);
});
