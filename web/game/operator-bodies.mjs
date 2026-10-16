import {mountPlayerPreview} from '../player-preview.mjs';
import {loadCustomizationCatalog} from '../customization-preview.mjs';
import {createEditorAssetFetch} from '../editor-assets.mjs';
import {mountLoadoutCape} from '../loadout-cape.mjs';
import {loadPlayerWeapon} from '../player-weapon.mjs';
import {sha256Hex} from '../runtime/slice-loader.mjs';
import {PERKS} from './kino-perks.mjs';
import {OPERATOR_BODY,visualPerks,operatorAppearance} from './operator-state.mjs';
// Purely visual. It never grants a perk, item, weapon or entitlement.
export async function createOperatorBodies({THREE,scene,appearance={},fetchImpl=fetch,onError=()=>{}}){
 const catalog=await loadCustomizationCatalog(fetchImpl),assetFetch=createEditorAssetFetch({preview:()=>catalog.previewFeed,fetchImpl}),body=catalog.players.find(p=>p.id===OPERATOR_BODY);
 if(!body)throw Error('CIA body is not available');
 const live=new Map(),pending=new Set(),retryAt=new Map();let disposed=false,time=0;
 const get=async(route,hash)=>{const r=await assetFetch(route),b=new Uint8Array(await r.arrayBuffer());if(await sha256Hex(b)!==hash)throw Error('Belt bottle verification failed');return b;};
 async function ensure(id,value,local){
  if(disposed||live.has(id)||pending.has(id)||performance.now()<(retryAt.get(id)??0))return;pending.add(id);
  const a=operatorAppearance(value);
  try{
   const rig=await mountPlayerPreview(null,body,{textContent:'',hidden:true},()=>!disposed,a,{firstPerson:local,deferVisibility:true,head:local?null:[...catalog.players,...(catalog.heads??[])].find(h=>h.id===a.head),gloves:catalog.players.find(p=>p.id===a.gloves),hideBackpack:true,worldScene:scene,fetchImpl:assetFetch});
   if(disposed){rig.dispose();return;}rig.root.name='cod-city-operator:'+id;const belt=new THREE.Group();belt.name='perk-belt';rig.root.add(belt);belt.matrixAutoUpdate=false;
   live.set(id,{rig,belt,perks:[],key:'',generation:0,cape:!local&&a.cape.style!=='none'?mountLoadoutCape(THREE,rig,a.cape.style):null});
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
  if(local){r.rig.root.position.x-=4*Math.cos(r.rig.root.rotation.z);r.rig.root.position.y-=4*Math.sin(r.rig.root.rotation.z);}
  r.rig.animate({...state,vel:state.vel??state.velocity},dt);r.cape?.update(time);
  r.rig.attachmentMatrix('j_mainroot',matrix);r.belt.matrix.copy(matrix);r.belt.matrixWorldNeedsUpdate=true;
  void beltFor(r,perks);return true;
 }
 return {ready:id=>live.has(id),step(dt,local,remotes=[]){if(disposed)return;time+=Math.max(0,Math.min(.1,dt));update('local',local,appearance,local.perks,dt,true);for(const remote of remotes)update(remote.id,remote,remote.appearance??{},remote.perks,dt,false);const ids=new Set(['local',...remotes.map(r=>r.id)]);for(const [id,r]of live)if(!ids.has(id)){r.generation++;r.perks.forEach(p=>p.dispose());r.cape?.dispose();r.rig.dispose();live.delete(id);}},dispose(){disposed=true;for(const r of live.values()){r.generation++;r.perks.forEach(p=>p.dispose());r.cape?.dispose();r.rig.dispose();}live.clear();}};
}
export function mountLocalOperator(options){
 let current=null,disposed=false;
 void createOperatorBodies(options).then(value=>{if(disposed)value.dispose();else current=value;}).catch(error=>(options.onError??console.warn)(error));
 return {step:(dt,state)=>current?.step(dt,state),dispose(){disposed=true;current?.dispose();}};
}
