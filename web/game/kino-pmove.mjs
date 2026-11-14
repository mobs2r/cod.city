// SPDX-License-Identifier: GPL-3.0-only
// Browser adaptation of KisakBlack's walking Pmove: PM_GroundTrace,
// PM_CorrectAllSolid, PM_GroundTraceMissed, PM_Friction, PM_CmdScale(_Walk),
// PM_WalkMove, PM_AirMove, PM_ProjectVelocity, PM_StepSlideMove, PM_SlideMove,
// PM_PermuteRestrictiveClipPlanes and Jump_Start/ClampVelocity/slowdown.
// Upstream: SwagSoftware/KisakBlack 306bb14a8e052a6244bd1df4e4df7d8504c04ef4,
// src/bgame/bg_pmove.cpp, bg_slidemove.cpp, bg_jump.cpp.
// License and provenance: ../vendor/kisakblack/{LICENSE,provenance.json}.
//
// The injected backends are the ORIGINAL Wii routines: accelerate =
// PM_Accelerate 0x80816A64, clipVelocity = PM_ClipVelocity 0x80815938 and
// trace = CM_BoxTrace 0x80A1CB5C on Kino's real clipMap. This file only owns
// the orchestration that the Wii frame loop would normally run.
//
// Deliberate limits (not claimed as parity): no water, melee charge, lean,
// shellshock, prone pitch/yaw clamps, sprint stamina, entity collision;
// footstep/landing events and view bob are omitted. Dive uses a
// collision-swept preview trajectory, not the full retail Dtp animation solver.
// Ladders are CS-style look-vector climbs on CONTENTS_LADDER (and ladder
// surfaces). Looking up climbs, looking down descends, strafe slides off the
// side, and jump hops backward off the face. Speed is the look vector itself,
// not a renormalized full-speed climb. Slides and dives do not grab a ladder
// until they finish; a jump off a ladder does not mantle the same face.
// Slides are a grounded crouch boost, separate from the dolphin dive.
// Dvar defaults: stopspeed=100 is confirmed by original Wii BG registration;
// the others are KisakBlack registration defaults, not yet Wii-recovered.
// PMOVE_RETAIL keeps those values; the default PMOVE_ARCADE profile retunes
// them and enables the bunnyhop / air strafe / dive chaining extensions.

import { findMantle, mantlePosition } from './mantle.mjs';
import { CONTENTS_BODY } from './clip-brushes.mjs';

// Retail Black Ops tuning. Pass as `constants` for KisakBlack parity runs.
export const PMOVE_RETAIL = Object.freeze({
  stopspeed: 100, friction: 5.5, gravity: 800, speed: 190, jumpHeight: 39, jumpStepSize: 18,
  accelerate: 9, airAccelerate: 1, duckedAccelerate: 12, proneAccelerate: 19,
  backSpeedScale: .7, strafeSpeedScale: .8, sprintSpeedScale: 1.5, sprintStrafeSpeedScale: .667,
  adsSpeedScale: .4, // PM_CmdScale_Walk applies this BEFORE adsMoveSpeedScale.
  // Jump_ActivateSlowdown landing penalty and the 500 ms re-jump lockout.
  jumpCooldownMs: 500, jumpSlowdown: true, jumpBufferMs: 0, autoBunnyhop: false,
  // airWishCap > 0 switches PM_AirMove to Quake/Source air strafing:
  // wishspeed is capped for the add-speed test but not for the accel rate.
  airWishCap: 0, airSpeedCap: 0,
  // PC bg_dtp registration defaults; trajectory uses the standard jump arc.
  diveStartupMs: 250, diveSlideMs: 300, diveRecoverMs: 100, diveCooldownMs: 1500,
  diveBoost: 0, diveUpSpeed: 0, diveMaxSpeed: 0, diveSteer: 0, diveSlideFriction: 0,
  diveSprintOutMs: -1, // < 0: the dive always ends prone.
  mask: 0x2810011, // MASK_PLAYERSOLID: solid | glass | playerclip | 0x800000 | body
});

// cod.city arcade tuning (Dead Ops Arcade / Combat Masters feel): faster,
// snappier ground control, no landing penalty, bunnyhopping with air
// strafing, and dives that launch further and can be sprinted (or jumped)
// out of straight into the next dive. Tweak these; everything reads them.
export const PMOVE_ARCADE = Object.freeze({
  ...PMOVE_RETAIL,
  speed: 215,                 // walk, units/s (retail 190)
  sprintSpeedScale: 1.55,     // sprint = 333 units/s (retail 285)
  accelerate: 15,             // ground accel; reaches top speed in ~0.1 s
  friction: 6,                // quick stops so high accel never feels floaty
  duckedAccelerate: 15,
  backSpeedScale: .85, strafeSpeedScale: .95, sprintStrafeSpeedScale: .85,
  jumpCooldownMs: 0, jumpSlowdown: false,
  jumpBufferMs: 150,          // a jump pressed just before landing still fires
  autoBunnyhop: true,         // holding jump re-jumps on the landing tick
  airAccelerate: 12, airWishCap: 30,
  airSpeedCap: 0,             // no horizontal strafe-gain ceiling (Source-style)
  diveStartupMs: 0,           // dive the instant sprint is held
  diveCooldownMs: 120,
  diveBoost: 70,              // added to horizontal speed at launch
  diveUpSpeed: 230,           // lower, longer arc than a jump (jump = 250)
  diveMaxSpeed: 460,
  diveSteer: 1.6,             // rad/s the dive can turn toward the view
  diveSlideMs: 260, diveRecoverMs: 60,
  diveSlideFriction: 1.8,     // belly slide keeps momentum after touchdown
  diveSprintOutMs: 80,        // sprint or jump this long after landing to pop up
  slideDurationMs: 720,       // grounded sprint-crouch slide, then stay crouched
  slideBoost: 70,
  slideFriction: 1.35,
  slideSteer: 2.6,
  slideMinSpeed: 100,
  ladderSpeed: 210,           // units/s along a full look into the climb
  ladderJump: 270,            // hop backward off the face
  ladderJumpUp: 180,
});

