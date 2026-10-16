import {canonicalWeaponId,sharedArmory} from './armory-catalog.mjs';
// A stale generated flag is not evidence of a missing rig. Use the actual
// exported model + animation catalogue; unsupported combat still stays out.
export function bindWeaponRigs(stats,catalog){
 const exported=(catalog?.weapons??[]).filter(w=>w.motion&&w.route&&w.sha256),out={};
 for(const [id,s]of Object.entries(stats)){
  const rig=exported.find(w=>w.id===id)??exported.find(w=>canonicalWeaponId(w)===canonicalWeaponId({id})&&!/_upgraded|lh_|dw_|^(gl_|mk_)/.test(w.id)&&!/_upgraded/.test(id));
  out[id]={...s,viewmodelRig:!!rig,...(rig?{rig:rig.id}: {})};
 }
 return out;
}
export function sharedBoxMap(map,stats){
 const entries=Object.entries(stats).filter(([id,s])=>s.viewmodelRig&&s.weaponType===0&&!/_upgraded|lh_|dw_|^(gl_|mk_)/.test(id)).map(([id])=>({id,motion:true}));
 const weapons={...map.weapons};
 for(const group of sharedArmory(entries))if(!Object.keys(weapons).some(id=>weapons[id].inBox&&canonicalWeaponId({id})===group.key))weapons[group.entry.id]={upgrade:null,...weapons[group.entry.id],inBox:true};
 return {...map,weapons,box:{...map.box,limited:{}}};
}
