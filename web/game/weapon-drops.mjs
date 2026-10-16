// Host-owned, bounded match pickups. No COiNS, locker or entitlement writes.
const position=value=>Array.isArray(value)&&value.length===3&&value.every(n=>Number.isFinite(n)&&Math.abs(n)<=65536)?value.slice():null;
const validId=value=>typeof value==='string'&&/^drop[1-9][0-9]{0,8}$/.test(value);
export function createWeaponDrops({net=null,localId=net?.you??'local',players=()=>[],validate=value=>value,onGrant=()=>true,onChange=()=>{},trace=()=>null,ground=p=>p,now=()=>performance.now()/1000}){
 const host=net?.players.find(p=>p.host)?.id??localId,isHost=host===localId,live=new Map(),pending=new Map(),claims=new Map();let next=0,sequence=0,newest=-1,publishAt=0,disposed=false;
 const snapshot=()=>[...live.values()].map(d=>({id:d.id,origin:d.origin.slice(),cosmetic:{...d.cosmetic}}));
 const changed=()=>onChange(snapshot());
 function publish(){if(!isHost||!net||disposed)return;net.relay('coop',{e:'weapon_drop_snapshot',seq:++sequence,drops:snapshot()});publishAt=now()+.5;}
 function player(id){return players().find(p=>p.id===id&&p.role!=='director'&&!p.downed&&!p.out&&p.alive!==false);}
 function claim(id,from){
  if(!isHost||disposed||!validId(id))return false;const d=live.get(id),p=player(from),at=now();
  if(!d||!p||at>=d.until||at<(claims.get(from)??-Infinity)+.2)return false;claims.set(from,at);
  const pos=position(p.position??p.pos);if(!pos||Math.hypot(...pos.map((n,i)=>n-d.origin[i]))>110)return false;
  const sight=trace({start:pos.map((n,i)=>n+(i===2?48:0)),end:d.origin,mask:1});if(sight&&(sight.startSolid||sight.fraction<.98))return false;
  if(from===localId&&onGrant({...d.cosmetic})===false)return false;
  live.delete(id);net?.relay('coop',{e:'weapon_drop_taken',id,to:from,cosmetic:{...d.cosmetic}});changed();publish();return true;
 }
 const off=net?.onRelay(message=>{
  if(disposed||!net.players.some(p=>p.id===message?.from))return;const d=message.data??{};
  if(isHost&&message.kind==='zhit'&&validId(d.pickup)){claim(d.pickup,message.from);return;}
  if(isHost||message.from!==host||message.kind!=='coop')return;
  if(d.e==='weapon_drop_snapshot'&&Number.isSafeInteger(d.seq)&&d.seq>newest&&Array.isArray(d.drops)&&d.drops.length<=12){
   const parsed=[];for(const item of d.drops){const origin=position(item?.origin),cosmetic=validate(item?.cosmetic);if(!validId(item?.id)||!origin||!cosmetic||parsed.some(p=>p.id===item.id))return;parsed.push({id:item.id,origin,cosmetic,until:now()+2});}
   newest=d.seq;live.clear();parsed.forEach(p=>live.set(p.id,p));changed();
  }else if(d.e==='weapon_drop_taken'&&validId(d.id)){
   const expected=pending.get(d.id),cosmetic=validate(d.cosmetic);if(d.to===localId&&expected&&cosmetic&&cosmetic.weapon===expected.cosmetic.weapon&&cosmetic.finish===expected.cosmetic.finish){pending.delete(d.id);onGrant(cosmetic);}live.delete(d.id);changed();
  }
 });
 return {get isHost(){return isHost;},get drops(){return snapshot();},
 add(origin,cosmetic){if(!isHost||disposed)return null;const p=position(origin),c=validate(cosmetic);if(!p||!c)return null;const placed=position(ground(p));if(!placed)return null;while(live.size>=12)live.delete(live.keys().next().value);const id=`drop${++next}`;live.set(id,{id,origin:placed,cosmetic:c,until:now()+60});changed();publish();return id;},
 request(id){if(!validId(id)||!live.has(id)||disposed||!player(localId))return false;if(isHost)return claim(id,localId);const old=pending.get(id);if(old&&now()-old.at<1)return false;pending.set(id,{cosmetic:{...live.get(id).cosmetic},at:now()});net.relay('zhit',{pickup:id});return true;},
 step(){const at=now();let update=false;for(const [id,d]of live)if(at>=d.until){live.delete(id);update=true;}for(const [id,p]of pending)if(at-p.at>3)pending.delete(id);if(update)changed();if(isHost&&at>=publishAt)publish();},
 reset(){live.clear();pending.clear();claims.clear();changed();publish();},dispose(){disposed=true;off?.();live.clear();pending.clear();claims.clear();changed();}};
}

export function createWeaponDropView({THREE,scene,arsenal,request}){
 const live=new Map();let disposed=false;
 return {sync(drops){const ids=new Set(drops.map(d=>d.id));for(const [id,v]of live)if(!ids.has(id)){v.item?.dispose();v.root.removeFromParent();live.delete(id);}
  for(const d of drops){if(live.has(d.id))continue;const root=new THREE.Group();root.position.fromArray(d.origin);root.rotation.x=Math.PI/2;root.rotation.z=.4;scene.add(root);const v={...d,root,item:null};live.set(d.id,v);
   void arsenal.load(d.cosmetic).then(item=>{if(disposed||live.get(d.id)!==v){item.dispose();return;}v.item=item;root.add(item.root);}).catch(()=>{});
  }},get interactables(){return [...live.values()].map(d=>({origin:d.origin,radius:110,minFacing:.35,hint:()=>`E · ${d.cosmetic.weapon.replace(/_(mp|zm)$/,'').replaceAll('_',' ')} · ${d.cosmetic.finish.replaceAll('_',' ')}`,use:()=>({bought:request(d.id)})}));},dispose(){disposed=true;for(const v of live.values()){v.item?.dispose();v.root.removeFromParent();}live.clear();}};
}
