import { normalizeCustomization } from '../customization.mjs';
import { resolveWeaponCosmetic } from '../weapon-cosmetics.mjs';

const findById = (list, id) => id && id !== 'outfit' ? (list ?? []).find(item => item.id === id) ?? null : null;

// The after-action card must use the same head, gloves, cape, tint, finish,
// emblem and calling card the customizer saved. Missing catalog rows stay
// explicit instead of falling back to a different body.
export function lineupCosmeticPlan(catalog, appearance, favoriteWeapon = null) {
  const value = normalizeCustomization(appearance);
  const people = [...(catalog?.players ?? []), ...(catalog?.heads ?? [])];
  const weaponId = favoriteWeapon || value.weapon;
  const cosmetic = resolveWeaponCosmetic(catalog ?? {}, weaponId, value);
  const card = (catalog?.images ?? []).find(image => image.kind === 'playercard' && image.id === value.playercard.background) ?? null;
  return {
    appearance: value,
    modelId: value.model,
    head: findById(people, value.head),
    gloves: findById(catalog?.players, value.gloves),
    cape: value.cape.style,
    hideBackpack: value.cape.style !== 'none',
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
