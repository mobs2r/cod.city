import { aimOffsets, thirdPersonAim, thirdPersonCameraPose } from './third-person-camera.mjs';

const ACTIONS = ['jump', 'crouch', 'crouchHold', 'prone', 'sprint', 'reload', 'use', 'melee', 'pause', 'fire', 'ads', 'switchWeapon', 'readyKnife', 'readyGrenade', 'drop', 'throwLethal', 'throwTactical', 'placeEquipment','usePill','underbarrel'];
const STANCES = new Set(['stand', 'crouch', 'prone']), DIVES = new Set(['none', 'start', 'airborne', 'recover']);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const angle = value => Math.atan2(Math.sin(value), Math.cos(value));
const finiteVector = value => value?.length === 3 && Array.from(value).every(Number.isFinite);

function movementState(state) {
  if (!state || !finiteVector(state.position) || !finiteVector(state.velocity) || typeof state.grounded !== 'boolean' || !STANCES.has(state.stance) || typeof state.sprint !== 'boolean' || !DIVES.has(state.dive) || !Number.isFinite(state.eyeHeight) || state.eyeHeight < 0 || state.eyeHeight > 10000) throw new Error('Movement adapter must return an authoritative player state.');
  return { ...state, position: Array.from(state.position), velocity: Array.from(state.velocity) };
}

