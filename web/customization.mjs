import { EMBLEM_SHAPES, shapeMarkup } from './emblem/emblem-shapes.mjs';
import { normalizeEmblem } from './emblem/emblem-model.mjs';
import { renderEmblem } from './emblem/emblem-render.mjs';
import { canonicalWeaponId } from './game/armory-catalog.mjs';
import { skinToneHex } from './game/skin-tone.mjs';
export const CUSTOMIZATION_KEY = 'cod.city.customization.v1';
export const PLAYER_MODELS = Object.freeze([{ id: 'operator', name: 'Operator' }, { id: 'recon', name: 'Recon' }, { id: 'zombie', name: 'Infected' }]);
export const SKINS = Object.freeze(['standard', 'woodland', 'urban', 'gold', 'pack-a-punch', 'waw-pack-a-punch']);
// Emblem shapes, limits and rendering live in web/emblem/; these re-exports keep older callers working.
export { EMBLEM_SHAPES } from './emblem/emblem-shapes.mjs';
export { MAX_EMBLEM_LAYERS } from './emblem/emblem-model.mjs';
export const EMBLEM_PATHS = Object.freeze(Object.fromEntries(EMBLEM_SHAPES.map(shape => [shape, shapeMarkup(shape, 'path-' + shape, 'currentColor')])));
const WEAPON_IDS = ['m1911_zm', 'mp5k_zm', 'ak47_zm', 'm14_zm', 'm16_zm', 'ray_gun_zm', 'thundergun_zm'];
const itemId = value => typeof value === 'string' && /^[a-z0-9_][a-z0-9_-]{0,139}$/i.test(value);
const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
const number = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
export function normalizeCustomization(value) {
  const weapon = itemId(value?.weapon) ? value.weapon : 'm1911_zm';
  const importedSkins = Object.entries(value?.weaponSkins && typeof value.weaponSkins === 'object' ? value.weaponSkins : {}).filter(([id,skin])=>itemId(id)&&itemId(skin)).slice(0,512);
  const weaponSkins = Object.fromEntries([...new Set([...WEAPON_IDS,weapon,...importedSkins.map(([id])=>id)])].map(id => [id, itemId(value?.weaponSkins?.[id]) ? value.weaponSkins[id] : id === weapon && itemId(value?.skin) ? value.skin : 'standard']));
  return { schema: 1, model: itemId(value?.model) ? value.model : 'c_usa_cia_mp_body_camo',
    outfit: ['field', 'vest'].includes(value?.outfit) ? value.outfit : 'vest',
    hue: number(value?.hue, 110, 0, 360), saturation: number(value?.saturation, 0, 0, 100), lightness: number(value?.lightness, 50, 0, 100), tint: color(value?.tint, null),
    accessories: {helmet:false,gear:value?.accessories?.gear!==false},
    gloves: itemId(value?.gloves) ? value.gloves : 'outfit',
    head: itemId(value?.head) ? value.head : itemId(value?.model)&&value.model!=='c_usa_cia_mp_body_camo'?value.model:'outfit', hood: true,
    skinTone: skinToneHex(value?.skinTone) ?? null,
    zombieEyeColor:color(value?.zombieEyeColor,'#8fffd2'),
    cape: { style: itemId(value?.cape?.style) ? value.cape.style : 'none', emblem: value?.cape?.emblem === true },
    charm: itemId(value?.charm) ? value.charm : 'none',
    operatorSkin: itemId(value?.operatorSkin) ? value.operatorSkin : 'default',
    crosshair: itemId(value?.crosshair) ? value.crosshair : 'classic',
    playerColor: color(value?.playerColor, null),
    accessoryColors: Object.fromEntries(['helmet', 'gear', 'gloves','pants','boots','bandana','hair'].map(id => [id, { hue: number(value?.accessoryColors?.[id]?.hue, 110, 0, 360), saturation: number(value?.accessoryColors?.[id]?.saturation, 0, 0, 100), lightness: number(value?.accessoryColors?.[id]?.lightness, 50, 0, 100), tint: color(value?.accessoryColors?.[id]?.tint, null) }])),
    weapon, skin: weaponSkins[weapon], weaponSkins,
    playercard: { name: typeof value?.playercard?.name === 'string' ? value.playercard.name.replace(/[^a-z0-9 _.-]/gi,'').slice(0,24) : 'Local Player', clan: typeof value?.playercard?.clan === 'string' ? value.playercard.clan.replace(/[^a-z0-9]/gi,'').slice(0,4) : '', background: typeof value?.playercard?.background === 'string' && /^[a-z0-9_-]{1,140}$/i.test(value.playercard.background) ? value.playercard.background : '' },
    emblem: normalizeEmblem(value?.emblem) };
}
export function readCustomization(storage) { try { return normalizeCustomization(JSON.parse(storage?.getItem(CUSTOMIZATION_KEY))); } catch { return normalizeCustomization(); } }
// The server locker uses canonical gun IDs; retail rigs use _zm/_mp/upgraded
// aliases. Replace every saved alias, including unequips, before normalization
// can reintroduce an older local finish on the first-person or lineup model.
export function mergeLockerCustomization(current, remote, name) {
  const local = normalizeCustomization(current), skins = { ...local.weaponSkins };
  for (const [id, finish] of Object.entries(remote?.weaponSkins ?? {})) {
    if (!itemId(id) || !itemId(finish)) continue;
    const canonical = canonicalWeaponId({ id });
    for (const alias of Object.keys(skins)) if (canonicalWeaponId({ id: alias }) === canonical) skins[alias] = finish;
    skins[id] = finish;
  }
  return normalizeCustomization({ ...local, ...remote, weapon: local.weapon, weaponSkins: skins,
    playercard: { ...local.playercard, name: name || local.playercard.name } });
}
export function saveCustomization(storage, value) { const normalized = normalizeCustomization(value); storage?.setItem(CUSTOMIZATION_KEY, JSON.stringify(normalized)); return normalized; }
export function emblemSVG(value, assets = [], prefix = 'emblem') {
  return renderEmblem(normalizeCustomization(value).emblem, assets, prefix);
}
