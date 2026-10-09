import * as THREE from '../vendor/three/three.module.js';
import {loadNativeMpSession} from '../runtime/native-mp-session.mjs';
import {loadNativeKinoSession} from '../runtime/native-kino-session.mjs';
import {createKinoRenderer} from '../game/kino-renderer.mjs';
import {placeNativeSkybox,placeNativeStaticModels,placeNativeDecorations} from '../game/native-scene-props.mjs';
import {createRigLibrary} from '../game/kino-adapter.mjs';
import {chooseMpSpawn} from '../game/mp-adapter.mjs';
import {createEndScreen} from '../game/kino-end-screen.mjs';
import {loadCustomizationCatalog} from '../customization-preview.mjs';
import {normalizeCustomization} from '../customization.mjs';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('Local QA only');
const host=document.querySelector('#viewport'),canvas=document.querySelector('#world'),status=document.querySelector('#status'),report=document.querySelector('#diagnostic');
const catalog=await loadCustomizationCatalog();let session,renderer,library,screen,spawn,eye,gun,players,last=0,elapsed=0,loading=false;
const finishes=['camo_gold','red-tiger-pattern','pack-a-punch','blue-tiger-pattern'];
async function load(){
 if(loading)return;loading=true;screen?.dispose();screen=null;renderer?.dispose();renderer=null;await library?.dispose();session?.dispose();
 try{
 const map=document.querySelector('#map').value;status.textContent='Loading original '+map+'…';
 const manifest=await(await fetch(map==='mp_nuked'?'/api/native-mp':'/api/native-kino')).json();
 const options={onProgress:p=>status.textContent=map+' · '+p.stage};
 session=map==='mp_nuked'?await loadNativeMpSession(manifest,map,options):await loadNativeKinoSession(manifest,options);
 const world=await session.loadWorld(),entities=await session.loadEntities();spawn=map==='mp_nuked'?chooseMpSpawn(entities.spawns,{random:()=>0}):entities.spawns[0];
 const model=catalog.players.find(p=>p.id==='c_usa_cia_mp_body_standard')??catalog.players[0];
 players=Array.from({length:4},(_,i)=>({id:'sample-'+i,name:['GOLD / ARIAL','RED / GEORGIA','PaP / MONO','BLUE / IMPACT'][i],nameStyle:{color:['#ffd700','#ff4444','#ffffff','#111111'][i],font:['Arial','Georgia','Courier New','Impact'][i]},favoriteWeapon:'m1911_zm',appearance:normalizeCustomization({model:model.id,accessories:{helmet:i%2===0,gear:true},tint:['#365434','#4c6981','#6f4230',null][i],weaponSkins:{m1911_zm:finishes[i]},emblem:{layers:[{shape:'star',color:'#ffffff'}]}})}));
 library=createRigLibrary(THREE,players[0].appearance);gun=await library.load('m1911_zm');
 renderer=createKinoRenderer(THREE,canvas,{world,worldspawn:entities.worldspawn,viewmodel:gun.rig});
 placeNativeSkybox({renderer,session,worldspawn:entities.worldspawn});await placeNativeStaticModels({renderer,session,world});await placeNativeDecorations({renderer,session,entities:entities.entities});
 const angle=(spawn.angles?.[1]??0)*Math.PI/180;eye={position:[spawn.origin[0],spawn.origin[1],spawn.origin[2]+60],forward:[Math.cos(angle),Math.sin(angle),0],fov:65};
 status.textContent='Ready · '+map;showEnd();
 }catch(e){status.textContent='FAILED: '+e.message;console.error(e);}finally{loading=false;}
}
function showEnd(){if(!renderer)return;screen?.dispose();screen=createEndScreen(host,{players,stage:{renderer,origin:spawn.origin,angles:spawn.angles,trace:r=>session.trace(r)},result:{mode:'multiplayer',outcome:'victory',map:document.querySelector('#map').selectedOptions[0].textContent,seconds:400,kills:12,headshots:4,deaths:2},onAction:()=>{screen.dispose();screen=null;}});}
document.querySelector('#end').onclick=showEnd;document.querySelector('#game').onclick=()=>{screen?.dispose();screen=null;};document.querySelector('#map').onchange=load;
function frame(now){const dt=Math.min(.1,(now-last)/1000||0);last=now;elapsed+=dt;if(renderer&&eye&&!loading){gun.rig.applyPose(gun.viewmodel.update(dt).pose);renderer.render(screen?.camera(eye,dt)??eye);screen?.poll();const actors=renderer.scene.children.filter(c=>c.userData.lineupPlayer);report.textContent='FPS finish: '+gun.finishId+' · painted surfaces: '+gun.rig.meshes.filter(m=>m.material.userData.finishId).length+' · actors: '+actors.length+' · '+actors.map(a=>a.userData.finishId).join(' / '); }requestAnimationFrame(frame);}requestAnimationFrame(frame);load();
