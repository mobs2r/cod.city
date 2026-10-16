import {loadCustomizationCatalog} from '../customization-preview.mjs';
import {loadPlayerWeapon} from '../player-weapon.mjs';
import {resolveWeaponCosmetic} from '../weapon-cosmetics.mjs';
import {sha256Hex} from '../runtime/slice-loader.mjs';

// Until IW5 rigs are available these explicitly use the existing BO1 stand-ins.
// AI damage remains controlled by its original enemy definition.
const STAND_INS={iw5_1887_mp:'ithaca_mp',iw5_usas12_mp:'spas_mp',iw5_mp5_mp:'mp5k_mp',iw5_m9_mp:'mp5k_mp',iw5_pp90m1_mp:'mp5k_mp',iw5_ak47_mp:'ak47_mp',iw5_acr_mp:'commando_mp',iw5_fad_mp:'famas_mp',iw5_m16_mp:'m16_mp',iw5_m60jugg_mp:'m60_mp'};
export function validNpcWeapon(value,stats,catalog){
 if(!value||typeof value.weapon!=='string'||typeof value.finish!=='string')return null;
 const s=stats[value.weapon],rig=s?.rig??s?.rigStandIn;if(!s||s.weaponType!==0||!rig||!catalog.weapons.some(w=>w.id===rig))return null;
 const look=resolveWeaponCosmetic(catalog,rig,{weaponSkins:{[rig]:value.finish}});if(look.finishId!==value.finish)return null;
 return {weapon:value.weapon,rig,finish:look.finishId};
}
export function chooseNpcWeapon(weapon,stats,catalog,random=Math.random){
 const name=stats[weapon]?.rig||stats[weapon]?.rigStandIn?weapon:STAND_INS[weapon];if(!name)return null;
 const finishPool=(catalog.finishes??[]).filter(f=>f.id!=='standard'&&(f.available||f.procedural));
 const finish=finishPool.length?finishPool[Math.min(finishPool.length-1,Math.max(0,Math.floor(random()*finishPool.length)))].id:'standard';
 return validNpcWeapon({weapon:name,finish},stats,catalog);
}
export async function createNpcArsenal({THREE,stats,fetchImpl=fetch,random=Math.random}){
 const catalog=await loadCustomizationCatalog(fetchImpl);
 const get=async(route,hash)=>{const r=await fetchImpl(route);if(!r.ok)throw Error('NPC weapon unavailable');const b=new Uint8Array(await r.arrayBuffer());if(await sha256Hex(b)!==hash)throw Error('NPC weapon hash mismatch');return b;};
 return {catalog,choose:weapon=>chooseNpcWeapon(weapon,stats,catalog,random),validate:value=>validNpcWeapon(value,stats,catalog),
 async load(value){const v=validNpcWeapon(value,stats,catalog);if(!v)throw Error('Unsupported NPC weapon');const look=resolveWeaponCosmetic(catalog,v.rig,{weaponSkins:{[v.rig]:v.finish}});return loadPlayerWeapon(THREE,look.weapon,look.finish,get);}};
}
