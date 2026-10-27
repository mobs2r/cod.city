import { canonicalWeaponId } from './game/armory-catalog.mjs';
import { validateSkinBindings, configureMaskedFinish } from './customization-preview.mjs';
import { proceduralFinish, createProceduralFinishTexture } from './procedural-finishes.mjs';
import { loadTextureFinish } from './texture-finishes.mjs';
const FINISH_ALIASES=Object.freeze({dusty:'solid_camo_dusty',od:'solid_camo_od',olive:'solid_camo_od',nevada:'solid_camo_desert_nevada',sahara:'solid_camo_desert_sahara',ice:'solid_camo_ice',yukon:'solid_camo_winter_yukon',erdl:'solid_camo_jungle_erdl',tiger:'solid_camo_jungle_tiger',berlin:'solid_camo_urban_german',warsaw:'solid_camo_urban_warsaw',siberia:'solid_camo_winter_siberia',flora:'solid_camo_woodland_flora',woodland:'solid_camo_woodland',digital:'digital-pattern',desert:'desert-pattern'});
export const canonicalFinish=id=>FINISH_ALIASES[id]??id;

export function resolveWeaponCosmetic(catalog,id,appearance={}) {
  const key=canonicalWeaponId({id});
  const variants=(catalog.weapons??[]).filter(w=>canonicalWeaponId(w)===key);
  const weapon=variants.find(w=>w.id===id)??variants.find(w=>!/_upgraded|lh_|dw_/.test(w.id))??variants[0]??null;
  const skins=appearance.weaponSkins??{};
  const saved=Object.entries(skins).filter(([other,skin])=>skin!=='standard'&&canonicalWeaponId({id:other})===key);
  const finishId=canonicalFinish((skins[id]&&skins[id]!=='standard'?skins[id]:saved[0]?.[1])??'standard');
  const finish=(catalog.finishes??[]).find(f=>f.id===finishId&&(f.id==='standard'||f.available))??proceduralFinish(finishId);
  return {weapon,finish,finishId:finish?.id??'standard'};
}

// Shared by the animated first-person rig and the held end-scene weapon.
// image(route, sha256, color, sampler) remains owned/disposed by each rig.
export async function applyWeaponFinish({THREE,entry,bundle,finish,materials,image,resources=[],bitmaps=[],fetchImpl=fetch}) {
  const bindings=validateSkinBindings(entry,bundle.surfaces.length);
  if(bindings.some(b=>b.textureIndex!==(bundle.surfaces[b.surfaceIndex].textureIndex??0)))throw Error('Original paint-mask atlas mismatch');
  if(!finish||finish.id==='standard')return [];
  let paint,pbr=null;
  if(finish.textured){const loaded=await loadTextureFinish(THREE,finish,fetchImpl);paint=loaded.color;pbr=loaded.pbr;resources.push(...loaded.resources);for(const texture of loaded.resources)if(texture.userData?.bitmap)bitmaps.push(texture.userData.bitmap);}
  else if(finish.procedural){paint=createProceduralFinishTexture(THREE,finish);resources.push(paint);}
  else paint=await image(finish.route,finish.sha256,true,20);
  const painted=[];
  for(const [i,s]of bundle.surfaces.entries()){
    if(!s.normals.length||/glass|lens|reticle/i.test(bundle.materials?.[i]?.name??''))continue;
    const binding=bindings.find(b=>b.surfaceIndex===i),sampler=bundle.materials?.[i]?.links?.find(l=>l.semantic===14)?.samplerState??null;
    const mask=binding?await image(binding.maskRoute,binding.maskSha256,false,sampler):null;
    configureMaskedFinish(materials[i],paint,mask,pbr);materials[i].userData??={};materials[i].userData.finishId=finish.id;painted.push(i);
  }
  return painted;
}
