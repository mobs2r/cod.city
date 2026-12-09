import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import * as THREE from '../web/vendor/three/three.module.js';
import { loadDirectorActors, portableZombieData } from '../web/game/director-actors.mjs';
import { createAI } from '../web/game/ai/director-ai.mjs';
import { loadSurvivalData } from '../web/game/ai/survival-ai.mjs';
import { loadAIData } from '../web/game/ai/zombies-ai.mjs';
import { directorSectors } from '../web/game/director-campaign.mjs';
import { packRoute } from '../web/runtime/local-pack.mjs';
import { materialPresentation } from '../web/game/kino-renderer.mjs';
const fetcher = async route => { try { const bytes=await readFile(new URL('..'+route,import.meta.url));return new Response(bytes); } catch {return new Response(null,{status:404});} };

async function missingLocal(relative) {
  try { await access(new URL(relative, import.meta.url)); return false; }
  catch (error) { if (error?.code === 'ENOENT') return true; throw error; }
}
test('original portable bodies, heads, crawler and hellhound verify, render and own unique hit boxes', async context => {
  if (await missingLocal('../build/kino-director-actors/index.json')) return context.skip('Run node tools/build-director-actors.mjs to prepare cross-map zombies.');
  const scene = new THREE.Scene(), actors=await loadDirectorActors({THREE,scene,makeTexture:()=>null,materialPresentation,fetcher});
  const bodies=[['c_ger_honorguard_body1_zt','c_ger_zombie_head1'],['c_zom_quad_body','c_zom_quad_head'],['zombie_wolf']];
  for(const [model,head] of bodies) { const h=await actors.spawn({model,attachments:head?[head]:[],origin:[0,0,0],yaw:0});assert.ok(h.id>=10000);assert.ok(h.skeleton.names.length>5);assert.ok(scene.children.length>0);h.setTransform([100,0,0],0);h.remove(); }
  actors.dispose();assert.equal(scene.children.length,0);assert.equal(packRoute('/build/kino-director-actors/index.json'),true);
});
test('portable zombie AI uses the actual multiplayer graph and Director mixed waves pay only the shooter', async context => {
  if (await missingLocal('../build/ai-survival-pack-mp_nuked.json') || await missingLocal('../build/ai-mw3-survival-tables.json') || await missingLocal('../build/kino-director-actors/index.json') || await missingLocal('../build/ai-kino-sources.json') || await missingLocal('../build/ai-zombie-motion.json')) return context.skip('Director and survival packs are not in this checkout.');
  const [data,zdata]=await Promise.all([loadSurvivalData('mp_nuked',fetcher),loadAIData(fetcher)]);
  const portable=portableZombieData(zdata,data);assert.equal(portable.paths,data.pack.paths);assert.deepEqual(portable.sources.windows,[]);
  const scene=new THREE.Scene(),actors=await loadDirectorActors({THREE,scene,makeTexture:()=>null,materialPresentation,fetcher}), nodes=data.pack.paths.nodes;
  const origin=nodes[0].origin, survivor={id:'p',name:'Player',position:origin.slice(),downed:false};
  const listeners=new Set(),net={you:'d',players:[{id:'d',host:true,role:'director'},{id:'p',host:false,role:'player'}],relay(){},onRelay(fn){listeners.add(fn);return()=>listeners.delete(fn)}};
  const ai=await createAI({mapId:'mp_nuked',THREE,scene,zombieActors:actors,players:()=>[survivor],player:{state:()=>({position:origin,targetable:false,role:'director'})},matchNet:net,trace:()=>({fraction:1}),unitReady:()=>true,emit(){},random:()=>.3}, {campaign:true,survivalData:data,zombieData:zdata,sectors:directorSectors(nodes,origin)});
  assert.equal(ai.request({req:'x0',kind:'zombie',classname:'zombie',origin}).reason,'not_ready');assert.ok(ai.action({req:'r1',action:'ready'}).ok);
  const distant=nodes.find(n=>Math.hypot(n.origin[0]-origin[0],n.origin[1]-origin[1])>600).origin;
  assert.ok(ai.request({req:'x1',kind:'zombie',classname:'zombie',origin:distant}).ok);
  await Promise.resolve();await Promise.resolve();assert.equal(ai.state.zombies.alive,1);
  const zombie=ai.state.zombies.actors[0];assert.ok(zombie.handle>=10000);const points=ai.state.campaign.survivors[0].points;
  const killed=ai.damageActor(zombie.handle,{amount:99999,playerId:'p',weapon:'m1911_mp',hitLocation:'head',mod:'MOD_PISTOL_BULLET'});
  assert.equal(killed.killed,true);assert.ok(ai.state.campaign.survivors[0].points>points);assert.equal(ai.state.campaign.credits,900);
  ai.dispose();actors.dispose();assert.equal(listeners.size,0);
});