// PC command/camera layer only. The injected adapter owns position, velocity,
// hull traces, stance clearance, sprint eligibility, gravity, jump and dive.
// Native acceleration/clipVelocity and Kino box traces are available, but they
// are NOT a complete Pmove adapter. Refuse to substitute free-flight physics.
// step(command, dt) and getState() must be synchronous; worker integrations run
// this controller beside their native movement code and post camera snapshots.
export class FPSController {
  constructor({ movement, fixedStep = 1 / 120, maxFrame = .25, maxSteps = 32, yaw = 0, pitch = 0, pitchLimit = Math.PI / 2 - .01, hipFov = 78, adsFov = 55, adsInSeconds = .1, adsOutSeconds = .1, eyeResponseSeconds = .08, proneHoldSeconds = .35, sprintFovKick = 6, diveFovKick = 10, fovKickSeconds = .18 } = {}) {
    if (!movement || typeof movement.step !== 'function' || typeof movement.getState !== 'function') throw new Error('FPS controller requires an actual movement/collision adapter.');
    if (![fixedStep, maxFrame, pitchLimit, hipFov, adsFov, adsInSeconds, adsOutSeconds, eyeResponseSeconds, proneHoldSeconds, fovKickSeconds].every(n => Number.isFinite(n) && n > 0) || ![sprintFovKick, diveFovKick].every(n => Number.isFinite(n) && n >= 0 && n < 40) || fixedStep > .066 || fixedStep < .001 || maxFrame > 1 || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 240 || pitchLimit >= Math.PI / 2 || hipFov >= 180 || adsFov >= 180 || !Number.isFinite(yaw) || !Number.isFinite(pitch)) throw new Error('Invalid FPS controller settings.');
    Object.assign(this, { movement, fixedStep, maxFrame, maxSteps, pitchLimit, hipFov, adsFov, adsInSeconds, adsOutSeconds, eyeResponseSeconds, proneHoldSeconds, sprintFovKick, diveFovKick, fovKickSeconds });
    this.fovKick = 0;
    this.state = movementState(movement.getState());
    this.yaw = angle(yaw); this.pitch = clamp(pitch, -pitchLimit, pitchLimit);
    this.eyeHeight = this.state.eyeHeight; this.viewOriginZ = this.state.position[2]; this.stairEase = 0; this.adsBlend = 0; this.ads = false;
    this.thirdPerson = false; this.shoulder = 1; this.viewPolicy = { mode: 'allow' }; this.timescale = 1;
    this.thirdPerson = false; this.thirdPersonAllowed = false; this.shoulder = 1; this.timescale = 1;
    this.accumulator = 0; this.elapsed = 0; this.droppedSeconds = 0;
    this.pending = new Set(); this.previousHeld = {}; this.inputResetSerial = null;
    this.desiredStance = this.state.stance; this.holdStance = null; this.standAfterHold = false; this.crouchHeld = 0; this.longCrouch = false;this.diveHoldConsumed=false;this.proneJumpConsumed=false;
    this.spawnEpoch = null;
    this.disposed = false; this.failed = false; this.aim = { yaw: 0, pitch: 0 }; this.pointer = null;
  }
  reset() {
    this.accumulator = 0; this.pending.clear(); this.previousHeld = {};
    this.desiredStance = this.holdStance ?? this.desiredStance; this.holdStance = null; this.standAfterHold = false; this.crouchHeld = 0; this.longCrouch = false;this.diveHoldConsumed=false;this.proneJumpConsumed=false;
    this.ads = false; this.adsBlend = 0;
    this.movement.resetInput?.();
  }
  dispose() { if (this.disposed) return; this.reset(); this.disposed = true; }
  // Hip FOV stays on the controller. Ads FOV still comes from the weapon each frame.
  setHipFov(value) {
    if (!Number.isFinite(value) || value < 50 || value > 130) return false;
    this.hipFov = value;
    return true;
  }
  viewAllowsThirdPerson() { return this.viewPolicy?.mode !== 'first'; }
  setViewPolicy(policy) {
    this.viewPolicy = { mode: policy?.mode === 'first' ? 'first' : 'allow' };
    if (this.viewPolicy.mode === 'first') this.thirdPerson = false;
    return this.viewPolicy;
  }
  // The server policy wins. A local call cannot turn the camera around a
  // corner the match has forced back to the eyes.
  setThirdPerson(on) {
    if (on && !this.viewAllowsThirdPerson()) { this.thirdPerson = false; return false; }
    this.thirdPerson = !!on;
    return this.thirdPerson;
  }
  swapShoulder() { this.shoulder = this.shoulder < 0 ? 1 : -1; return this.shoulder; }
  cameraTrace() {
    const fn = this.movement?.cameraTrace ?? this.movement?.trace;
    return typeof fn === 'function' ? fn : null;
  }
  setThirdPerson(on) { this.thirdPerson = !!on; return this.thirdPerson && this.thirdPersonAllowed; }
  // The server (or a private host) owns this. A local preference cannot move the eye.
  setThirdPersonAllowed(on) { this.thirdPersonAllowed = !!on; return this.thirdPersonAllowed; }
  setShoulder(side) { this.shoulder = side < 0 ? -1 : 1; return this.shoulder; }
  setTimescale(scale) {
    if (!Number.isFinite(scale) || scale < 0.1 || scale > 5) return false;
    this.timescale = scale;
    return true;
  }
  advance(command = {}, dt = 0) {
    if (this.disposed || this.failed) throw new Error('FPS controller is unavailable; recreate it after a movement failure.');
    if (!Number.isFinite(dt) || dt < 0 || ![command.moveX ?? 0, command.moveY ?? 0, command.yawDelta ?? 0, command.pitchDelta ?? 0].every(Number.isFinite)) throw new Error('Invalid FPS command/timestep.');
    if (command.resetSerial !== undefined && command.resetSerial !== this.inputResetSerial) { this.reset(); this.inputResetSerial = command.resetSerial; }
    if (command.active === false || command.pressed?.pause) { this.reset(); return this.snapshot(0, [], true); }
    // Retail axes are Z-up: positive yaw turns left, positive pitch looks down.
    this.yaw = angle(this.yaw - (command.yawDelta ?? 0));
    this.pitch = clamp(this.pitch + (command.pitchDelta ?? 0), -this.pitchLimit, this.pitchLimit);
    // Wii pointer aim: angular offset of the reticle from the view centre.
    this.aim = { yaw: Number.isFinite(command.aimYaw) ? command.aimYaw : 0, pitch: Number.isFinite(command.aimPitch) ? command.aimPitch : 0 };
    this.pointer = command.pointer && Number.isFinite(command.pointer.x) && Number.isFinite(command.pointer.y) ? { x: command.pointer.x, y: command.pointer.y } : null;
    if (command.pressed?.thirdPerson) this.setThirdPerson(!this.thirdPerson);
    if (command.pressed?.shoulder) this.swapShoulder();
    // Solve the crosshair from the camera, then hand the weapon the angles
    // that leave the eye. One tick of lag matches the rest of the command.
    this.aimCorrection = null;
    if (this.thirdPerson && !this.pointer) {
      const eye = [this.state.position[0], this.state.position[1], this.viewOriginZ + this.eyeHeight];
      const pose = thirdPersonCameraPose({ eye, yaw: this.yaw, pitch: this.pitch, shoulder: this.shoulder, ads: this.adsBlend, trace: this.cameraTrace() });
      const solved = pose && thirdPersonAim({ camera: pose.position, forward: pose.forward, eye, trace: this.cameraTrace() });
      if (solved) this.aimCorrection = aimOffsets(this.yaw, this.pitch, solved.yaw, solved.pitch);
    }
    let moveX = clamp(command.moveX ?? 0, -1, 1), moveY = clamp(command.moveY ?? 0, -1, 1);
    const magnitude = Math.hypot(moveX, moveY); if (magnitude > 1) { moveX /= magnitude; moveY /= magnitude; }
    const held = Object.fromEntries(ACTIONS.map(name => [name, !!command[name]]));
    for (const name of ACTIONS) if (command.pressed?.[name] ?? (held[name] && !this.previousHeld[name])) this.pending.add(name);
    this.previousHeld = held;
    const scaled = dt * this.timescale;
    const elapsed = Math.min(scaled, this.maxFrame); this.droppedSeconds += scaled - elapsed; this.accumulator += elapsed;
    const actions = []; let steps = 0;
    this.frameStepZ = 0; this.stairAware = false;
    try {
      while (this.accumulator + 1e-10 >= this.fixedStep && steps < this.maxSteps) {
        const pressed = Object.fromEntries(ACTIONS.map(name => [name, this.pending.has(name)]));
        this.pending.clear();
        // A respawn, teleport, or round reset bumps spawnEpoch. The first
        // value is adopted as-is. A later change stands unless crouch is held.
        const epoch = this.movement.getState()?.spawnEpoch;
        if (epoch !== undefined && epoch !== null) {
          if (this.spawnEpoch === null) this.spawnEpoch = epoch;
          else if (epoch !== this.spawnEpoch) {
            this.spawnEpoch = epoch;
            if (!held.crouchHold) { this.desiredStance = 'stand'; this.holdStance = null; this.standAfterHold = false; }
          }
        }
        // Keyboard Ctrl holds a crouch; controller/Wii C can still long-hold
        // into prone. A stationary Ctrl press never requests a slide.
        this.crouchHeld = held.crouch&&!held.crouchHold ? this.crouchHeld + this.fixedStep : 0;
        if (!held.crouch) this.longCrouch = false;
        const longProne = !this.longCrouch && this.crouchHeld + 1e-10 >= this.proneHoldSeconds;
        if (longProne) this.longCrouch = true;
        const canBoost = this.state.grounded && this.state.dive === 'none' && (this.state.slide ?? 'none') === 'none' && !this.state.ladder && moveY > 0 && !held.ads && (this.state.sprint || held.sprint && this.state.stance === 'stand');
        // Sprint + Ctrl slides. Sprint + Z dolphin-dives; Z otherwise prones.
        const slideRequested = canBoost && pressed.crouch;
        const diveRequested = canBoost && pressed.prone;
        const slidingNow = (this.state.slide ?? 'none') !== 'none';
        const divingNow = this.state.dive !== 'none';
        // Snapshot the stance before a slide rewrites it. Capturing after
        // that rewrite stored 'crouch', so releasing Ctrl kept asking to
        // crouch and the stand check never ran again.
        if (held.crouchHold) this.standAfterHold = false;
        if ((pressed.crouch && !held.crouchHold) || pressed.prone) this.standAfterHold = false;
        if (held.crouchHold && this.holdStance === null && !this.diveHoldConsumed && !divingNow) this.holdStance = this.desiredStance;
        if (!held.crouchHold && this.holdStance !== null) {
          const back = this.holdStance;
          this.holdStance = null;
          if (back === 'stand') this.standAfterHold = true;
          if (!slidingNow && !divingNow) this.desiredStance = back;
        }
        if(!held.crouchHold)this.diveHoldConsumed=false;
        if(diveRequested&&held.crouchHold)this.diveHoldConsumed=true;
        if (slideRequested) { this.desiredStance = 'crouch'; this.longCrouch = true; }
        else if (diveRequested) this.desiredStance = 'prone';
        else if (pressed.prone || longProne) this.desiredStance = this.state.stance === 'prone' && !longProne ? 'stand' : 'prone';
        else if (pressed.crouch&&!held.crouchHold) this.desiredStance = this.state.stance === 'crouch' ? 'stand' : 'crouch';
        if (held.crouchHold&&!this.diveHoldConsumed&&this.state.dive==='none') this.desiredStance = 'crouch';
        if(!held.jump)this.proneJumpConsumed=false;
        if(pressed.jump&&this.state.stance==='prone'&&this.state.dive==='none'){this.desiredStance='stand';this.proneJumpConsumed=true;}
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw), wish = [c * moveY + s * moveX, s * moveY - c * moveX, 0], wishMagnitude = Math.hypot(moveX, moveY);
        const packet = { ...held, jump:held.jump&&!this.proneJumpConsumed, moveX, moveY, yaw: this.yaw, pitch: this.pitch,
          forward: [c, s, 0], right: [s, -c, 0], wishDirection: wishMagnitude ? wish.map(n => n / wishMagnitude) : [0, 0, 0], wishMagnitude,
          stance: this.desiredStance, sprint: held.sprint && moveY > 0 && !held.ads && this.desiredStance === 'stand' && this.state.dive === 'none',
          // Raw sprint intent, so movement can let the player sprint out of a dive.
          sprintHeld: held.sprint && moveY > 0 && !held.ads,
          jumpRequested: pressed.jump&&!this.proneJumpConsumed, diveRequested, slideRequested, pressed,
          aimYaw: this.aimCorrection ? this.aimCorrection.aimYaw : this.aim.yaw,
          aimPitch: this.aimCorrection ? this.aimCorrection.aimPitch : this.aim.pitch,
          view: this.thirdPerson ? 'third' : 'first' };
        // A quick click released between two movement ticks still occupies
        // one native command; holding a button continues through later ticks.
        for (const action of ['fire', 'reload', 'use', 'melee', 'switchWeapon', 'readyKnife', 'readyGrenade', 'drop', 'throwLethal', 'throwTactical', 'placeEquipment']) packet[action] ||= pressed[action];
        const result = this.movement.step(packet, this.fixedStep);
        if (result?.then) throw new Error('FPS movement must run synchronously beside the native runtime.');
        // Preserve the authored orientation when Claude's cinematic hands
        // control back to the shared gameplay controller.
        if (result?.viewAngles) {
          const [yaw, pitch] = result.viewAngles;
          if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) throw Error('Invalid camera handoff.');
          this.yaw = angle(yaw); this.pitch = clamp(pitch, -this.pitchLimit, this.pitchLimit);
        }
        const priorDive = this.state.dive, priorSlide = this.state.slide ?? 'none';
        this.state = movementState(result ?? this.movement.getState());
        if (Number.isFinite(this.state.stepZ)) { this.stairAware = true; this.frameStepZ += this.state.stepZ; }
        if (this.state.slide && this.state.slide !== 'none') this.desiredStance = 'crouch';
        else if (this.state.dive !== 'none') this.desiredStance = 'prone';
        // A dive that ends standing (sprint/jump out) keeps the player up.
        // A toggle slide ends crouched. A hold that was already released
        // asks to stand, and keeps asking on later ticks until clearance
        // succeeds (a header, a stair, a ladder).
        else if (priorDive !== 'none') this.desiredStance = this.state.stance;
        else if (priorSlide !== 'none') this.desiredStance = this.standAfterHold && !held.crouchHold ? 'stand' : this.state.stance;
        else if (this.standAfterHold && !held.crouchHold && this.desiredStance !== 'prone') this.desiredStance = 'stand';
        if (this.state.fireAccepted || this.state.reloadAccepted) actions.push({ fireAccepted: !!this.state.fireAccepted, reloadAccepted: !!this.state.reloadAccepted });
        this.accumulator = Math.max(0, this.accumulator - this.fixedStep); this.elapsed += this.fixedStep; steps++;
      }
    } catch (error) { this.failed = true; this.reset(); throw error; }
    if (this.accumulator >= this.fixedStep) {
      const dropped = Math.floor(this.accumulator / this.fixedStep) * this.fixedStep;
      this.accumulator -= dropped; this.droppedSeconds += dropped;
    }
    this.ads = held.ads && this.state.adsAllowed !== false && !this.state.mantling && !this.state.sprint && this.state.dive === 'none' && (this.state.slide ?? 'none') === 'none';
    for (const key of ['adsFov', 'adsInSeconds', 'adsOutSeconds']) if (Number.isFinite(this.state[key]) && this.state[key] > 0 && this.state[key] < (key === 'adsFov' ? 180 : 60)) this[key] = this.state[key];
    const response = this.ads ? this.adsInSeconds : this.adsOutSeconds;
    this.adsBlend = clamp(this.adsBlend + (this.ads ? 1 : -1) * elapsed / response, 0, 1);
    this.eyeHeight += (this.state.eyeHeight - this.eyeHeight) * -Math.expm1(-3 * elapsed / this.eyeResponseSeconds);
    const originZ = this.state.position[2], dz = originZ - this.viewOriginZ;
    const easeOk = this.state.grounded && this.state.dive === 'none' && (this.state.slide ?? 'none') === 'none';
    // Stair-aware movement eases only the snap, so a ramp does not lag the
    // eye. Adapters that do not report stepZ keep the previous grounded ease.
    if (this.stairAware) {
      const speed = Math.hypot(this.state.velocity[0] ?? 0, this.state.velocity[1] ?? 0);
      const tau = speed > 250 ? Math.max(0.03, this.eyeResponseSeconds * (250 / speed)) : this.eyeResponseSeconds;
      if (!easeOk) this.stairEase = 0;
      else if (Math.abs(this.frameStepZ) >= 1 && Math.abs(this.frameStepZ) <= 20) this.stairEase = clamp(this.stairEase - this.frameStepZ, -20, 20);
      if (this.stairEase) {
        const blend = -Math.expm1(-3 * elapsed / tau);
        this.stairEase += -this.stairEase * blend;
        if (Math.abs(this.stairEase) < 0.05) this.stairEase = 0;
      }
      this.viewOriginZ = originZ + this.stairEase;
    } else if (easeOk && Math.abs(dz) <= 20) this.viewOriginZ += dz * -Math.expm1(-3 * elapsed / this.eyeResponseSeconds);
    else this.viewOriginZ = originZ;
    // Speed FOV kick: a few degrees wider while sprinting, more mid-dive.
    const kick = this.state.dive === 'start' || this.state.dive === 'airborne' ? this.diveFovKick : this.state.slide && this.state.slide !== 'none' ? this.diveFovKick * .45 : this.state.sprint ? this.sprintFovKick : 0;
    this.fovKick += (kick - this.fovKick) * -Math.expm1(-3 * elapsed / this.fovKickSeconds);
    return this.snapshot(steps, actions, false);
  }
  snapshot(steps, actions, paused) {
    const c = Math.cos(this.pitch), s = Math.sin(this.pitch);
    const forward = [c * Math.cos(this.yaw), c * Math.sin(this.yaw), -s];
    const eye = [this.state.position[0], this.state.position[1], this.viewOriginZ + this.eyeHeight];
    const pose = this.thirdPerson ? thirdPersonCameraPose({ eye, yaw: this.yaw, pitch: this.pitch, shoulder: this.shoulder, ads: this.adsBlend, trace: this.cameraTrace() }) : null;
    const solved = pose && thirdPersonAim({ camera: pose.position, forward: pose.forward, eye, trace: this.cameraTrace() });
    const showBody = !!pose?.showBody;
    const position = showBody ? pose.position : eye;
    const look = showBody ? pose.forward : forward;
    return { steps, paused, elapsed: this.elapsed, droppedSeconds: this.droppedSeconds, interpolation: this.accumulator / this.fixedStep,
      state: { ...this.state, position: this.state.position.slice(), velocity: this.state.velocity.slice() },
      camera: { yaw: this.yaw, pitch: this.pitch, position, forward: look, ear: eye,
        thirdPerson: !!this.thirdPerson, showBody, shoulder: this.shoulder, collided: !!pose?.collided,
        hideViewmodel: showBody,
        fire: solved ? { origin: solved.origin, dir: solved.dir } : { origin: eye, dir: forward },
    const aim = forward.slice();
    // position stays on the eye. The render camera is applied later, and only
    // when thirdPersonAllowed is set by the server or private host.
    return { steps, paused, elapsed: this.elapsed, droppedSeconds: this.droppedSeconds, interpolation: this.accumulator / this.fixedStep,
      state: { ...this.state, position: this.state.position.slice(), velocity: this.state.velocity.slice() },
      camera: { yaw: this.yaw, pitch: this.pitch, position: eye.slice(), forward: aim, eye: eye.slice(), aimForward: aim.slice(),
        thirdPerson: this.thirdPerson && this.thirdPersonAllowed, thirdPersonAllowed: this.thirdPersonAllowed, shoulder: this.shoulder,
        fov: this.hipFov + this.fovKick * (1 - this.adsBlend) + (this.adsFov - this.hipFov) * this.adsBlend, adsBlend: this.adsBlend, pointer: this.pointer ?? null },
      viewmodel: { command: { ads: this.ads }, state: { empty: !!this.state.empty, sprint: this.state.sprint && !this.state.ladder, dive: this.state.dive, ladder: !!this.state.ladder,
        fireAccepted: actions.some(a => a.fireAccepted), reloadAccepted: actions.some(a => a.reloadAccepted) }, adsBlend: this.adsBlend }, actions };
  }
}
