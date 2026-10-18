// SPDX-License-Identifier: GPL-3.0-only
// Adapted from KisakBlack (306bb14a8e052a6244bd1df4e4df7d8504c04ef4):
// BG_CalculateWeaponMovement_Bob/Sway, PM_GetBobMove. Native Wii WeaponDef
// bob/sway fields are supplied by the caller; cadence/dvars are PC defaults.
// This presentation component is not bit-exact Wii Pmove.
// License: ../vendor/kisakblack/LICENSE.
const TAU = Math.PI * 2, RAD = Math.PI / 180;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const delta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b)) / RAD;
// Dolphin dive: the viewmodel rides a little higher (units up) and tilts its
// muzzle up (degrees) so the weapon stays in frame while prone in the air.
export const DIVE_VIEWMODEL_RAISE = 5.5, DIVE_VIEWMODEL_PITCH = 5, DIVE_VIEWMODEL_RESPONSE = 18;
// Ladder: the gun stays in the ready pose, a little higher, so it can fire.
export const LADDER_VIEWMODEL_RAISE = 2.4;
export function createWeaponMovement() {
  let cycle = 0, ads = 0, prior = null, wasGrounded = true, mantleLower = 0, landingDip = 0, previousZSpeed = 0, diveLift = 0, ladderRaise = 0;
  const sway = [0, 0, 0, 0];
  return {
    step(packet, player, stats = {}, dt) {
      if (!Number.isFinite(dt) || dt <= 0 || dt > .066) throw Error('Invalid weapon movement timestep.');
      const onLadder = !!player.ladder;
      const aiming = !!packet.ads && !player.sprint && !player.mantling && player.dive === 'none' && player.adsAllowed !== false;
      ads = clamp(ads + (aiming ? 1 : -1) * dt / Math.max(.001, (aiming ? stats.adsTransInTime : stats.adsTransOutTime) / 1000 || .1), 0, 1);
      const blend = (hip, aimed, fallback = 0) => (stats[hip] ?? fallback) * (1 - ads) + (stats[aimed] ?? stats[hip] ?? fallback) * ads;
      const speed = Math.hypot(player.velocity[0], player.velocity[1], onLadder ? player.velocity[2] : 0);
      const factor = player.sprint ? .5 : player.stance === 'crouch' ? .25 : player.stance === 'prone' ? .34 : packet.moveY < 0 ? .36 : .335;
      const before = cycle;
      if (!onLadder && player.grounded && player.dive === 'none' && speed > 5) cycle += dt * 1000 * factor * speed / (player.sprint ? 285 : 190) / 255 * TAU;
      else if (onLadder && speed > 30) cycle += dt * speed / 28;
      const c = cycle + Math.PI * .25;
      const vertical = player.sprint ? .014 * (stats.sprintBobV ?? 1) : (player.stance === 'prone' ? .005 : .025) * (1 - ads);
      const horizontal = player.sprint ? .02 * (stats.sprintBobH ?? 1) : (player.stance === 'prone' ? .02 : player.stance === 'crouch' ? .045 : .055) * (1 - ads);
      const amplitude = player.grounded ? speed * .16 : 0, adsBob = 1 - (1 - (stats.adsBobFactor ?? .7)) * ads;
      const v = (Math.sin(2 * c) + Math.sin(4 * c + Math.PI / 2) * .2) * .75 * Math.min(8, amplitude * vertical) * adsBob;
      const h = Math.sin(c) * Math.min(8, amplitude * horizontal) * adsBob;
      const roll = Math.min(0, Math.sin(c - .47123894) * Math.min(8, amplitude * 1.5 * horizontal)) * adsBob;
      const max = blend('swayMaxAngle', 'adsSwayMaxAngle', 2), lerp = clamp(blend('swayLerpSpeed', 'adsSwayLerpSpeed', 4) * dt, 0, 1);
      const pitch = prior ? clamp(delta(packet.pitch, prior.pitch) / (60 * dt), -max, max) : 0;
      const yaw = prior ? clamp(delta(packet.yaw, prior.yaw) / (60 * dt), -max, max) : 0;
      const targets = [pitch * blend('swayPitchScale', 'adsSwayPitchScale'), yaw * blend('swayYawScale', 'adsSwayYawScale'), yaw * blend('swayHorizScale', 'adsSwayHorizScale'), pitch * blend('swayVertScale', 'adsSwayVertScale')];
      sway.forEach((n, i) => { sway[i] = n + (targets[i] - n) * lerp; }); prior = { yaw: packet.yaw, pitch: packet.pitch };
      const crossed = Math.floor(cycle / Math.PI) !== Math.floor(before / Math.PI);
      const footstep = !onLadder && player.grounded && speed > 20 && crossed;
      const ladderStep = onLadder && speed > 30 && crossed;
      const landed = !wasGrounded && player.grounded; wasGrounded = player.grounded;
      if (landed) landingDip = Math.min(2.4, Math.max(0, -previousZSpeed) / 150);
      previousZSpeed = player.velocity[2]; landingDip *= Math.exp(-12 * dt);
      mantleLower += ((player.mantling ? 1 : 0) - mantleLower) * -Math.expm1(-24 * dt);
      const viewShift = !onLadder && (player.dive && player.dive !== 'none' || player.slide && player.slide !== 'none');
      diveLift += ((viewShift ? 1 : 0) - diveLift) * -Math.expm1(-DIVE_VIEWMODEL_RESPONSE * dt);
      ladderRaise += ((onLadder && !aiming ? 1 : 0) - ladderRaise) * -Math.expm1(-DIVE_VIEWMODEL_RESPONSE * dt);
      // The dive's own landing is absorbed by the raise instead of dipping.
      // On a ladder the gun stays raised and level so it can fire.
      const dip = landingDip * (1 - diveLift) * (1 - ladderRaise);
      return { offset: [-2 * mantleLower, sway[2], sway[3] - 18 * mantleLower - dip + DIVE_VIEWMODEL_RAISE * diveLift + LADDER_VIEWMODEL_RAISE * ladderRaise], angles: [roll * RAD, (sway[0] - v) * RAD + .18 * mantleLower - DIVE_VIEWMODEL_PITCH * RAD * diveLift, (sway[1] - h) * RAD], footstep, ladderStep, landed, sprint: player.sprint && !onLadder, adsBlend: ads };
    },
    reset() { cycle = 0; ads = 0; prior = null; sway.fill(0); wasGrounded = true; mantleLower = landingDip = previousZSpeed = diveLift = ladderRaise = 0; },
  };
}
