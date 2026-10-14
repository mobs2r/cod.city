// Donor variants remain in the asset catalogue; the shared armory lists guns,
// not left-hand meshes, upgraded stats or attachment submodels.
const ALIASES = {m1911lh:'m1911',pm63lh:'pm63',cz75dw:'cz75',cz75lh:'cz75',hs10lh:'hs10',m16_gl:'m16',gl_m16:'m16',aug_acog:'aug',aug_acog_mk:'aug',mk_aug:'aug',mk_commando:'commando',g11_lps:'g11',ithaca:'stakeout',spas:'spas12',rottweil72:'olympia',ray_gun:'raygun',knife_ballistic_bowie:'knife_ballistic'};
const NAMES = {m1911:'M1911',m14:'M14',m16:'M16',g11:'G11',famas:'FAMAS',ak74u:'AK74u',mp5k:'MP5K',mpl:'MPL',pm63:'PM63',cz75:'CZ75',stakeout:'Stakeout',spas12:'SPAS-12',olympia:'Olympia',hs10:'HS10',aug:'AUG',galil:'Galil',hk21:'HK21',ak47:'AK-47',mp40:'MP40',raygun:'Ray Gun',thundergun:'Thunder Gun',knife_ballistic:'Ballistic Knife',claymore:'Claymore',commando:'Commando'};
export function canonicalWeaponId(entry) {
  const stem=entry.id.replace(/_(zm|mp|sp)$/,'').replace(/_upgraded$/,'').replace(/_pap$/,'');
  return ALIASES[stem]??stem;
}
export function weaponDisplayName(entry) {
  const equipment = { bowie_knife: 'Bowie Knife', knife: 'Combat Knife', frag_grenade: 'Frag Grenade', zombie_cymbal_monkey: 'Monkey Bomb', crossbow_explosive: 'Explosive Crossbow' };
  const key = canonicalWeaponId(entry);
  return NAMES[key]??equipment[key]??(entry.name??entry.id).replace(/_(zm|mp|sp)$/,'').replace(/_upgraded$/,'').replaceAll('_',' ');
}
function preference(entry) {
  return (entry.id.includes('upgraded')?100:0)+(/lh(?:_|$)/.test(entry.id)?50:0)+(/^(gl_|mk_)/.test(entry.id)?40:0)+(/_gl(?:_|$)|_mk(?:_|$)/.test(entry.id)?5:0)+(entry.motion?0:10);
}
export function sharedArmory(weapons) {
  const groups=new Map();
  for(const entry of weapons) {
    if(/^(dog_bite|zombie_melee|syrette|defaultweapon|zombie_perk_bottle|zombie_knuckle_crack|zombie_bowie_flourish)(_|$)/.test(entry.id))continue;
    const key=canonicalWeaponId(entry),variants=groups.get(key)??[];
    variants.push(entry);groups.set(key,variants);
  }
  return [...groups].map(([key,variants])=>({key,name:weaponDisplayName(variants[0]),entry:[...variants].sort((a,b)=>preference(a)-preference(b))[0],variants}));
}
export function resolveArmorySelection(groups,savedId) {
  return groups.find(g=>g.variants.some(v=>v.id===savedId))??groups[0]??null;
}
export function migrateArmorySelection(value,groups) {
  const oldId=value.weapon,selected=resolveArmorySelection(groups,oldId);
  if(!selected)return value;
  const next=selected.entry.id,oldSkin=value.weaponSkins[oldId]??value.skin;
  if(oldId!==next&&oldSkin&&oldSkin!=='standard'&&(!value.weaponSkins[next]||value.weaponSkins[next]==='standard'))value.weaponSkins[next]=oldSkin;
  value.weapon=next;value.skin=value.weaponSkins[next]??'standard';return value;
}
