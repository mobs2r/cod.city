import test from 'node:test';
import assert from 'node:assert/strict';
import {createInventory,AUG_PRIMARY,AUG_MASTERKEY} from '../web/game/kino-weapon.mjs';
import {createWallBuys,createOffhand} from '../web/game/kino-buyables.mjs';
import {createKinoEconomy} from '../web/game/kino-economy.mjs';
import {createGrenadeActions} from '../web/game/kino-grenades.mjs';
import {createPackAPunch} from '../web/game/kino-pap.mjs';
import {createMysteryBox} from '../web/game/kino-box.mjs';
import {FPSInput,readFPSGamepad} from '../web/game/fps-input.mjs';
const weapon={clipSize:6,startRounds:30,maxRounds:60,fireTime:100,damage:40,raiseTime:10,dropTime:10,reloadTime:100,fireType:1,shotCount:1};
const stats=Object.fromEntries(['m1911_zm','a','b','c','d','e',AUG_PRIMARY,AUG_MASTERKEY].map(n=>[n,{...weapon,...(n===AUG_MASTERKEY?{shotCount:8}: {})}]));
stats.frag_grenade_zm={...weapon,clipSize:4,startAmmo:4,maxAmmo:4,fuseTime:300,holdFireTime:10,fireDelay:10};
stats.zombie_knuckle_crack={...weapon,firstRaiseTime:10};
const player={position:[0,0,0],velocity:[0,0,0],eyeHeight:60,sprint:false,dive:'none'};
const packet={yaw:0,pitch:0,pressed:{}};
const settle=inv=>{for(let i=0;i<6;i++)inv.step(packet,.01,player);};
const heldFrag={name:'frag_grenade_zm',phase:'hold',released:false};
function fixture(wiiCarry=true){const inventory=createInventory({stats,wiiCarry,trace:()=>({fraction:1})});inventory.give('a');inventory.give('b');settle(inventory);return {inventory,economy:createKinoEconomy({start:5000}),offhand:createOffhand(stats)};}
const wall = name=>createWallBuys({weapons:{},wallBuys:[{weapon:name,origin:[0,0,0],cost:500,ammoCost:250}]})[0];
test('ordinary wall buys replace held weapon; cooked frag repeats append without ammo duplication',()=>{
 const ctx=fixture();wall('c').use(ctx);assert.deepEqual(ctx.inventory.state.slots,['a','c']);
 ctx.grenade=heldFrag;assert.equal(wall('d').use(ctx).carry,'cooked-frag');assert.equal(wall('e').use(ctx).carry,'cooked-frag');
 assert.deepEqual(ctx.inventory.state.slots,['a','c','d','e']);assert.equal(ctx.economy.points,3500);
 const count=ctx.inventory.weapons.length;wall('d').use(ctx);assert.equal(ctx.inventory.weapons.length,count);
 for(const name of ctx.inventory.state.slots){assert.equal(ctx.inventory.switchTo(name)||ctx.inventory.current.name===name,true);settle(ctx.inventory);assert.equal(ctx.inventory.current.name,name);}
 ctx.grenade=null;wall('b').use(ctx);assert.equal(ctx.inventory.weapons.length,4,'ordinary buys still replace at the expanded count');
});
test('no free gun on insufficient points, no trick from tactical, released frag, recovery or disabled map',()=>{
 for(const grenade of [null,{...heldFrag,name:'zombie_cymbal_monkey'},{...heldFrag,released:true},{...heldFrag,phase:'recover'}]){
  const ctx=fixture();ctx.grenade=grenade;assert.equal(wall('c').use(ctx).carry,undefined);assert.equal(ctx.inventory.weapons.length,2);
 }
 const ctx=fixture();ctx.grenade=heldFrag;ctx.economy.spend(5000);assert.equal(wall('c').use(ctx).bought,false);assert.deepEqual(ctx.inventory.state.slots,['a','b']);
 const disabled=fixture(false);disabled.grenade=heldFrag;wall('c').use(disabled);assert.equal(disabled.inventory.weapons.length,2);
});
test('grenade trick consumes a real frag and does not reset or defuse its fuse',()=>{
 const ctx=fixture(),thrown=[];ctx.offhand.giveStart('frag_grenade_zm');const before=ctx.offhand.all;
 const actions=createGrenadeActions({stats,offhand:ctx.offhand,onThrow:e=>thrown.push(e)});
 actions.step({...packet,throwLethal:true,pressed:{throwLethal:true}},.02,player);ctx.grenade=actions.state;
 assert.equal(wall('c').use(ctx).carry,'cooked-frag');
 for(let i=0;i<30;i++)actions.step({...packet,throwLethal:true},.02,player);
 assert.equal(thrown.length,1);assert.equal(thrown[0].inHand,true);assert.notDeepEqual(ctx.offhand.all,before);
});
test('PaP AUG gives an actual separate-ammo Masterkey; swapping it sacrifices only the attachment',()=>{
 const ctx=fixture();ctx.inventory.give(AUG_PRIMARY);settle(ctx.inventory);assert.equal(ctx.inventory.weapons.length,2);
 assert.equal(ctx.inventory.toggleUnderbarrel(),true);settle(ctx.inventory);assert.equal(ctx.inventory.current.name,AUG_MASTERKEY);
 const shot=ctx.inventory.step({...packet,fire:true,pressed:{fire:true}},.01,player);assert.equal(shot.fireAccepted,true);assert.equal(ctx.inventory.current.clip,5);
 assert.equal(wall('c').use(ctx).carry,'masterkey-swap');assert.deepEqual(ctx.inventory.state.slots,['a',AUG_PRIMARY,'c']);
 ctx.inventory.switchTo(AUG_PRIMARY);settle(ctx.inventory);assert.equal(ctx.inventory.current.clip,6,'primary ammo remains untouched');assert.equal(ctx.inventory.toggleUnderbarrel(),false,'traded attachment does not respawn');
});
test('failed purchase keeps Masterkey; switching and down/revive preserve extended weapons and attachment ammo',()=>{
 const ctx=fixture();ctx.inventory.give(AUG_PRIMARY);settle(ctx.inventory);ctx.inventory.toggleUnderbarrel();settle(ctx.inventory);
 ctx.economy.spend(5000);assert.equal(wall('c').use(ctx).bought,false);assert.equal(ctx.inventory.underbarrel.active,true);
 ctx.inventory.acquire('c',{grenade:heldFrag});ctx.inventory.lastStand();assert.deepEqual(ctx.inventory.state.slots,['m1911_zm']);ctx.inventory.endLastStand();assert.equal(ctx.inventory.weapons.length,3);
});
test('PaP return preserves a three-plus-weapon loadout without deleting an unrelated gun',()=>{
 const ctx=fixture();ctx.inventory.acquire('c',{grenade:heldFrag});settle(ctx.inventory);
 const map={weapons:{c:{upgrade:AUG_PRIMARY}},packAPunch:{origin:[0,0,0],cost:5000,timeout:15,machine:{origin:[0,0,0],angles:[0,0,0]}}};
 const pap=createPackAPunch({map,stats,power:{packAPunchOn:true}});assert.equal(pap.interactable.use(ctx).bought,true);pap.step(4.4);settle(ctx.inventory);assert.equal(pap.interactable.use(ctx).bought,true);
 assert.deepEqual(ctx.inventory.state.slots,['a','b',AUG_PRIMARY]);settle(ctx.inventory);assert.equal(ctx.inventory.toggleUnderbarrel(),true);
});
test('Mystery Box checks the held item at collection, not when buying the spin',()=>{
 const ctx=fixture(),piece={origin:[0,0,0],angles:[0,0,0]},map={weapons:{c:{inBox:true}},box:{randomStart:false},chests:[{name:'one',origin:[0,0,0],cost:950,lid:piece,box:piece,org:piece,rubble:[]}]};
 const box=createMysteryBox({map,random:()=>.5}),buy=box.interactables[0];assert.equal(buy.use(ctx).kind,'box');
 for(let i=0;i<360;i++)box.step(1/60,ctx);ctx.grenade=heldFrag;
 const result=buy.use(ctx);assert.equal(result.kind,'box-weapon');assert.equal(result.carry,'cooked-frag');assert.equal(ctx.inventory.weapons.length,3);assert.equal(ctx.economy.points,4050);
});
test('Masterkey controls have independent PC, pad and Wii edges; never steal ordinary weapon switch',()=>{
 const input=new FPSInput();input.active=true;input.keys.add('Digit3');assert.equal(input.sample(.016).pressed.underbarrel,true);assert.equal(input.sample(.016).pressed.underbarrel,false);
 const pad={mapping:'standard',axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false}))};pad.buttons[15].pressed=true;assert.equal(readFPSGamepad(pad).underbarrel,true);
 input.keys.clear();input.sample(.016);const state={connected:true,buttons:{one:true,right:true}};input.setWiimote({state});const action=input.sample(.016);assert.equal(action.pressed.underbarrel,true);assert.equal(action.switchWeapon,false);
 state.buttons.one=false;assert.equal(input.sample(.016).switchWeapon,false);state.buttons.right=false;input.sample(.016);state.buttons.right=true;assert.equal(input.sample(.016).switchWeapon,true);
});
