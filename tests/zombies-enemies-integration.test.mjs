import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createAI,loadAIData} from '../web/game/ai/zombies-ai.mjs';
test('native Nova crawlers release gas for energy/splash kills and dogs have their own death effect exactly once',{timeout:60000},async context=>{
  const base=process.env.CODCITY_TEST_ASSETS;if(!base)return context.skip('Set CODCITY_TEST_ASSETS to the prepared original game data.');
  const pack=JSON.parse(await readFile(`${base}/playable-pack/cod-city-pack.json`)),routes=new Map(pack.files.map(f=>[f.route,f]));
  const fetcher=async route=>{const f=routes.get(route);return f?new Response(await readFile(`${base}/playable-pack/${f.path}`)):new Response('',{status:404});};
  const aiData=await loadAIData(fetcher),map=await(await fetcher('/build/kino-map.json')).json(),paths=await(await fetcher('/build/kino-paths.json')).json(),events=[];
  const position=aiData.sources.spawners?.[0]?.origin??[-101,-1256,108];
  const ai=await createAI({map,paths,aiData,player:{state:()=>({position,health:100,downed:false}),damage:()=>({health:100,downed:false})},economy:{add(){}},emit:(e,d)=>events.push({e,...d}),on(){},random:()=>.4},{startDelay:10000});context.after(()=>ai.dispose());
  assert.ok(aiData.quadMotion,'original Nova motion available');assert.ok(aiData.dogMotion,'original dog motion available');
  const quad=ai.spawnActor({type:'quad',origin:position.map((n,i)=>n+(i===0?100:0)),health:100});
  ai.damageActor(quad,{amount:10000,weapon:'ray_gun_zm',mod:'MOD_PROJECTILE_SPLASH'});ai.damageActor(quad,{amount:10000,mod:'MOD_RIFLE_BULLET'});
  assert.equal(events.filter(e=>e.e==='quad_explode').length,1);assert.equal(events.find(e=>e.e==='enemy_death').kind,'quad');
  const dog=ai.spawnActor({type:'dog',origin:position.map((n,i)=>n+(i===0?500:0)),health:100});ai.damageActor(dog,{amount:10000,mod:'MOD_RIFLE_BULLET'});ai.damageActor(dog,{amount:10000,mod:'MOD_RIFLE_BULLET'});
  assert.equal(events.filter(e=>e.e==='dog_explode').length,1);assert.ok(events.some(e=>e.e==='enemy_death'&&e.kind==='dog'));
});
