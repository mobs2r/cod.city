import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { validateNativeT4Manifest, loadNativeT4Session } from '../web/runtime/native-t4-session.mjs';
import { createAI, loadAIData } from '../web/game/ai/zombies-ai.mjs';
import { createBarriers } from '../web/game/kino-barriers.mjs';

const manifest=JSON.parse(await readFile(new URL('../build/native-t4mp-status.json',import.meta.url)));
test('Asylum verification explicitly accounts for its empty GX slot, never missing streams',()=>{
  const {record}=validateNativeT4Manifest(manifest,'mp_asylum','multiplayer');
  assert.equal(record.world.complete,true);assert.deepEqual(record.world.emptySurfaceIds,[1281]);assert.equal(record.world.pendingStreams,0);
  const broken=structuredClone(manifest);broken.maps.mp_asylum.world.complete=false;
  assert.throws(()=>validateNativeT4Manifest(broken,'mp_asylum','multiplayer'),/world descriptor/);
  broken.maps.mp_asylum.world.complete=true;broken.maps.mp_asylum.world.emptySurfaceIds=[-1];
  assert.throws(()=>validateNativeT4Manifest(broken,'mp_asylum','multiplayer'),/empty surface/);
});
test('Asylum reconstructs all drawable geometry, collision, entities and active zombie rounds', {timeout:180000}, async context=>{
  const base=process.env.CODCITY_TEST_ASSETS;
  if(!base)return context.skip('Set CODCITY_TEST_ASSETS to the prepared local runtime.');
  const pack=JSON.parse(await readFile(`${base}/playable-pack/cod-city-pack.json`));
  const routes=new Map(pack.files.map(f=>[f.route,f]));
  const runtime=process.env.CODCITY_TEST_T4MP_RUNTIME;
  const fetcher=async route=>{
    if(runtime&&route==='/api/slice/files/database-t4mp-subset-module')return new Response(await readFile(`${runtime}/database-t4mp-subset.mjs`));
    if(runtime&&route==='/api/slice/files/database-t4mp-subset-wasm')return new Response(await readFile(`${runtime}/database-t4mp-subset.wasm`));
    const f=routes.get(route);if(!f)return new Response('',{status:404});
    return new Response(await readFile(`${base}/playable-pack/${f.path}`));
  };
  const session=await loadNativeT4Session(manifest,'mp_asylum',{kind:'multiplayer',fetcher,importFactory:async()=>{
    return (await import(pathToFileURL(`${runtime??base+'/database-t4mp-subset-wasm'}/database-t4mp-subset.mjs`))).default;
  }});
  context.after(()=>session.dispose());
  const world=await session.loadWorld(), entities=await session.loadEntities();
  assert.equal(world.complete,true);assert.equal(world.surfaces.length,2085);assert.equal(world.pendingStreamIds.length,0);assert.deepEqual(world.emptySurfaceIds,[1281]);
  assert.equal(entities.entityCount,manifest.maps.mp_asylum.mapEnts.entities);
  const json=async name=>(await fetcher(`/build/ai-asylum-${name}.json`)).json();
  const [sources,blockers,paths,map,kino]=await Promise.all([json('sources'),json('blockers'),json('paths'),json('map'),loadAIData(fetcher)]);
  const spawn=sources.box.find(b=>b.start).origin, hit=session.trace({start:[spawn[0],spawn[1],spawn[2]+32],end:[spawn[0],spawn[1],spawn[2]-512],mins:[-15,-15,0],maxs:[15,15,70],mask:0x2810011});
  const diagnostic=hit.fraction===1 ? [[0,0],[350,-1710.5],[64,154],[1000,0],[0,1000]].map(([x,y])=>({x,y,hit:session.trace({start:[x,y,2000],end:[x,y,-4000],mask:0xffffffff})})) : [];
  assert.ok(hit.fraction<1 && !hit.allSolid,'start box has solid walkable ground: '+JSON.stringify({spawn,hit,diagnostic}));
  const barriers=createBarriers({windows:map.windows}), events=[];
  let seed=7;
  const ai=await createAI({paths,map,aiData:{sources,blockers,motion:kino.motion,dogMotion:kino.dogMotion,quadMotion:null},barriers:{windows:barriers.windows,tear:(i,n)=>barriers.tear(i,n)},zoneFlags:()=>new Set(),power:{on:false},
    player:{state:()=>({position:spawn,eyeHeight:60,health:100,maxHealth:100,downed:false}),damage:()=>({health:100,downed:false})},economy:{add(){}},emit:(event,p)=>events.push({event,...p}),on(){},random:()=>(seed=seed*16807%2147483647)/2147483647},{startDelay:.1});
  context.after(()=>ai.dispose());
  let spawned=0;
  for(let i=0;i<60*180 && ai.state.round<2;i++){
    barriers.step(1/60,{});ai.step(1/60);
    if(i%12===0)for(const actor of ai.state.actors)if(actor.state!=='dead'){
      spawned++;ai.damageActor(actor.id,{amount:1e7,hitLocation:'head',mod:'MOD_PISTOL_BULLET',weapon:'m1911_zm'});
    }
  }
  assert.ok(spawned>0,'zombies spawn');assert.ok(ai.state.round>=2,'round one completes and round two starts');
  assert.ok(events.some(e=>e.event==='round_end'&&e.round===1));
});
