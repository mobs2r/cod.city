import {mountPlayerPreview} from '../player-preview.mjs';
import {loadCustomizationCatalog} from '../customization-preview.mjs';
import {createEditorAssetFetch} from '../editor-assets.mjs';
import {mountLoadoutCape} from '../loadout-cape.mjs';
import {loadPlayerWeapon} from '../player-weapon.mjs';
import {sha256Hex} from '../runtime/slice-loader.mjs';
import {PERKS} from './kino-perks.mjs';
import {OPERATOR_BODY,visualPerks,operatorAppearance} from './operator-state.mjs';
import {createEmotePlayback} from '../operator-emotes.mjs';
import {readEmoteWheel} from './emote-wheel.mjs';
import {canonicalWeaponId} from './armory-catalog.mjs';
// First-person legs sit well behind the viewmodel so the gun and hands stay clear.
export const FIRST_PERSON_LEG_SETBACK = 18;
import {resolveWeaponCosmetic} from '../weapon-cosmetics.mjs';
// Purely visual. It never grants a perk, item, weapon or entitlement.
export async function createOperatorBodies({THREE,scene,appearance={},fetchImpl=fetch,onError=()=>{},onEmoteState=()=>{}}){
 const catalog=await loadCustomizationCatalog(fetchImpl),assetFetch=createEditorAssetFetch({preview:()=>catalog.previewFeed,fetchImpl}),body=catalog.players.find(p=>p.id===OPERATOR_BODY);
 if(!body)throw Error('CIA body is not available');
 const live=new Map(),pending=new Set(),retryAt=new Map();let disposed=false,time=0;
 const playback=createEmotePlayback(),events=new AbortController();let hidden=false,toast=null,toastTimer=null;
 if(typeof document!=='undefined')document.addEventListener('keydown',event=>{if(document.documentElement?.dataset?.emoteOwner==='shell'||!document.pointerLockElement||event.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName??'')||event.repeat||!['KeyB','KeyN'].includes(event.code)||!live.get('local')?.rig.emoteReady)return;event.preventDefault();if(event.code==='KeyN'){const wheel=readEmoteWheel(globalThis.localStorage);const at=wheel.indexOf(playback.selected.id);playback.select(wheel[(at+1)%wheel.length])||playback.cycle();}else if(playback.state)playback.cancel();else playback.play();toast??=document.body.appendChild(document.createElement('div'));toast.className='operator-emote-hint';toast.textContent=`${playback.selected.name} · B play/cancel · N next`;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast?.remove();toast=null;},2400);},{signal:events.signal});
 const get=async(route,hash)=>{const r=await assetFetch(route),b=new Uint8Array(await r.arrayBuffer());if(await sha256Hex(b)!==hash)throw Error('Belt bottle verification failed');return b;};
 async function ensure(id,value,local){
  if(disposed||live.has(id)||pending.has(id)||performance.now()<(retryAt.get(id)??0))return;pending.add(id);
  const a=operatorAppearance(value);
  try{
   const rig=await mountPlayerPreview(null,body,{textContent:'',hidden:true},()=>!disposed,a,{firstPerson:local,deferVisibility:true,head:local?null:[...catalog.players,...(catalog.heads??[])].find(h=>h.id===a.head),gloves:catalog.players.find(p=>p.id===a.gloves),hideBackpack:true,worldScene:scene,fetchImpl:assetFetch});
   if(disposed){rig.dispose();return;}rig.root.name='cod-city-operator:'+id;const belt=new THREE.Group();belt.name='perk-belt';rig.root.add(belt);belt.matrixAutoUpdate=false;
   live.set(id,{rig,belt,perks:[],key:'',weaponKey:'',generation:0,cape:!local&&a.cape.style!=='none'?mountLoadoutCape(THREE,rig,a.cape.style):null});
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
 function update(id,state,value,perks,dt,local){
  if(!live.has(id)){void ensure(id,value,local);return false;}const r=live.get(id);
  r.rig.root.visible=!state.out;r.rig.root.position.fromArray(state.pos??state.position);r.rig.root.rotation.z=(state.yaw??0)*Math.PI/180;
  if(local){const dead=state.dead===true||state.alive===false;if(dead&&!r.frozen){const at=state.pos??state.position??[0,0,0],vel=state.vel??state.velocity??[0,0,0];r.frozen={pos:at.slice(),yaw:state.yaw??0,stance:state.stance==='crouch'||state.stance==='prone'?state.stance:'stand',speed:Math.hypot(vel[0]??0,vel[1]??0),deathIndex:Math.abs(Math.round((at[0]??0)*3))%8};}if(!dead)r.frozen=null;r.rig.root.visible=!state.out&&!dead;r.rig.root.position.x-=FIRST_PERSON_LEG_SETBACK*Math.cos(r.rig.root.rotation.z);r.rig.root.position.y-=FIRST_PERSON_LEG_SETBACK*Math.sin(r.rig.root.rotation.z);}
  r.rig.animate({...state,vel:state.vel??state.velocity},dt);r.cape?.update(time);
  if(!local){const weapon=catalog.weapons.find(w=>w.id===state.weapon)??catalog.weapons.find(w=>canonicalWeaponId(w)===canonicalWeaponId({id:state.weapon??''})),look=weapon?resolveWeaponCosmetic(catalog,weapon.id,{weaponSkins:{[weapon.id]:state.weaponFinish??'standard'}}):null,key=weapon?weapon.id+':'+look.finishId:'';if(key!==r.weaponKey){r.weaponKey=key;void r.rig.setWeapon(weapon,look?.finish).catch(onError);}}
  r.rig.attachmentMatrix('j_mainroot',matrix);r.belt.matrix.copy(matrix);r.belt.matrixWorldNeedsUpdate=true;
  void beltFor(r,perks);return true;
 }
 function poseRagdoll(dt){
  const host=live.get('local'),rag=live.get('local-ragdoll');
  if(!host?.frozen){if(rag)rag.rig.root.visible=false;return;}
  if(!rag){void ensure('local-ragdoll',appearance,false);return;}
  rag.rig.root.visible=true;rag.rig.root.position.fromArray(host.frozen.pos);rag.rig.root.rotation.z=host.frozen.yaw*Math.PI/180;
  rag.rig.animate({vel:[host.frozen.speed,0,0],yaw:host.frozen.yaw,stance:host.frozen.stance,dead:true,deathIndex:host.frozen.deathIndex},dt);
 }
 return {get emote(){return playback.state;},playEmote:id=>live.get('local')?.rig.emoteReady&&playback.play(id),ready:id=>live.has(id),step(dt,local,remotes=[]){if(disposed)return;time+=Math.max(0,Math.min(.1,dt));const emote=playback.step(dt,local);if(!!emote!==hidden){hidden=!!emote;onEmoteState(hidden);}update('local',{...local,emote},appearance,local.perks,dt,true);poseRagdoll(dt);for(const remote of remotes)update(remote.id,remote,remote.appearance??{},remote.perks,dt,false);const ids=new Set(['local',...remotes.map(r=>r.id)]);if(live.has('local-ragdoll'))ids.add('local-ragdoll');for(const [id,r]of live)if(!ids.has(id)){r.generation++;r.perks.forEach(p=>p.dispose());r.cape?.dispose();r.rig.dispose();live.delete(id);}},dispose(){disposed=true;events.abort();clearTimeout(toastTimer);toast?.remove();onEmoteState(false);for(const r of live.values()){r.generation++;r.perks.forEach(p=>p.dispose());r.cape?.dispose();r.rig.dispose();}live.clear();}};
}
export function mountLocalOperator(options){
 let current=null,disposed=false;
 void createOperatorBodies(options).then(value=>{if(disposed)value.dispose();else current=value;}).catch(error=>(options.onError??console.warn)(error));
 return {get emote(){return current?.emote??null;},playEmote:id=>current?.playEmote(id),ready:id=>current?.ready(id),step:(dt,state,remotes=[])=>current?.step(dt,state,remotes),dispose(){disposed=true;current?.dispose();}};
}
