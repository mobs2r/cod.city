import { normalizeCustomization } from '../customization.mjs';
import { resolveWeaponCosmetic } from '../weapon-cosmetics.mjs';
import { operatorAppearance, OPERATOR_BODY } from './operator-state.mjs';
import { botAppearance } from './bot-cosmetics.mjs';
import { normalizeLineupPlayer } from './match-presentation.mjs';

const findById = (list, id) => id && id !== 'outfit' ? (list ?? []).find(item => item.id === id) ?? null : null;

// The in-match rig always mounts Recon CIA (operatorAppearance) and then the
// customizer head, gloves, cape, and tint. The after-action body uses that
// same appearance, and keeps the customizer emblem, calling card, and finish.
export function rigAppearance(appearance) {
  const full = normalizeCustomization(appearance);
  const rig = operatorAppearance(full);
  return normalizeCustomization({
    ...full,
    model: rig.model || OPERATOR_BODY,
    head: rig.head,
    hood: true,
    gloves: rig.gloves,
    hue: rig.hue,
    saturation: rig.saturation,
    lightness: rig.lightness,
    tint: rig.tint,
    accessoryColors: rig.accessoryColors,
    cape: rig.cape,
    zombieEyeColor: rig.zombieEyeColor,
    weapon: full.weapon,
    weaponSkins: full.weaponSkins,
    playercard: full.playercard,
    emblem: full.emblem,
  });
}

// Humans keep the customizer appearance the rig already consumed. Bots that
// never opened the customizer still wear botAppearance (Recon CIA, plus the
// same small variant the match spawned them with).
export function postGamePlayers(players = [], bots = []) {
  const humans = (players ?? []).map(player => {
    const appearance = player?.appearance ? rigAppearance(player.appearance) : null;
    return normalizeLineupPlayer({ ...player, appearance });
  });
  const seen = new Set(humans.map(player => player.id));
  const added = [];
  (bots ?? []).forEach((bot, index) => {
    const raw = bot?.id;
    const id = typeof raw === 'string' && /^bot\d+$/.test(raw) ? raw : 'bot' + (Number.isInteger(raw) ? raw : index);
    if (seen.has(id)) return;
    seen.add(id);
    added.push(normalizeLineupPlayer({
      id,
      name: bot?.name || id,
      appearance: rigAppearance(bot?.appearance ?? botAppearance(index)),
      favoriteWeapon: bot?.weapon || bot?.favoriteWeapon || null,
    }));
  });
  return [...humans, ...added];
}

// The after-action card must use the same head, gloves, cape, tint, finish,
// emblem and calling card the customizer saved. The body id is the Recon CIA
// mesh the in-match rig mounts, including a bot's Recon CIA default. Missing
// catalog rows stay explicit instead of falling back to a different body.
export function lineupCosmeticPlan(catalog, appearance, favoriteWeapon = null, options = {}) {
  const value = rigAppearance(appearance);
  const people = [...(catalog?.players ?? []), ...(catalog?.heads ?? [])];
  const weaponId = favoriteWeapon || value.weapon;
  const cosmetic = resolveWeaponCosmetic(catalog ?? {}, weaponId, value);
  const card = (catalog?.images ?? []).find(image => image.kind === 'playercard' && image.id === value.playercard.background) ?? null;
  const bot = options.bot === true || /^bot\d+$/.test(options.id || '');
  return {
    appearance: value,
    modelId: value.model || OPERATOR_BODY,
    head: findById(people, value.head),
    gloves: findById(catalog?.players, value.gloves),
    cape: value.cape.style,
    // Operator rigs hide the backpack. Bot rigs hide it only when a cape is on,
    // which is how createBotOperators draws the Recon CIA default.
    hideBackpack: bot ? value.cape.style !== 'none' : true,
    card,
    weapon: cosmetic.weapon,
    finish: cosmetic.finish,
    finishId: cosmetic.finishId,
  };
}

const safeUrl = route => typeof route === 'string' && /^\/[a-z0-9_./-]+$/i.test(route) ? route : '';

export async function attachLineupCape(rig, capeStyle) {
  if (!rig || !capeStyle || capeStyle === 'none') return null;
  const [THREE, { mountLoadoutCape }] = await Promise.all([
    import('../vendor/three/three.module.js'),
    import('../loadout-cape.mjs'),
  ]);
  return mountLoadoutCape(THREE, rig, capeStyle);
}

export function paintLineupIdentity(card, player, plan) {
  card.classList.toggle('has-calling-card', !!plan.card);
  const route = safeUrl(plan.card?.route);
  card.style.backgroundImage = route ? `url("${route}")` : '';
  card.dataset.model = plan.modelId || '';
  card.dataset.head = plan.head?.id || (plan.appearance.head === 'outfit' ? 'outfit' : '');
  card.dataset.cape = plan.cape || 'none';
  card.dataset.finish = plan.finishId || 'standard';
  card.dataset.gloves = plan.gloves?.id || (plan.appearance.gloves === 'outfit' ? 'outfit' : '');
  card.dataset.tint = plan.appearance.tint || '';
  card.dataset.callingCard = plan.card?.id || plan.appearance.playercard.background || '';
  if (player?.nameStyle?.color) card.style.setProperty('--lineup-name', player.nameStyle.color);
}
