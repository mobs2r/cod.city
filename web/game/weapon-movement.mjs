// SPDX-License-Identifier: GPL-3.0-only
// Adapted from KisakBlack (306bb14a8e052a6244bd1df4e4df7d8504c04ef4):
// BG_CalculateWeaponMovement_Bob/Sway, PM_GetBobMove. Native Wii WeaponDef
// bob/sway fields are supplied by the caller; cadence/dvars are PC defaults.
// This presentation component is not bit-exact Wii Pmove.
// License: ../vendor/kisakblack/LICENSE.
const TAU = Math.PI * 2, RAD = Math.PI / 180;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const delta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b)) / RAD;
export function createWeaponMovement() {
  let cycle = 0, ads = 0, prior = null, wasGrounded = true;
  const sway = [0, 0, 0, 0];
  return {
    step(packet, player, stats = {}, dt) {
      if (!Number.isFinite(dt) || dt <= 0 || dt > .066) throw Error('Invalid weapon movement timestep.');
      const aiming = !!packet.ads && !player.sprint && player.dive === 'none' && player.adsAllowed !== false;
      ads = clamp(ads + (aiming ? 1 : -1) * dt / Math.max(.001, (aiming ? stats.adsTransInTime : stats.adsTransOutTime) / 1000 || .1), 0, 1);
      const blend = (hip, aimed, fallback = 0) => (stats[hip] ?? fallback) * (1 - ads) + (stats[aimed] ?? stats[hip] ?? fallback) * ads;
      const speed = Math.hypot(player.velocity[0], player.velocity[1]);
      const factor = player.sprint ? .5 : player.stance === 'crouch' ? .25 : player.stance === 'prone' ? .34 : packet.moveY < 0 ? .36 : .335;
      const before = cycle;
      if (player.grounded && player.dive === 'none' && speed > 5) cycle += dt * 1000 * factor * speed / (player.sprint ? 285 : 190) / 255 * TAU;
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
      const footstep = player.grounded && speed > 20 && Math.floor(cycle / Math.PI) !== Math.floor(before / Math.PI);
      const landed = !wasGrounded && player.grounded; wasGrounded = player.grounded;
      return { offset: [0, sway[2], sway[3]], angles: [roll * RAD, (sway[0] - v) * RAD, (sway[1] - h) * RAD], footstep, landed, sprint: player.sprint, adsBlend: ads };
    },
    reset() { cycle = 0; ads = 0; prior = null; sway.fill(0); wasGrounded = true; },
  };
}