export const PMOVE_DEFAULTS = PMOVE_ARCADE;
export const STANCE_HULL = Object.freeze({ stand: { maxsZ: 70, view: 60, scale: 1 }, crouch: { maxsZ: 50, view: 40, scale: .65 }, prone: { maxsZ: 30, view: 11, scale: .15 } });
const MINS = Object.freeze([-15, -15, 0]);
// Airborne dive hull: narrower and flatter than prone so a dive carries
// through a window a crouched player could enter.
const DIVE_MINS = Object.freeze([-10, -10, 0]);
const DIVE_MAXS = Object.freeze([10, 10, 22]);
const LADDER_CONTENTS = 0x8; // CONTENTS_LADDER, not part of MASK_PLAYERSOLID
const MIN_WALK_NORMAL = .7, OVERCLIP_PLANES = 8, BUMPS = 4;
const f32 = Math.fround;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const length = v => Math.hypot(v[0], v[1], v[2]);
const normalizeTo = (v, out) => { const n = length(v); if (n) { out[0] = v[0] / n; out[1] = v[1] / n; out[2] = v[2] / n; } else { out[0] = out[1] = out[2] = 0; } return n; };
// bg_pmove.cpp CorrectSolidDeltas: every -1/0/1 offset except the origin.
const CORRECT_SOLID = [];
for (const z of [1, 0, -1]) for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) if (x || y || z) CORRECT_SOLID.push([x, y, z]);

export function projectVelocity(velocity, normal) {
  const lengthSq2D = velocity[0] * velocity[0] + velocity[1] * velocity[1];
  if (Math.abs(normal[2]) < .001 || lengthSq2D === 0) return velocity.slice();
  const newZ = -(normal[0] * velocity[0] + normal[1] * velocity[1]) / normal[2];
  const scale = Math.sqrt((velocity[2] * velocity[2] + lengthSq2D) / (newZ * newZ + lengthSq2D));
  return scale < 1 || newZ < 0 || velocity[2] > 0 ? [velocity[0] * scale, velocity[1] * scale, newZ * scale] : velocity.slice();
}

