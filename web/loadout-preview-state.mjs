import { resolveWeaponCosmetic } from './weapon-cosmetics.mjs';
import { canonicalWeaponId } from './game/armory-catalog.mjs';
import {normalizeCustomization} from './customization.mjs';

export const DEFAULT_PREVIEW_MODEL = 'c_usa_cia_mp_body_camo';
// Legacy locker IDs for the same original camo images, not new unlocks.
const FINISH_ALIASES = Object.freeze({ dusty: 'solid_camo_dusty', od: 'solid_camo_od', nevada: 'solid_camo_desert_nevada', sahara: 'solid_camo_desert_sahara', ice: 'solid_camo_ice', yukon: 'solid_camo_winter_yukon', erdl: 'solid_camo_jungle_erdl', tiger: 'solid_camo_jungle_tiger', berlin: 'solid_camo_urban_german', warsaw: 'solid_camo_urban_warsaw', siberia: 'solid_camo_winter_siberia', flora: 'solid_camo_woodland_flora' });
export function resolveLoadoutPreview(catalog, selection = {}) {
  if(selection.model&&!catalog.players.some(p=>p.id===selection.model))throw Error('Selected model is not available for preview');
  const model = DEFAULT_PREVIEW_MODEL;
  const entry = catalog.players.find(p => p.id === model);
  if (!entry) throw Error('Selected model is not available for preview');
  const gloves = !selection.gloves || selection.gloves === 'outfit' ? null : catalog.players.find(p => p.id === selection.gloves);
  if (selection.gloves && selection.gloves !== 'outfit' && !gloves) throw Error('Selected gloves are not available for preview');
  const id = selection.weapon || 'm1911';
  const finishId = FINISH_ALIASES[selection.finish] || selection.finish || 'standard';
  const { weapon, finish } = resolveWeaponCosmetic(catalog, id, { weaponSkins: { [id]: finishId } });
  if (!weapon) throw Error('Selected weapon is not available for preview');
  if (!finish) throw Error('Equipped finish is not available for preview');
  return { entry, gloves, weapon, finish };
}

export function lockerPreviewSelection(locker, selectedWeapon = 'm1911') {
  const a = locker.customization || {};
  const weapon = locker.weapons?.find(w => w.id === canonicalWeaponId({ id: selectedWeapon })) || locker.weapons?.find(w => w.skin) || locker.weapons?.[0];
  const colorKeys=['tint','hue','saturation','lightness','accessoryColors','zombieEyeColor'],normalized=normalizeCustomization(a),colored=a.zombieEyeColor||a.tint||a.saturation||a.lightness&&a.lightness!==50||Object.values(a.accessoryColors??{}).some(c=>c.tint||c.saturation||c.lightness&&c.lightness!==50);
  const colors=colored?{appearance:JSON.stringify(Object.fromEntries(colorKeys.map(k=>[k,normalized[k]])))}:{};
  return { model: DEFAULT_PREVIEW_MODEL,head:a.head||(a.model&&a.model!==DEFAULT_PREVIEW_MODEL?a.model:'outfit'),hood:'true', gloves: a.gloves || 'outfit', cape: a.cape?.style || 'none', weapon: weapon?.id || selectedWeapon, finish: weapon?.skin?.finish || a.weaponSkins?.[weapon?.id || selectedWeapon] || 'standard',...colors };
}
