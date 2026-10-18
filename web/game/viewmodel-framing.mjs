// Keep native ADS attachment poses; widen only the hip presentation for bulky
// gun models rather than scaling the gun away from its animated hands.
// Optics get a tighter aimed viewmodel FOV so the sight picture fills the
// glass. The world camera FOV is separate and is not changed here.
import { weaponAdsProfile } from './sight-alignment.mjs';

export function viewmodelFov(weapon, adsBlend = 0) {
  const id = String(weapon ?? '');
  const hip = /^ray_gun/.test(id) ? 84 : /^mp5k/.test(id) ? 79 : 72;
  const aimed = weaponAdsProfile(id)?.fov ?? 65;
  const f = Math.max(0, Math.min(1, Number.isFinite(adsBlend) ? adsBlend : 0));
  return hip + (aimed - hip) * f;
}