// weaponSpeedScale(ads): PM_CmdScale_Walk multiplies by the held weapon's
// moveSpeedScale, or adsMoveSpeedScale while aiming (original weapon fields).
export function createKinoPmove({ trace, accelerate, clipVelocity, spawn, constants = {}, weaponSpeedScale = () => 1 }) {
  if (typeof trace !== 'function' || typeof accelerate !== 'function' || typeof clipVelocity !== 'function') throw new Error('Kino Pmove needs the original trace and movement routines.');
  if (!spawn || spawn.origin?.length !== 3 || !spawn.origin.every(Number.isFinite)) throw new Error('Kino Pmove needs an original spawn.');
  const c = { ...PMOVE_DEFAULTS, ...constants };
  const ps = { origin: spawn.origin.slice(), velocity: [0, 0, 0], stance: 'stand', groundEntity: false, jumping: false, pmTime: 0, jumpOriginZ: 0, jumpTime: -1e9, sprint: false, time: 0, traces: 0, stepZ: 0 };
  let pml = null, maxsZ = STANCE_HULL.stand.maxsZ;
  let dive = 'none', diveAt = 0, landedAt = 0, lastDiveEnd = -Infinity, sprintMs = 0, lastJumpPress = -Infinity;
  let slide = 'none', slideAt = 0, ladderGrace = 0, onLadder = false, ladderNormal = null, mantleLock = 0, squeeze = false;
  let mantle = null, noclipOn = false, stairCoyote = false, spawnEpoch = 1;
  const maxs = () => [15, 15, maxsZ];
  // The dive hull stays on through the belly slide, and afterwards until the
  // stance hull fits, so a window the dive entered does not expand into the frame.
  const tight = () => squeeze || dive === 'start' || dive === 'airborne' || dive === 'recover';
  const playerTrace = (start, end, hullMaxs, hullMins) => {
    ps.traces++;
    const r = trace({ start, end, mins: hullMins ?? (tight() ? DIVE_MINS : MINS), maxs: hullMaxs ?? (tight() ? DIVE_MAXS : maxs()), mask: c.mask });
    return { ...r, walkable: (r.normal?.[2] ?? 0) >= MIN_WALK_NORMAL };
  };
  const clip = (v, n) => clipVelocity(v, n);
  const jumpClear = () => { ps.jumping = false; ps.jumpOriginZ = 0; };

  function correctAllSolid() {
    for (const d of CORRECT_SOLID) {
      const point = [ps.origin[0] + d[0], ps.origin[1] + d[1], ps.origin[2] + d[2]];
      let t = playerTrace(point, point);
      if (!t.startSolid) {
        ps.origin = point; const down = [point[0], point[1], point[2] - 1 - .25];
        t = playerTrace(ps.origin, down); pml.groundTrace = t; ps.origin = lerp(ps.origin, down, t.fraction);
        return true;
      }
    }
    ps.groundEntity = false; pml.groundPlane = pml.walking = false; jumpClear();
    return false;
  }
  function groundTraceMissed() {
    ps.groundEntity = false; pml.groundPlane = pml.walking = false;
  }
  function crashLand() {
    // Jump_ActivateSlowdown on landing; damage/landing events are omitted.
    // Arcade: no landing penalty, so a jump on the landing tick keeps speed.
    if (!c.jumpSlowdown) { jumpClear(); return; }
    if (ps.jumping && !ps.pmTime) ps.pmTime = 1800;
  }
  function groundTrace() {
    const start = [ps.origin[0], ps.origin[1], ps.origin[2] + .25], point = [ps.origin[0], ps.origin[1], ps.origin[2] - .25];
    let t = playerTrace(start, point); pml.groundTrace = t;
    if (t.allSolid && !correctAllSolid()) return;
    if (t.startSolid) {
      start[2] = ps.origin[2] - .001; t = playerTrace(start, point);
      if (t.startSolid) { ps.groundEntity = true; pml.groundPlane = true; pml.walking = t.walkable; return; }
      pml.groundTrace = t;
    }
    if (t.fraction === 1) { groundTraceMissed(); return; }
    if (ps.velocity[2] > 0 && dot(ps.velocity, t.normal) > 10 && !ps.groundEntity) { ps.groundEntity = false; pml.groundPlane = pml.walking = false; return; }
    if (t.walkable) { pml.groundPlane = pml.walking = true; if (!ps.groundEntity) crashLand(); ps.groundEntity = true; }
    else { ps.groundEntity = false; pml.groundPlane = true; pml.walking = false; jumpClear(); }
  }

  function friction(amount = c.friction) {
    const vec = ps.velocity.slice(); if (pml.walking) vec[2] = 0;
    const speed = length(vec);
    if (speed < 1) { ps.velocity = [0, 0, 0]; return; }
    let drop = 0;
    if (pml.walking) {
      let control = Math.max(c.stopspeed, speed);
      if (ps.jumping) control *= jumpReduceFriction();
      drop += control * amount * pml.frametime;
    }
    const scale = Math.max(0, speed - drop) / speed;
    ps.velocity = ps.velocity.map(n => n * scale);
  }
  function jumpReduceFriction() {
    if (ps.pmTime > 1800) { jumpClear(); return 1; }
    return ps.pmTime < 1700 ? ps.pmTime * 1.5 * .00058823527 + 1 : 2.5;
  }
  function jumpApplySlowdown() {
    let scale = 1;
    if (ps.pmTime <= 1800) { if (!ps.pmTime) { if (ps.jumpOriginZ + 18 <= ps.origin[2]) { ps.pmTime = 1200; scale = .5; } else { ps.pmTime = 1800; scale = .65; } } }
    else { jumpClear(); scale = .65; }
    ps.velocity = ps.velocity.map(n => n * scale);
  }
  function cmdScaleWalk(cmd) {
    const total = Math.sqrt(cmd.rightmove * cmd.rightmove + cmd.forwardmove * cmd.forwardmove);
    const forward = cmd.forwardmove >= 0 ? Math.abs(cmd.forwardmove) : Math.abs(cmd.forwardmove * c.backSpeedScale);
    const max = Math.max(forward, Math.abs(cmd.rightmove * c.strafeSpeedScale));
    if (!max) return 0;
    let scale = c.speed * max / (127 * total);
    if (cmd.ads) scale *= c.adsSpeedScale;
    if (ps.sprint && ps.stance === 'stand') scale *= c.sprintSpeedScale;
    const weaponScale = weaponSpeedScale(!!cmd.ads);
    return scale * STANCE_HULL[ps.stance].scale * (Number.isFinite(weaponScale) && weaponScale > 0 ? weaponScale : 1);
  }
  function cmdScale(cmd) {
    const total = Math.sqrt(cmd.rightmove * cmd.rightmove + cmd.forwardmove * cmd.forwardmove), max = Math.max(Math.abs(cmd.forwardmove), Math.abs(cmd.rightmove));
    return max ? c.speed * max / (127 * total) : 0;
  }
  function nativeAccelerate(wishdir, wishspeed, accel) {
    ps.velocity = accelerate({ velocity: ps.velocity, wishDirection: wishdir, wishSpeed: f32(wishspeed), acceleration: accel, dt: pml.frametime, minimumSpeed: c.stopspeed, flags: 0 });
  }
  function jumpCheck(cmd) {
    if (!cmd.jump || ps.stance === 'prone' || ps.time - ps.jumpTime < c.jumpCooldownMs) return false;
    const velocitySqrd = c.jumpHeight * 2 * c.gravity / (c.jumpSlowdown && ps.jumping && ps.pmTime <= 1800 ? jumpLandFactor() : 1);
    lastJumpPress = -Infinity;
    pml.groundPlane = pml.walking = false; ps.groundEntity = false;
    ps.jumpTime = ps.time; ps.jumpOriginZ = ps.origin[2]; ps.velocity[2] = Math.sqrt(velocitySqrd);
    ps.jumping = true; ps.pmTime = 0;
    return true;
  }
  function jumpLandFactor() { return ps.pmTime < 1700 ? ps.pmTime * 1.5 * .00058823527 + 1 : 2.5; }
  function airMove(cmd) {
    friction();
    const scale = cmdScale(cmd), f = [pml.forward[0], pml.forward[1], 0], r = [pml.right[0], pml.right[1], 0];
    normalizeTo(f, f); normalizeTo(r, r);
    const wishdir = [0, 0, 0], wishspeed = normalizeTo([f[0] * cmd.forwardmove + r[0] * cmd.rightmove, f[1] * cmd.forwardmove + r[1] * cmd.rightmove, 0], wishdir) * scale;
    if (c.airWishCap > 0) {
      // Air strafing: the add-speed test uses the capped wishspeed, the rate
      // uses the full one (PM_Accelerate's control = max(stopspeed, wish)).
      const capped = Math.min(wishspeed, c.airWishCap), before = Math.hypot(ps.velocity[0], ps.velocity[1]);
      if (capped > 0) nativeAccelerate(wishdir, capped, c.airAccelerate * wishspeed / Math.max(c.stopspeed, capped));
      const after = Math.hypot(ps.velocity[0], ps.velocity[1]), limit = Math.max(c.airSpeedCap || Infinity, before);
      if (after > limit) { ps.velocity[0] *= limit / after; ps.velocity[1] *= limit / after; }
    } else nativeAccelerate(wishdir, wishspeed, c.airAccelerate);
    if (pml.groundPlane) ps.velocity = clip(ps.velocity, pml.groundTrace.normal);
    stepSlideMove(true);
  }
  function walkMove(cmd) {
    if (ps.jumping && c.jumpSlowdown) jumpApplySlowdown();
    if (ps.sprint) cmd.rightmove = Math.trunc(cmd.rightmove * c.sprintStrafeSpeedScale);
    if (jumpCheck(cmd)) { airMove(cmd); return; }
    friction();
    const scale = cmdScaleWalk(cmd), f = [pml.forward[0], pml.forward[1], 0], r = [pml.right[0], pml.right[1], 0];
    normalizeTo(f, f); normalizeTo(r, r);
    let wishdir = [0, 0, 0];
    const wishspeed = normalizeTo([cmd.forwardmove * f[0] + cmd.rightmove * r[0], cmd.forwardmove * f[1] + cmd.rightmove * r[1], 0], wishdir) * scale;
    wishdir = projectVelocity(wishdir, pml.groundTrace.normal);
    const accel = ps.stance === 'prone' ? c.proneAccelerate : ps.stance === 'crouch' ? c.duckedAccelerate : c.accelerate;
    nativeAccelerate(wishdir, wishspeed, accel);
    ps.velocity = projectVelocity(ps.velocity, pml.groundTrace.normal);
    stepSlideMove(false);
  }

  function permute(velocity, planes, permutation) {
    const parallel = [];
    for (let i = 0; i < planes.length; i++) {
      parallel[i] = dot(velocity, planes[i]); let j = i;
      for (; j && parallel[i] <= parallel[permutation[j - 1]]; j--) permutation[j] = permutation[j - 1];
      permutation[j] = i;
    }
    return parallel[permutation[0]];
  }
  function slideMove(gravity) {
    let primal = ps.velocity.slice(), endVelocity = ps.velocity.slice();
    if (gravity) {
      endVelocity[2] -= c.gravity * pml.frametime; ps.velocity[2] = (ps.velocity[2] + endVelocity[2]) * .5; primal[2] = endVelocity[2];
      if (pml.groundPlane) ps.velocity = clip(ps.velocity, pml.groundTrace.normal);
    }
    let timeLeft = pml.frametime; const planes = [];
    if (pml.groundPlane) planes.push(pml.groundTrace.normal.slice());
    const first = [0, 0, 0]; normalizeTo(ps.velocity, first); planes.push(first);
    let bump = 0;
    for (; bump < BUMPS; bump++) {
      const end = [ps.origin[0] + timeLeft * ps.velocity[0], ps.origin[1] + timeLeft * ps.velocity[1], ps.origin[2] + timeLeft * ps.velocity[2]];
      const t = playerTrace(ps.origin, end);
      if (t.allSolid) { ps.velocity[2] = 0; return true; }
      if (t.fraction > 0) ps.origin = lerp(ps.origin, end, t.fraction);
      if (t.fraction === 1) break;
      timeLeft -= timeLeft * t.fraction;
      if (planes.length >= OVERCLIP_PLANES) { ps.velocity = [0, 0, 0]; return true; }
      let i = 0;
      for (; i < planes.length; i++) if (dot(t.normal, planes[i]) > .999) { ps.velocity = clip(ps.velocity, t.normal).map((n, k) => n + t.normal[k]); break; }
      if (i < planes.length) continue;
      planes.push(t.normal.slice()); const permutation = [];
      const into = permute(ps.velocity, planes, permutation);
      if (into >= .1) continue;
      let clipV = clip(ps.velocity, planes[permutation[0]]), endClip = clip(endVelocity, planes[permutation[0]]);
      for (let j = 1; j < planes.length; j++) {
        const pj = planes[permutation[j]];
        if (dot(clipV, pj) >= .1) continue;
        clipV = clip(clipV, pj); endClip = clip(endClip, pj);
        const p0 = planes[permutation[0]];
        if (dot(clipV, p0) >= 0) continue;
        const dir = [p0[1] * pj[2] - p0[2] * pj[1], p0[2] * pj[0] - p0[0] * pj[2], p0[0] * pj[1] - p0[1] * pj[0]]; normalizeTo(dir, dir);
        let d = dot(dir, ps.velocity); clipV = dir.map(n => n * d);
        d = dot(dir, endVelocity); endClip = dir.map(n => n * d);
        for (let k = 1; k < planes.length; k++) if (k !== j && dot(clipV, planes[permutation[k]]) < .1) { ps.velocity = [0, 0, 0]; return true; }
      }
      ps.velocity = clipV; endVelocity = endClip;
    }
    if (gravity) ps.velocity = endVelocity;
    if (ps.pmTime) ps.velocity = primal;
    return bump !== 0;
  }
  function settleStep(t) {
    // A flat tread must not keep a hop. Riser clips can leave upward speed;
    // ramps still follow ProjectVelocity.
    if (t.walkable && (t.normal?.[2] ?? 0) >= 0.95) ps.velocity[2] = 0;
    else ps.velocity = projectVelocity(ps.velocity, t.normal);
  }
  function noteStep(beforeZ) {
    const dz = ps.origin[2] - beforeZ;
    if (Math.abs(dz) >= 1) ps.stepZ = dz;
  }
  // Straight down, then a lifted retry when that hit is a riser. Only a
  // walkable plane within `dist` counts. The lift cannot land above `from`.
  function landDown(from, dist) {
    const dest = z => [from[0], from[1], z];
    const take = (top, end, hit) => {
      if (hit.startSolid || hit.allSolid || hit.fraction >= 1 || !hit.walkable) return null;
      const landed = lerp(top, end, hit.fraction);
      if (landed[2] > from[2] + 0.05 || from[2] - landed[2] > dist + 0.05) return null;
      return { origin: landed, trace: hit };
    };
    const floor = dest(from[2] - dist);
    const down = playerTrace(from, floor);
    const direct = take(from, floor, down);
    if (direct) return direct;
    if (down.startSolid || down.allSolid) return null;
    const lift = playerTrace(from, dest(from[2] + dist));
    if (lift.startSolid || lift.allSolid || lift.fraction <= 0) return null;
    const top = lerp(from, dest(from[2] + dist), lift.fraction);
    return take(top, floor, playerTrace(top, floor));
  }
  function acceptLanding(snap, beforeZ, keepZ) {
    ps.origin = snap.origin;
    if (Number.isFinite(keepZ)) ps.velocity[2] = keepZ;
    settleStep(snap.trace);
    noteStep(beforeZ);
    ps.groundEntity = true; pml.groundPlane = pml.walking = true; pml.groundTrace = snap.trace;
  }
  function stepSlideMove(gravity) {
    let fStepAmount = 0, jumping = false;
    const hadGround = pml.groundPlane;
    if (!hadGround && ps.jumping && ps.pmTime) jumpClear();
    const startO = ps.origin.slice(), startV = ps.velocity.slice();
    const bumps = slideMove(gravity);
    // Prone stays on the short cap. Crouch uses the full step, same as stand;
    // the shorter hull is what lets a crouch fit, not a taller step.
    let stepSize = ps.stance === 'prone' ? Math.min(10, c.jumpStepSize) : c.jumpStepSize;
    const downReach = c.jumpStepSize;
    // One tick after leaving the floor, still snap down onto a walkable tread.
    // A rising jump is left alone.
    if (!ps.groundEntity && stairCoyote) {
      const canSnap = !ps.jumping && ps.velocity[2] <= 0;
      stairCoyote = false;
      if (canSnap) {
        const snap = landDown(ps.origin, downReach);
        if (snap) { acceptLanding(snap, ps.origin[2], ps.velocity[2]); return; }
      }
    }
    if (!ps.groundEntity) {
      if (ps.jumping && ps.pmTime) jumpClear();
      if (bumps && ps.jumping) {
        if (ps.jumpOriginZ + c.jumpHeight > startO[2]) {
          stepSize = Math.min(c.jumpStepSize, ps.jumpOriginZ + c.jumpHeight - startO[2]);
          if (stepSize < 1) return;
          jumping = true;
        }
      }
      if (!jumping) return;
    }
    const downO = ps.origin.slice(), downV = ps.velocity.slice();
    const flat = [downO[0] - startO[0], downO[1] - startO[1]];
    if (bumps || pml.groundPlane && pml.groundTrace.normal[2] < .9) {
      const up = [startO[0], startO[1], startO[2] + stepSize + 1];
      const t = playerTrace(startO, up);
      fStepAmount = (stepSize + 1) * t.fraction - 1;
      if (fStepAmount >= 1 && !t.startSolid && !t.allSolid) {
        ps.origin = [up[0], up[1], startO[2] + fStepAmount];
        ps.velocity = startV.slice();
        slideMove(gravity);
      } else fStepAmount = 0;
    }
    if (hadGround || fStepAmount !== 0) {
      const downDist = fStepAmount + (hadGround ? downReach : 0);
      const snap = landDown(ps.origin, downDist);
      if (!snap) { if (fStepAmount !== 0) ps.origin[2] -= fStepAmount; }
      else {
        ps.origin = snap.origin;
        // Keep the ground slide's vertical speed, then drop it on a flat tread.
        if (fStepAmount !== 0) ps.velocity[2] = downV[2];
        settleStep(snap.trace);
      }
    }
    const downDistSq = flat[0] * flat[0] + flat[1] * flat[1];
    const upDx = ps.origin[0] - startO[0], upDy = ps.origin[1] - startO[1];
    const upDistSq = upDx * upDx + upDy * upDy;
    if (downDistSq > upDistSq + 0.01 || jumping && ps.origin[2] >= ps.jumpOriginZ + c.jumpHeight) {
      ps.origin = downO; ps.velocity = downV;
      if (hadGround) {
        const snap = landDown(ps.origin, downReach);
        if (snap) acceptLanding(snap, downO[2], downV[2]);
      }
      return;
    }
    noteStep(downO[2]);
    if (jumping && ps.origin[2] - downO[2] > 0) {
      const heightDiff = ps.jumpOriginZ + c.jumpHeight - ps.origin[2];
      if (heightDiff >= .1) ps.velocity[2] = Math.min(ps.velocity[2], Math.sqrt(heightDiff * 2 * c.gravity)); else ps.velocity[2] = 0;
    }
  }

  // A sweep leaves the feet about a clip epsilon above the floor, and a
  // step-down can leave them on the plane or a unit inside the tread. A
  // zero-length box with mins.z = 0 is then startSolid: the position test
  // counts the floor plane, so the stand check treats the floor as a ceiling
  // and crouch never releases. Shift the sample up by the same skin ground
  // traces use, and keep the head at the real hull top. A low ceiling still
  // overlaps that box. rescue pulls a slightly embedded origin up onto the
  // floor it is already standing on; it does not climb onto a higher plane.
  function hullClear(maxZ, rescue) {
    const skin = 0.25;
    const top = Math.max(skin + 1, maxZ - skin);
    const at = z => [ps.origin[0], ps.origin[1], z];
    const blocked = z => { const t = playerTrace(at(z), at(z), [15, 15, top], MINS); return !!(t.startSolid || t.allSolid); };
    if (!blocked(ps.origin[2] + skin)) return true;
    if (!rescue) return false;
    const lifted = ps.origin[2] + skin + 1;
    if (blocked(lifted)) return false;
    const from = at(lifted), end = at(ps.origin[2] - 1);
    const drop = playerTrace(from, end, [15, 15, top], MINS);
    if (drop.startSolid || drop.allSolid || drop.fraction >= 1 || (drop.normal?.[2] ?? 0) < MIN_WALK_NORMAL) return false;
    const landed = from[2] + (end[2] - from[2]) * drop.fraction;
    if (landed > ps.origin[2] + 1.05) return false;
    ps.origin[2] = landed;
    return true;
  }

  // Rising only tests the shell above the hull already occupied. A full box
  // from the feet is startSolid on the floor skin and on CONTENTS_BODY (the
  // player's own volume), so an open ceiling used to refuse the stand.
  // MASK_PLAYERSOLID keeps CONTENTS_BODY for movement; this probe drops it.
  function shellBlocked(desiredZ) {
    if (!(desiredZ > maxsZ + 0.5)) return false;
    const mask = c.mask & ~CONTENTS_BODY;
    const top = Math.max(maxsZ + 1, desiredZ - 0.25);
    const blocked = origin => {
      ps.traces++;
      const t = trace({ start: origin, end: origin, mins: [-15, -15, maxsZ], maxs: [15, 15, top], mask });
      return !!(t && (t.startSolid || t.allSolid || (t.fraction < 1 && (t.normal?.[2] ?? 1) <= 0)));
    };
    if (!blocked(ps.origin)) return false;
    return blocked([ps.origin[0], ps.origin[1], ps.origin[2] + 1]);
  }

  // PM_CheckDuck subset: rising stances need hull clearance at the current origin.
  function checkStance(desired) {
    if (!STANCE_HULL[desired] || desired === ps.stance) return;
    if (STANCE_HULL[desired].maxsZ > maxsZ && shellBlocked(STANCE_HULL[desired].maxsZ)) return;
    ps.stance = desired; maxsZ = STANCE_HULL[desired].maxsZ;
  }

  function placeSpawn() {
    // GScr placeSpawnpoint: drop the original struct origin onto the floor.
    const start = [ps.origin[0], ps.origin[1], ps.origin[2] + 1], end = [ps.origin[0], ps.origin[1], ps.origin[2] - 256];
    const t = playerTrace(start, end);
    if (t.startSolid || t.allSolid || t.fraction === 1) throw new Error('Original spawn did not land on collision.');
    ps.origin = lerp(start, end, t.fraction);
    return ps.origin.slice();
  }
  const placed = placeSpawn();

  function launchDive() {
    dive = 'start'; diveAt = ps.time; checkStance('prone');
    if (c.diveBoost > 0 || c.diveMaxSpeed > 0) {
      // Arcade launch: carry the sprint speed plus a boost along the view.
      const f = [pml.forward[0], pml.forward[1], 0]; normalizeTo(f, f);
      const speed = Math.min(c.diveMaxSpeed || Infinity, Math.hypot(ps.velocity[0], ps.velocity[1]) + c.diveBoost);
      ps.velocity[0] = f[0] * speed; ps.velocity[1] = f[1] * speed;
    }
    ps.velocity[2] = c.diveUpSpeed > 0 ? c.diveUpSpeed : Math.sqrt(2 * c.gravity * c.jumpHeight);
    ps.groundEntity = false; pml.walking = pml.groundPlane = false; jumpClear(); ps.pmTime = 0;
  }
  function steerDive(rate = c.diveSteer) {
    // Mid-air the dive bends a little toward where the player looks.
    const speed = Math.hypot(ps.velocity[0], ps.velocity[1]);
    if (!(rate > 0) || speed < 1) return;
    const have = Math.atan2(ps.velocity[1], ps.velocity[0]), want = Math.atan2(pml.forward[1], pml.forward[0]);
    const delta = Math.atan2(Math.sin(want - have), Math.cos(want - have)), limit = rate * pml.frametime;
    const turned = have + Math.max(-limit, Math.min(limit, delta));
    ps.velocity[0] = Math.cos(turned) * speed; ps.velocity[1] = Math.sin(turned) * speed;
  }
  function launchSlide() {
    slide = 'slide'; slideAt = ps.time; checkStance('crouch');
    const f = [pml.forward[0], pml.forward[1], 0]; normalizeTo(f, f);
    const speed = Math.min(c.diveMaxSpeed || 460, Math.hypot(ps.velocity[0], ps.velocity[1]) + (c.slideBoost ?? 70));
    ps.velocity[0] = f[0] * speed; ps.velocity[1] = f[1] * speed;
  }
  function pointInLadder(point) {
    const hit = trace({ start: point, end: point, mins: [0, 0, 0], maxs: [0, 0, 0], mask: LADDER_CONTENTS });
    return !!(hit?.startSolid || hit?.allSolid || (hit?.contents & LADDER_CONTENTS));
  }
  // Outward normal: nearest exit of a CONTENTS_LADDER volume, or a ladder face.
  // The nearest side is what a strafe slides off, and what a jump leaves.
  function findLadder(origin) {
    const center = [origin[0], origin[1], origin[2] + 36];
    const ahead = [center[0] + pml.forward[0] * 12, center[1] + pml.forward[1] * 12, center[2]];
    const inside = pointInLadder(center) ? center : pointInLadder(ahead) ? ahead : null;
    if (inside) {
      let best = null, bestD = Infinity;
      for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1], [.7, .7], [-.7, .7], [.7, -.7], [-.7, -.7]]) {
        const n = Math.hypot(x, y);
        for (let d = 4; d <= 96; d += 4) {
          if (!pointInLadder([inside[0] + x * d, inside[1] + y * d, inside[2]])) {
            if (d < bestD) { bestD = d; best = [x / n, y / n, 0]; }
            break;
          }
        }
      }
      if (best) return best;
    }
    const eye = [origin[0], origin[1], origin[2] + 40];
    const end = [eye[0] + pml.forward[0] * 32, eye[1] + pml.forward[1] * 32, eye[2]];
    const face = playerTrace(eye, end, [4, 4, 4], [-4, -4, -4]);
    const flagged = (face.surfaceFlags & LADDER_CONTENTS) || (face.contents & LADDER_CONTENTS);
    if (face.fraction < 1 && flagged && Math.abs(face.normal?.[2] ?? 0) < .35) {
      const n = Math.hypot(face.normal[0], face.normal[1]) || 1;
      return [face.normal[0] / n, face.normal[1] / n, 0];
    }
    return null;
  }
  function ladderMove(cmd, normal) {
    // Vector climb: velocity is the look itself times ladder speed. Forward
    // while looking up goes up at sin(pitch); looking down goes down. Strafe
    // is along the face, so walking off the side leaves the volume. The
    // into-face part of the look is dropped, then a light stick holds the rungs.
    const pitch = pml.pitch ?? 0, cp = Math.cos(pitch), sp = Math.sin(pitch);
    const look = [pml.forward[0] * cp, pml.forward[1] * cp, -sp];
    const wishF = cmd.forwardmove / 127, wishR = cmd.rightmove / 127;
    const right = [-normal[1], normal[0], 0];
    let vx = look[0] * wishF + right[0] * wishR, vy = look[1] * wishF + right[1] * wishR, vz = look[2] * wishF;
    const into = vx * normal[0] + vy * normal[1];
    if (into < 0) { vx -= normal[0] * into; vy -= normal[1] * into; }
    const speed = c.ladderSpeed ?? 210;
    const cap = speed * Math.min(1, Math.hypot(wishF, wishR));
    vx *= speed; vy *= speed; vz *= speed;
    const mag = Math.hypot(vx, vy, vz);
    if (cap < 1 || mag < 1e-4) vx = vy = vz = 0;
    else if (mag > cap) { const s = cap / mag; vx *= s; vy *= s; vz *= s; }
    ps.velocity = [vx - normal[0] * 14, vy - normal[1] * 14, vz];
    ps.groundEntity = false; pml.walking = pml.groundPlane = false;
    slideMove(false);
    onLadder = true; ladderNormal = normal;
    if (ps.velocity[2] > 40 && !pointInLadder([ps.origin[0], ps.origin[1], ps.origin[2] + 68])) {
      const ahead = [ps.origin[0] - normal[0] * 20, ps.origin[1] - normal[1] * 20, ps.origin[2] + 16];
      const floor = playerTrace(ahead, [ahead[0], ahead[1], ahead[2] - 36], [12, 12, 42], [-12, -12, 0]);
      if (!floor.startSolid && floor.fraction < 1 && floor.normal[2] > .7) {
        const land = [ahead[0], ahead[1], ahead[2] - 36 * floor.fraction];
        const step = playerTrace(ps.origin, land, [12, 12, 42], [-12, -12, 0]);
        if (!step.startSolid && step.fraction > .9) { ps.origin = land; ps.velocity = [0, 0, 0]; onLadder = false; ladderNormal = null; }
      }
    }
  }

  return {
    spawn: { ...spawn, placedOrigin: placed },
    get traces() { return ps.traces; },
    step(packet, dt) {
      if (!(dt > 0 && dt <= .066)) throw new Error('Kino Pmove expects a command slice of at most 66 ms.');
      ps.time += dt * 1000;
      ps.stepZ = 0;
      if (ps.pmTime) { ps.pmTime = Math.max(0, ps.pmTime - dt * 1000); if (!ps.pmTime && ps.groundEntity) jumpClear(); }
      pml = { frametime: dt, pitch: packet.pitch ?? 0, forward: packet.forward ?? [Math.cos(packet.yaw), Math.sin(packet.yaw), 0], right: packet.right ?? [Math.sin(packet.yaw), -Math.cos(packet.yaw), 0], groundPlane: false, walking: false, groundTrace: null };
      if (noclipOn) {
        const speed = c.speed * (packet.sprint ? 1.5 : 1);
        const f = pml.forward, r = pml.right, my = packet.moveY ?? 0, mx = packet.moveX ?? 0;
        const up = packet.jump ? 1 : packet.stance === 'crouch' ? -1 : 0;
        ps.velocity = [f[0] * my * speed + r[0] * mx * speed, f[1] * my * speed + r[1] * mx * speed, ((f[2] ?? 0) * my + up) * speed];
        ps.origin = [0, 1, 2].map(i => ps.origin[i] + ps.velocity[i] * dt);
        ps.groundEntity = false; pml.walking = pml.groundPlane = false; onLadder = false;
        stairCoyote = false;
        return this.getState();
      }
      const jumpPressed = !!(packet.jumpRequested ?? packet.jump);
      if (jumpPressed) lastJumpPress = ps.time;
      // Arcade: a buffered press or a held jump (packet.jump) also counts.
      const jump = jumpPressed || ps.time - lastJumpPress <= c.jumpBufferMs || c.autoBunnyhop && !!packet.jump;
      const cmd = { forwardmove: Math.round(Math.max(-1, Math.min(1, packet.moveY ?? 0)) * 127), rightmove: Math.round(Math.max(-1, Math.min(1, packet.moveX ?? 0)) * 127), jump, ads: !!packet.ads };
      groundTrace();
      const beganWalking = !!pml.walking;
      const finish = () => { stairCoyote = beganWalking; return this.getState(); };
      // Jump on a ladder hops backward off the face and does not mantle it.
      if (onLadder && packet.jumpRequested) {
        const n = ladderNormal ?? [-pml.forward[0], -pml.forward[1], 0];
        const nl = Math.hypot(n[0], n[1]) || 1;
        ps.velocity = [n[0] / nl * (c.ladderJump ?? 270), n[1] / nl * (c.ladderJump ?? 270), c.ladderJumpUp ?? 180];
        ps.groundEntity = false; pml.walking = pml.groundPlane = false;
        ps.sprint = false; sprintMs = 0; onLadder = false; ladderNormal = null;
        ladderGrace = ps.time + 320; mantleLock = ps.time + 280; jumpClear();
        slideMove(true);
        groundTrace();
        return finish();
      }
      // Held jump is for auto-hop only. A mantle requires a fresh press after
      // releasing jump, so skimming a ledge cannot interrupt a bunnyhop.
      if (!mantle && ps.time >= mantleLock && dive === 'none' && slide === 'none' && !onLadder && jumpPressed && cmd.forwardmove > 0 && ps.stance === 'stand' && !packet.diveRequested && !packet.slideRequested) {
        mantle = findMantle({ origin: ps.origin, forward: pml.forward, trace, mask: c.mask });
        if (mantle) { ps.sprint = false; sprintMs = 0; ps.velocity = [0, 0, 0]; jumpClear(); ps.pmTime = 0; }
      }
      if (mantle) {
        mantle.elapsed += dt;
        const next = mantlePosition(mantle, mantle.elapsed), t = playerTrace(ps.origin, next, mantle.hull, mantle.hullMins);
        if (t.startSolid || t.allSolid || t.fraction < .999) mantle = null;
        else { ps.origin = next; if (mantle.elapsed >= mantle.duration) mantle = null; }
        ps.velocity = [0, 0, 0]; ps.sprint = false; onLadder = false; ladderNormal = null;
        groundTrace();
        return finish();
      }
      if (packet.jumpRequested) ladderGrace = ps.time + 280;
      onLadder = false;
      const ladder = ps.time < ladderGrace || dive !== 'none' || slide !== 'none' ? null : findLadder(ps.origin);
      if (ladder) {
        ps.sprint = false; sprintMs = 0;
        if (ps.stance !== 'stand') checkStance('stand');
        ladderMove(cmd, ladder);
        groundTrace();
        return finish();
      }
      ladderNormal = null;
      if (dive === 'none' && slide === 'none' && packet.diveRequested && !cmd.ads && pml.walking && ps.sprint && sprintMs >= c.diveStartupMs && ps.time - lastDiveEnd >= c.diveCooldownMs && cmd.forwardmove > 0 && Math.hypot(ps.velocity[0], ps.velocity[1]) >= c.speed * .8) launchDive();
      if (slide === 'none' && dive === 'none' && packet.slideRequested && !cmd.ads && pml.walking && ps.sprint && sprintMs >= (c.diveStartupMs ?? 0) && cmd.forwardmove > 0 && Math.hypot(ps.velocity[0], ps.velocity[1]) >= c.speed * .75) launchSlide();
      checkStance(dive !== 'none' ? 'prone' : slide !== 'none' ? 'crouch' : packet.stance ?? ps.stance);
      if (squeeze && dive === 'none' && hullClear(maxsZ, false)) squeeze = false;
      // Arcade: sprint (or jump) out of the belly slide straight to standing,
      // keeping the slide's momentum, so the next dive can chain right away.
      if (dive === 'recover' && c.diveSprintOutMs >= 0 && ps.time - landedAt >= c.diveSprintOutMs && cmd.forwardmove > 0 && ((packet.sprintHeld ?? packet.sprint) || cmd.jump)) {
        checkStance('stand');
        if (ps.stance === 'stand') { dive = 'none'; squeeze = false; lastDiveEnd = ps.time - c.diveCooldownMs; sprintMs = c.diveStartupMs; }
      }
      ps.sprint = dive === 'none' && slide === 'none' && !cmd.ads && !!packet.sprint && pml.walking && cmd.forwardmove > 0 && ps.stance === 'stand';
      sprintMs = ps.sprint ? sprintMs + dt * 1000 : 0;
      if (dive === 'start' || dive === 'airborne') {
        if (ps.time - diveAt >= 60) dive = 'airborne';
        steerDive(); slideMove(true);
      } else if (slide === 'slide') {
        // G-slide: a fresh jump cancels the grounded slide and launches from
        // its current horizontal velocity. Clearance still has to allow the
        // standing hull; holding jump cannot repeatedly relaunch in mid-air.
        if (packet.jumpRequested && pml.walking) {
          checkStance('stand');
          if (ps.stance === 'stand' && jumpCheck(cmd)) {
            slide = 'none'; ps.sprint = false;
            airMove(cmd); groundTrace();
            return finish();
          }
        }
        steerDive(c.slideSteer ?? 2.6);
        friction(c.slideFriction ?? 1.35);
        // A grounded slide takes the same stair step as a walk, so a curb
        // does not eat the boost. In the air it stays a plain slide.
        if (pml.walking) stepSlideMove(false); else slideMove(true);
        const slow = Math.hypot(ps.velocity[0], ps.velocity[1]) < (c.slideMinSpeed ?? 100);
        if (slow || ps.time - slideAt >= (c.slideDurationMs ?? 720)) slide = 'none';
      } else if (dive === 'recover') {
        friction(c.diveSlideFriction > 0 ? c.diveSlideFriction : c.friction); slideMove(!pml.walking);
        if (ps.time - landedAt >= c.diveSlideMs + c.diveRecoverMs) {
          dive = 'none'; lastDiveEnd = ps.time;
          squeeze = !hullClear(STANCE_HULL.prone.maxsZ, false);
        }
      } else if (pml.walking) walkMove(cmd); else airMove(cmd);
      groundTrace();
      if ((dive === 'start' || dive === 'airborne') && pml.walking) { dive = 'recover'; landedAt = ps.time; }
      // Rise again after the move when the command is still asking to stand.
      // Walking out from under a header, or a slide that ended on this tick,
      // does not wait an extra frame. Lowering is left to the start of the
      // next tick so a sprint-out or jump that just stood up is not undone
      // by a prone/crouch command that was only the dive or the slide.
      if (dive === 'none' && slide === 'none') {
        const asked = packet.stance ?? ps.stance;
        if ((STANCE_HULL[asked]?.maxsZ ?? 0) > maxsZ) checkStance(asked);
      }
      if (!ps.origin.every(Number.isFinite) || !ps.velocity.every(Number.isFinite)) throw new Error('Kino Pmove produced a non-finite player state.');
      return finish();
    },
    getState() {
      // The collision hull goes prone immediately for clearance, but the eye
      // follows the launch arc before settling into the low landing pose.
      const diveAir = dive === 'start' || dive === 'airborne';
      const eyeHeight = diveAir ? STANCE_HULL.prone.view + (STANCE_HULL.stand.view - STANCE_HULL.prone.view) * Math.max(0, 1 - (ps.time - diveAt) / 420) : STANCE_HULL[ps.stance].view;
      return { position: ps.origin.slice(), velocity: ps.velocity.slice(), grounded: !!(pml?.walking ?? true), stance: ps.stance, sprint: ps.sprint, dive, slide, ladder: onLadder, mantling: !!mantle, mantleProgress: mantle ? mantle.elapsed / mantle.duration : 0, adsAllowed: dive === 'none' && slide === 'none' && !mantle, eyeHeight, stepZ: ps.stepZ || 0, spawnEpoch };
    },
    // JSON-safe resume blob. Dedicated snapshots carry it so a client can
    // drop acknowledged inputs and replay the rest from the server pose.
    checkpoint() {
      const num = n => Number.isFinite(n) ? n : null;
      return {
        origin: ps.origin.slice(), velocity: ps.velocity.slice(), stance: ps.stance, groundEntity: !!ps.groundEntity,
        jumping: !!ps.jumping, pmTime: ps.pmTime, jumpOriginZ: ps.jumpOriginZ, jumpTime: num(ps.jumpTime), sprint: !!ps.sprint, time: ps.time, maxsZ,
        dive, diveAt, landedAt, lastDiveEnd: num(lastDiveEnd), sprintMs, lastJumpPress: num(lastJumpPress), slide, slideAt, ladderGrace,
        onLadder: !!onLadder, ladderNormal: ladderNormal ? ladderNormal.slice() : null, mantleLock, squeeze: !!squeeze, stairCoyote: !!stairCoyote, spawnEpoch,
        mantle: mantle ? JSON.parse(JSON.stringify(mantle)) : null,
      };
    },
    restore(state = {}) {
      const origin = state.origin ?? state.position;
      if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite)) throw new Error('Movement checkpoint is missing a position.');
      const velocity = Array.isArray(state.velocity) && state.velocity.length === 3 && state.velocity.every(Number.isFinite) ? state.velocity : [0, 0, 0];
      ps.origin = origin.slice(); ps.velocity = velocity.slice();
      ps.stance = STANCE_HULL[state.stance] ? state.stance : 'stand';
      ps.groundEntity = !!state.groundEntity; ps.jumping = !!state.jumping; ps.pmTime = Number.isFinite(state.pmTime) ? state.pmTime : 0;
      ps.jumpOriginZ = Number.isFinite(state.jumpOriginZ) ? state.jumpOriginZ : 0;
      ps.jumpTime = Number.isFinite(state.jumpTime) ? state.jumpTime : -1e9;
      ps.sprint = !!state.sprint; ps.time = Number.isFinite(state.time) ? state.time : 0;
      maxsZ = Number.isFinite(state.maxsZ) ? state.maxsZ : STANCE_HULL[ps.stance].maxsZ;
      dive = ['none', 'start', 'airborne', 'recover'].includes(state.dive) ? state.dive : 'none';
      diveAt = Number.isFinite(state.diveAt) ? state.diveAt : 0; landedAt = Number.isFinite(state.landedAt) ? state.landedAt : 0;
      lastDiveEnd = Number.isFinite(state.lastDiveEnd) ? state.lastDiveEnd : -Infinity;
      sprintMs = Number.isFinite(state.sprintMs) ? state.sprintMs : 0;
      lastJumpPress = Number.isFinite(state.lastJumpPress) ? state.lastJumpPress : -Infinity;
      slide = state.slide === 'slide' ? 'slide' : 'none'; slideAt = Number.isFinite(state.slideAt) ? state.slideAt : 0;
      ladderGrace = Number.isFinite(state.ladderGrace) ? state.ladderGrace : 0; onLadder = !!state.onLadder;
      ladderNormal = Array.isArray(state.ladderNormal) && state.ladderNormal.length === 3 ? state.ladderNormal.slice() : null;
      mantleLock = Number.isFinite(state.mantleLock) ? state.mantleLock : 0; squeeze = !!state.squeeze;
      stairCoyote = !!state.stairCoyote; ps.stepZ = 0;
      if (Number.isInteger(state.spawnEpoch) && state.spawnEpoch > 0) spawnEpoch = state.spawnEpoch;
      mantle = state.mantle ? JSON.parse(JSON.stringify(state.mantle)) : null;
      pml = { walking: ps.groundEntity, groundPlane: ps.groundEntity };
    },
    resetInput() { ps.sprint = false; sprintMs = 0; },
    setNoclip(on) { noclipOn = !!on; if (noclipOn) { ps.groundEntity = false; ps.velocity = [0, 0, 0]; } return noclipOn; },
    setTuning(next = {}) {
      const previous = {};
      for (const key of ['gravity', 'accelerate', 'airAccelerate', 'friction', 'jumpStepSize']) if (Number.isFinite(next[key])) { previous[key] = c[key]; c[key] = next[key]; }
      return previous;
    },
    // Test/debug only (loopback preview hook): drop the hull at an origin.
    // Drops to the first floor below the spot, starting the trace as low as
    // possible (up to 512 units above, for spots inside floors or props).
    teleport(origin) {
      if (origin?.length !== 3 || !origin.every(Number.isFinite)) throw new Error('Invalid teleport origin.');
      for (const lift of [1, 32, 64, 128, 256, 512]) {
        const start = [origin[0], origin[1], origin[2] + lift], end = [origin[0], origin[1], origin[2] - 512], t = playerTrace(start, end);
        if (t.startSolid || t.allSolid || t.fraction === 1) continue;
        ps.origin = lerp(start, end, t.fraction); ps.velocity = [0, 0, 0]; ps.groundEntity = false; ps.stepZ = 0;
        dive = 'none'; slide = 'none'; onLadder = false; ladderNormal = null; mantle = null; squeeze = false; sprintMs = 0; stairCoyote = false;
        spawnEpoch++;
        checkStance('stand');
        return ps.origin.slice();
      }
      throw new Error('No collision floor within 512 units of the teleport spot.');
    },
    // Dedicated respawn and a round reset share this epoch with prediction.
    // A crouch that survived death is dropped unless the ceiling still blocks it.
    noteSpawn(epoch) {
      spawnEpoch = Number.isInteger(epoch) && epoch > 0 ? epoch : spawnEpoch + 1;
      dive = 'none'; slide = 'none'; squeeze = false; mantle = null; onLadder = false; ladderNormal = null;
      checkStance('stand');
      return spawnEpoch;
    },
  };
}
