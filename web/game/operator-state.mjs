import {normalizeCustomization} from '../customization.mjs';
import {PERKS} from './kino-perks.mjs';
import {CAPE_COLORS} from '../loadout-cape.mjs';
export const OPERATOR_BODY='c_usa_cia_mp_body_camo';
export const visualWeaponFinish=value=>typeof value==='string'&&/^[a-z0-9_-]{1,64}$/.test(value)?{weaponFinish:value}:{};
export const visualPerks=value=>[...new Set(Array.isArray(value)?value:[])].filter(p=>typeof p==='string'&&Object.hasOwn(PERKS,p)).slice(0,4);
export function operatorAppearance(value){const a=normalizeCustomization(value);return {model:OPERATOR_BODY,head:a.head,hood:true,zombieEyeColor:a.zombieEyeColor,gloves:a.gloves,tint:a.tint,hue:a.hue,saturation:a.saturation,lightness:a.lightness,accessoryColors:a.accessoryColors,charm:a.charm,cape:{...a.cape,style:Object.hasOwn(CAPE_COLORS,a.cape.style)?a.cape.style:'none'}};}
