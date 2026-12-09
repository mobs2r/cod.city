import {mountPlayerPreview} from '../player-preview.mjs';
import {loadCustomizationCatalog} from '../customization-preview.mjs';
import {createEditorAssetFetch} from '../editor-assets.mjs';
import {mountLoadoutCape} from '../loadout-cape.mjs';
import {loadPlayerWeapon} from '../player-weapon.mjs';
import {sha256Hex} from '../runtime/slice-loader.mjs';
import {PERKS} from './kino-perks.mjs';
import {OPERATOR_BODY,visualPerks,operatorAppearance} from './operator-state.mjs';
import {createEmotePlayback} from '../operator-emotes.mjs';
import {paintEmoteHint} from '../emote-bubbles.mjs';
import {readEmoteWheel} from './emote-wheel.mjs';
import {canonicalWeaponId} from './armory-catalog.mjs';
// First-person legs sit well behind the viewmodel so the gun and hands stay clear.
export const FIRST_PERSON_LEG_SETBACK = 18;
import {resolveWeaponCosmetic} from '../weapon-cosmetics.mjs';
import {createOperatorDeath,stepOperatorDeath,deathDissolve} from './operator-death.mjs';
import {mountOperatorFlashlight} from './operator-flashlight.mjs';
import {emoteCameraPose} from './emote-camera.mjs';
import {wornLook} from './look-sync.mjs';
// Purely visual. It never grants a perk, item, weapon or entitlement.
export async function createOperatorBodies({THREE,scene,canvas=null,appearance={},groundTrace=null,fetchImpl=fetch,onError=()=>{},onEmoteState=()=>{}}){
 const catalog=await loadCustomizationCatalog(fetchImpl),assetFetch=createEditorAssetFetch({preview:()=>catalog.previewFeed,fetchImpl}),body=catalog.players.find(p=>p.id===OPERATOR_BODY);
 if(!body)throw Error('CIA body is not available');
 const live=new Map(),pending=new Set(),retryAt=new Map(),deaths=new Map();let disposed=false,time=0;
 const playback=createEmotePlayback(),events=new AbortController();let hidden=false,toast=null,toastTimer=null,worn=appearance;
 const flashlight=mountOperatorFlashlight({THREE,scene,canvas});
 if(typeof document!=='undefined')document.addEventListener('keydown',event=>{if(document.documentElement?.dataset?.emoteOwner==='shell'||!document.pointerLockElement||event.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName??'')||event.repeat||!['KeyB','KeyN'].includes(event.code)||!live.get('local-emote')?.rig.emoteReady)return;event.preventDefault();if(event.code==='KeyN'){const wheel=readEmoteWheel(globalThis.localStorage);const at=wheel.indexOf(playback.selected.id);playback.select(wheel[(at+1)%wheel.length])||playback.cycle();}else if(playback.state)playback.cancel();else playback.play();toast??=document.body.appendChild(document.createElement('div'));toast.className='operator-emote-hint';paintEmoteHint(toast,playback.selected.id,`${playback.selected.name} · B play/cancel · N next`);clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast?.remove();toast=null;},2400);},{signal:events.signal});
 const get=async(route,hash)=>{const r=await assetFetch(route),b=new Uint8Array(await r.arrayBuffer());if(await sha256Hex(b)!==hash)throw Error('Belt bottle verification failed');return b;};
 function headMesh(id){
  if(!id||id==='outfit')return null;
  const row=[...catalog.players,...(catalog.heads??[]),...(catalog.characterHeads??[])].find(h=>h.id===id);
  return row?.route&&row.sha256?row:null;
 }
 function paint(id,value){
  const look=wornLook(id,value??{});
  const a=operatorAppearance({...(value??{}),head:look.head||value?.head});
  a.skinTone=look.skinTone??null;
  return a;
 }
 async function ensure(id,value,local){
  if(disposed||live.has(id)||pending.has(id)||performance.now()<(retryAt.get(id)??0))return;pending.add(id);
  const a=paint(id,value);
  try{
   const rig=await mountPlayerPreview(null,body,{textContent:'',hidden:true},()=>!disposed,a,{firstPerson:local,deferVisibility:true,head:local?null:headMesh(a.head),gloves:catalog.players.find(p=>p.id===a.gloves),hideBackpack:true,worldScene:scene,fetchImpl:assetFetch});
   if(disposed){rig.dispose();return;}rig.root.name='cod-city-operator:'+id;const belt=new THREE.Group();belt.name='perk-belt';rig.root.add(belt);belt.matrixAutoUpdate=false;
   if(value?.zombie===true||value?.kind==='zombie')rig.root.userData.zombie=true;
   live.set(id,{rig,belt,perks:[],key:'',weaponKey:'',generation:0,appearance:a,appearanceKey:JSON.stringify(a),death:null,cape:!local&&!rig.root.userData.zombie&&a.cape.style!=='none'?mountLoadoutCape(THREE,rig,a.cape.style):null});
  }catch(error){retryAt.set(id,performance.now()+5000);if(!disposed)onError(error);}finally{pending.delete(id);}
 }
 async function beltFor(record,perks){
  const key=visualPerks(perks).join(',');if(key===record.key)return;record.key=key;const generation=++record.generation;
  record.belt.clear();record.perks.forEach(p=>p.dispose());record.perks=[];
  const loaded=await Promise.allSettled(visualPerks(perks).map(async(perk,index)=>{
   const entry=catalog.weapons.find(w=>w.id===PERKS[perk].bottle);if(!entry)return null;
   const item=await loadPlayerWeapon(THREE,entry,null,get),wrap=new THREE.Group();wrap.add(item.root);item.root.updateMatrixWorld(true);
   const bounds=new THREE.Box3().setFromObject(item.root),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
   const source=new THREE.Vector3(size.x>=size.y&&size.x>=size.z?1:0,size.y>size.x&&size.y>=size.z?1:0,size.z>size.x&&size.z>size.y?1:0);
   const pivot=new THREE.Group();wrap.remove(item.root);pivot.add(item.root);wrap.add(pivot);item.root.position.sub(center);item.root.updateMatrix();pivot.quaternion.setFromUnitVectors(source,new THREE.Vector3(0,0,1));wrap.scale.setScalar(4.5/Math.max(size.x,size.y,size.z));
   const mount=new THREE.Group();mount.position.set(6.5,-6+index*4,40.5);mount.rotation.y=-.1;mount.add(wrap);return {mount,dispose:item.dispose};
  })).then(results=>results.map(result=>{if(result.status==='fulfilled')return result.value;onError(result.reason);return null;}));
  if(disposed||generation!==record.generation){loaded.filter(Boolean).forEach(p=>p.dispose());return;}
  record.perks=loaded.filter(Boolean);record.perks.forEach(p=>record.belt.add(p.mount));
 }
 const matrix=new THREE.Matrix4();
 function remove(id){const r=live.get(id);if(!r)return;r.generation++;r.perks.forEach(p=>p.dispose());r.cape?.dispose();r.rig.dispose();live.delete(id);}
 function update(id,state,value,perks,dt,local,viewer){
  const dead=state.dead===true||state.alive===false;
  if(!dead)deaths.delete(id);
  else {if(!deaths.has(id))deaths.set(id,createOperatorDeath(state,groundTrace));stepOperatorDeath(deaths.get(id),dt,groundTrace);}
  if(!live.has(id)){void ensure(id,value,local);return false;}const r=live.get(id),a=paint(id,value);
  if(JSON.stringify(a)!==r.appearanceKey){remove(id);void ensure(id,value,local);return false;}
  const death=deaths.get(id);
  const dissolve=death?deathDissolve(death.age):0;
  r.rig.root.visible=(!state.out||!local&&dead)&&(!local||!dead)&&dissolve<1;
  r.rig.root.position.fromArray(!local&&death?.mode==='ragdoll'?death.pos:state.pos??state.position);
  r.rig.root.rotation.z=((death?.yaw??state.yaw)??0)*Math.PI/180;
  if(local){r.rig.root.position.x-=FIRST_PERSON_LEG_SETBACK*Math.cos(r.rig.root.rotation.z);r.rig.root.position.y-=FIRST_PERSON_LEG_SETBACK*Math.sin(r.rig.root.rotation.z);}
  const pose=death?{...state,vel:death.mode==='animation'?[death.speed,0,0]:death.vel,stance:death.stance,deathIndex:death.deathIndex,ragdoll:death.mode==='ragdoll'?death:null}:state;
  r.rig.animate({...pose,vel:pose.vel??pose.velocity},dt);r.rig.setDissolve(dissolve);if(r.rig.root.visible)r.cape?.update(time,{staticPose:!!death,viewer});r.cape?.setDissolve(dissolve);
  if(!local){const weapon=catalog.weapons.find(w=>w.id===state.weapon)??catalog.weapons.find(w=>canonicalWeaponId(w)===canonicalWeaponId({id:state.weapon??''})),look=weapon?resolveWeaponCosmetic(catalog,weapon.id,{weaponSkins:{[weapon.id]:state.weaponFinish??'standard'}}):null,key=weapon?weapon.id+':'+look.finishId:'';if(key!==r.weaponKey){r.weaponKey=key;void r.rig.setWeapon(weapon,look?.finish).catch(onError);}}
  r.rig.attachmentMatrix('j_mainroot',matrix);r.belt.matrix.copy(matrix);r.belt.matrixWorldNeedsUpdate=true;
  void beltFor(r,perks);return true;
 }
 function poseRagdoll(dt,viewer){
  const rag=live.get('local-ragdoll'),death=deaths.get('local');
  if(!death){if(rag)rag.rig.root.visible=false;return;}
  if(!rag){void ensure('local-ragdoll',worn,false);return;}
  const dissolve=deathDissolve(death.age);
  rag.rig.root.visible=dissolve<1;rag.rig.root.position.fromArray(death.pos);rag.rig.root.rotation.z=death.yaw*Math.PI/180;
  rag.rig.animate({vel:death.mode==='animation'?[death.speed,0,0]:death.vel,yaw:death.yaw,stance:death.stance,dead:true,deathIndex:death.deathIndex,ragdoll:death.mode==='ragdoll'?death:null},dt);
  rag.rig.setDissolve(dissolve);if(rag.rig.root.visible)rag.cape?.update(time,{staticPose:true,viewer});rag.cape?.setDissolve(dissolve);
 }
 // The gameplay rig deliberately contains only legs. Preload a second,
 // complete rig so an emote can reveal the selected face/outfit/cape without
 // exposing a head inside the first-person camera during normal play.
 void ensure('local-emote',appearance,false);
 return {get emote(){return playback.state;},get flashlightState(){return flashlight.state;},toggleFlashlight:()=>flashlight.toggle(),playEmote:id=>live.get('local-emote')?.rig.emoteReady&&playback.play(id),ready:id=>live.has(id),step(dt,local,remotes=[]){if(disposed)return;time+=Math.max(0,Math.min(.1,dt));const emote=playback.step(dt,local),emoteView=!!emote&&!!live.get('local-emote')?.rig.emoteReady,gameplayThird=!!local.thirdPerson&&!local.out&&!local.dead,showFull=emoteView||gameplayThird;
  worn=local?.appearance??appearance;
  const viewer=local.pos??local.position;
  update('local',{...local,emote:null},worn,local.perks,dt,true,viewer);
  update('local-emote',{...local,emote:emoteView?emote:null,out:!showFull||local.out},worn,local.perks,dt,false,viewer);
  const first=live.get('local'),full=live.get('local-emote');if(first&&showFull)first.rig.root.visible=false;
  if(full){full.rig.root.userData.emoteCamera=emoteView?emoteCameraPose(local.pos??local.position,local.viewForward,groundTrace):null;full.rig.root.visible=showFull&&!local.out&&!local.dead;}
 return {get emote(){return playback.state;},get flashlightState(){return flashlight.state;},toggleFlashlight:()=>flashlight.toggle(),playEmote:id=>live.get('local-emote')?.rig.emoteReady&&playback.play(id),ready:id=>live.has(id),step(dt,local,remotes=[]){if(disposed)return;time+=Math.max(0,Math.min(.1,dt));const emote=playback.step(dt,local),emoteBody=!!emote&&!!live.get('local-emote')?.rig.emoteReady,bodyReady=!!live.get('local-emote')?.rig,thirdPerson=!!local.thirdPerson&&bodyReady,showFull=emoteBody||thirdPerson;
  worn=local?.appearance??appearance;
  const viewer=local.pos??local.position;
  update('local',{...local,emote:null,out:showFull||local.out},worn,local.perks,dt,true,viewer);
  update('local-emote',{...local,emote,weapon:local.weapon,out:!showFull||local.out},worn,local.perks,dt,false,viewer);
  const first=live.get('local'),full=live.get('local-emote');if(first&&showFull)first.rig.root.visible=false;
  if(full){full.rig.root.userData.emoteCamera=emoteBody&&!thirdPerson?emoteCameraPose(local.pos??local.position,local.viewForward,groundTrace):null;full.rig.root.visible=showFull&&!local.out&&!local.dead;}
  if(showFull!==hidden){hidden=showFull;onEmoteState(hidden);}flashlight.step({position:local.pos??local.position,viewForward:local.viewForward,dead:local.dead||local.alive===false,paused:local.paused},dt);poseRagdoll(dt,viewer);for(const remote of remotes)update(remote.id,remote,remote.appearance??live.get(remote.id)?.appearance??{},remote.perks,dt,false,viewer);const ids=new Set(['local','local-emote',...remotes.map(r=>r.id)]);if(live.has('local-ragdoll'))ids.add('local-ragdoll');for(const [id]of live)if(!ids.has(id))remove(id);for(const id of deaths.keys())if(!ids.has(id))deaths.delete(id);},dispose(){disposed=true;events.abort();clearTimeout(toastTimer);toast?.remove();onEmoteState(false);flashlight.dispose();for(const [id]of live)remove(id);deaths.clear();}};
}
export function mountLocalOperator(options){
 let current=null,disposed=false;
 void createOperatorBodies(options).then(value=>{if(disposed)value.dispose();else current=value;}).catch(error=>(options.onError??console.warn)(error));
 return {get emote(){return current?.emote??null;},get flashlightState(){return current?.flashlightState??null;},toggleFlashlight:()=>current?.toggleFlashlight(),playEmote:id=>current?.playEmote(id),ready:id=>current?.ready(id),step:(dt,state,remotes=[])=>current?.step(dt,state,remotes),dispose(){disposed=true;current?.dispose();}};
}
