import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
test('multiplayer menu constructs default adapter without passing null options',async()=>{
  const source=await readFile(new URL('../web/app.mjs',import.meta.url),'utf8');let calls=0;
  const context=vm.createContext({createMpAdapter:({mode='multiplayer'}={})=>{calls++;return {mode};},createCampaignAdapter:()=>({}),matchNet:()=>null,selectedMap:()=>null});
  vm.runInContext(source.slice(source.indexOf('const ADAPTERS ='),source.indexOf('const gamesOpen =')),context);
  assert.equal(context.adapterFor('multiplayer').mode,'multiplayer');assert.equal(context.adapterFor('multiplayer').mode,'multiplayer');assert.equal(calls,1);
  assert.equal(context.adapterFor('multiplayer',true).mode,'multiplayer');assert.equal(calls,2);
  assert.equal(context.adapterFor('survival').mode,'survival');
});

test('front tiles route by identity, including moved tiles and special menus', async()=>{
  const source=await readFile(new URL('../web/app.mjs',import.meta.url),'utf8');
  const ids=['multiplayer','zombies','survival','coop'];
  // Deliberately different from MODES and the initial shelf ordering.
  const channels=['coop','customize','survival','director','zombies','multiplayer'];
  const calls=[], state={};let locked=false;
  const context=vm.createContext({HOME_CHANNELS:channels.map(id=>({id})),MODES:ids.map(id=>({id})),state,
    $:()=>({querySelector:selector=>selector}), clickSound(){},
    modeOpen:()=>!locked, openCustomize:()=>calls.push('customize'),openProfile:()=>calls.push('signin'),
    renderModeView:()=>calls.push('render'),showDialog:(_,trigger)=>calls.push(trigger),focusCodMenu:()=>{},
  });
  vm.runInContext(source.slice(source.indexOf('function openMode(index)'),source.indexOf('const MATCHMAKING_PLAYLISTS')),context);
  for(const id of ids){
    calls.length=0;context.openMode(channels.indexOf(id));
    assert.equal(state.selected,ids.indexOf(id));assert.equal(state.modePage,'preview');
    assert.deepEqual(calls,['render',`[data-mode="${id}"]`]);
  }
  calls.length=0;context.openMode(channels.indexOf('director'));
  assert.equal(state.modePage,'reserved');assert.deepEqual(calls,['render','[data-mode="director"]']);
  calls.length=0;context.openMode(channels.indexOf('customize'));assert.deepEqual(calls,['customize']);
  calls.length=0;locked=true;context.openMode(channels.indexOf('multiplayer'));assert.deepEqual(calls,['signin']);
  calls.length=0;context.openMode(-1);context.openMode(99);assert.deepEqual(calls,[]);
});
