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

const clampFov = value => Math.max(40, Math.min(90, value));

// viewmodel_fov replaces the 72° hip reference. The weapon's authored value
// still carries the ADS (and bulky-gun) delta, so aiming tightens the picture
// instead of freezing the cvar across the whole blend.
export function presentedViewmodelFov(cvar, authored) {
  const weapon = Number.isFinite(authored) ? authored : null;
  if (!Number.isFinite(cvar)) return weapon == null ? 65 : clampFov(weapon);
  if (weapon == null) return clampFov(cvar);
  return clampFov(cvar + (weapon - 72));
}

export function viewmodelConsolePresentation(values = {}, flags = {}) {
  const hand = values.cl_righthand === 0 ? -1 : 1;
  return {
    viewmodelFov: values.viewmodel_fov,
    hidden: values.r_drawviewmodel === 0,
    offset: [values.viewmodel_offset_x ?? 0, (values.viewmodel_offset_y ?? 0) * hand, values.viewmodel_offset_z ?? 0],
    rightHand: values.cl_righthand !== 0,
    wireframe: !!flags?.cheats && values.mat_wireframe === 1,
    fullbright: !!flags?.cheats && values.mat_fullbright === 1,
    impactLife: flags?.cheats && values.sv_showimpacts === 1 ? 1.6 : 0.12,
  };
}
