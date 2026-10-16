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
