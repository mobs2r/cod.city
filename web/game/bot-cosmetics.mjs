// Multiplayer bots wear the player customizer, not a random faction NPC mesh.
// Recon CIA (c_usa_cia_mp_body_camo, hooded, outfit gloves) is the default.
// Every third bot picks one other customizer option: head, gloves, cape, or tint.
import { normalizeCustomization } from '../customization.mjs';
import { GLOVE_STYLES } from '../player-gloves.mjs';
import { CAPE_COLORS } from '../loadout-cape.mjs';

export const RECON_BODY = 'c_usa_cia_mp_body_camo';
export const RECON_CIA = Object.freeze({
  model: RECON_BODY,
  outfit: 'vest',
  head: 'outfit',
  gloves: 'outfit',
  hood: true,
  hue: 110,
  saturation: 0,
  lightness: 50,
  tint: null,
  cape: Object.freeze({ style: 'none', emblem: false }),
});

const HEADS = Object.freeze(['c_usa_cia_mp_body_standard', 'c_rus_spet_mp_body_standard']);
const CAPES = Object.freeze(Object.keys(CAPE_COLORS));
const TINTS = Object.freeze(['#3d4f38', '#4a4034', '#2e3a48', '#3a3038']);

function variant(index) {
  const slot = index % 4;
  if (slot === 0) return { head: HEADS[index % HEADS.length] };
  if (slot === 1) return { gloves: GLOVE_STYLES[index % GLOVE_STYLES.length].id };
  if (slot === 2) return { cape: { style: CAPES[index % CAPES.length], emblem: false } };
  const tint = TINTS[index % TINTS.length];
  return { tint, saturation: 35, lightness: 46, accessoryColors: { gloves: { tint, hue: 110, saturation: 20, lightness: 40 } } };
}

export const BOT_VARIANTS = Object.freeze(Array.from({ length: 8 }, (_, i) => Object.freeze(variant(i))));

export function botAppearance(index = 0) {
  const i = Number.isInteger(index) && index >= 0 ? index : 0;
  const extra = i % 3 === 2 ? BOT_VARIANTS[Math.floor(i / 3) % BOT_VARIANTS.length] : null;
  const a = normalizeCustomization({ ...RECON_CIA, ...extra, model: RECON_BODY, hood: true });
  return {
    model: RECON_BODY,
    outfit: a.outfit,
    head: a.head,
    hood: true,
    gloves: a.gloves,
    hue: a.hue,
    saturation: a.saturation,
    lightness: a.lightness,
    tint: a.tint,
    accessoryColors: a.accessoryColors,
    cape: { style: a.cape.style, emblem: false },
    zombieEyeColor: a.zombieEyeColor,
  };
}
