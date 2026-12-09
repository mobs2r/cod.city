import { boundingBoxTurn, pointerAimOffset, createPointerFilter, WII_POINTER_DEFAULTS } from './wii-pointer.mjs';

// Wii Remote + Nunchuk default layout (Wii Black Ops / World at War):
// stick move, pointer aim/turn, B fire, Z aim, A use (hold to rebuild),
// C tap jump / hold crouch (longer hold prone), Minus reload, shake melee,
// D-pad left/right switch weapon, D-pad down throws the lethal grenade, D-pad
// up the tactical (cymbal monkey), Plus pauses. Home holds +menu (the context
// menu). C and G stay lethal and drop on the keyboard; Q stays weapon switch.
export const WII_LAYOUT = Object.freeze({ fire: 'b', use: 'a', reload: 'minus', pause: 'plus', switchWeapon: ['left', 'right'], throwLethal: 'down', throwTactical: 'up' });
export const WII_SHAKE_THRESHOLD = 220; // accelerometer jolt per report (raw units), borrowed tuning
export const DEFAULT_BINDINGS = Object.freeze({ forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: Object.freeze(['ControlLeft', 'ControlRight']), crouchHold: Object.freeze(['ControlLeft', 'ControlRight']), prone: 'KeyZ', sprint: Object.freeze(['ShiftLeft', 'ShiftRight']), reload: 'KeyR', use: 'KeyE', flashlight:'KeyF', melee: 'KeyV', pause: 'Escape', switchWeapon: Object.freeze(['Digit1', 'Digit2', 'KeyQ']), readyKnife: 'Digit3', readyGrenade: 'Digit4', drop: 'KeyG', throwLethal: 'KeyC', throwTactical: 'KeyT', placeEquipment: 'KeyX',usePill:'Digit5',underbarrel:'KeyH', menu: 'KeyM', voicerecord: 'KeyK', thirdPerson: 'F5', shoulder: 'F6' });
// CoD pad layout: X reloads and uses (held), Y switches weapons, RB lethal / LB tactical grenade.
export const STANDARD_PAD = Object.freeze({ moveX: 0, moveY: 1, lookX: 2, lookY: 3, jump: 0, crouch: 1, reload: 2, use: 2, switchWeapon: 3, throwTactical: 4, throwLethal: 5, ads: 6, fire: 7, drop: 8, pause: 9, sprint: 10, melee: 11, flashlight:12, placeEquipment: 13 });
const ACTIONS = Object.freeze(['jump', 'crouch', 'crouchHold', 'prone', 'sprint', 'reload', 'use', 'flashlight', 'melee', 'pause', 'fire', 'ads', 'switchWeapon', 'readyKnife', 'readyGrenade', 'drop', 'throwLethal', 'throwTactical', 'placeEquipment','usePill','underbarrel']);
const MOVE_ACTIONS = Object.freeze(['forward', 'back', 'left', 'right']);
// Local camera keys. They are not movement buttons and are not sent as ones.
const VIEW_ACTIONS = Object.freeze(['thirdPerson', 'shoulder']);
const axisValue = value => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;

// The console action is +menu / -menu. Greywater binds that name; the hold
// slot on this client is `menu`. A one-letter bind (`bind m +menu`) is a key code.
export function normalizeBindAction(action) {
  const name = String(action ?? '');
  const lower = name.toLowerCase();
  if (lower === '+menu' || lower === '-menu' || lower === 'menu') return 'menu';
  if (lower === '+voicerecord' || lower === '-voicerecord' || lower === 'voicerecord') return 'voicerecord';
  return name;
}

export function normalizeBindKey(key) {
  const text = String(key ?? '');
  if (/^[a-z]$/i.test(text)) return `Key${text.toUpperCase()}`;
  if (/^[0-9]$/.test(text)) return `Digit${text}`;
  if (/^[A-Za-z0-9]{1,40}$/.test(text)) return text;
  return '';
}

export function menuKeyCodes(bindings) {
  const raw = bindings?.menu;
  return [raw == null ? DEFAULT_BINDINGS.menu : raw].flat().filter(code => typeof code === 'string' && code);
}

// Guide / touchpad buttons past the standard 0–15 set. Gameplay buttons stay put.
export function padMenuHeld(pad) {
  if (!pad || pad.connected === false || !pad.buttons) return false;
  return [16, 17].some(index => {
    const button = pad.buttons[index];
    return !!button && (button.pressed === true || Number(button.value) > 0.5);
  });
}

export function stickVector(x = 0, y = 0, deadzone = .18) {
  if (!Number.isFinite(deadzone) || deadzone < 0 || deadzone >= 1) throw new Error('Gamepad deadzone must be between zero and one.');
  x = axisValue(x); y = axisValue(y);
  const length = Math.hypot(x, y);
  if (length <= deadzone) return [0, 0];
  const scale = Math.min(1, (length - deadzone) / (1 - deadzone)) / length;
  return [x * scale, y * scale];
}

export function readFPSGamepad(pad, profile = null, deadzone = .18) {
  if (!pad || pad.connected === false) return null;
  // Xbox and PS3 with a standard-mapping driver use this ABI. Raw PS3
  // adapters require a calibrated profile because their button order varies.
  const mapping = profile ?? (pad.mapping === 'standard' ? STANDARD_PAD : null);
  if (!mapping) return { needsMapping: true, id: pad.id };
  // Calibrated raw pads may report a trigger as an axis ({ axis, sign }) and a
  // stick reversed (invert: ['moveY', ...]).
  const button = name => {
    const index = mapping[name] ?? (pad.mapping==='standard' ? {drop:8,usePill:14,underbarrel:15}[name] : undefined);
    if (index === undefined) return false;
    if (index && typeof index === 'object') {
      if (!Number.isInteger(index.axis) || index.axis < 0 || index.axis > 255 || ![1, -1].includes(index.sign)) throw new Error('Invalid gamepad button mapping.');
      const value = pad.axes?.[index.axis];
      return Number.isFinite(value) && value * index.sign > .5;
    }
    if (!Number.isInteger(index) || index < 0 || index > 255) throw new Error('Invalid gamepad button mapping.');
    const b = pad.buttons?.[index];
    return !!b && (b.pressed === true || Number.isFinite(b.value) && b.value > .5);
  };
  const axis = name => {
    const index = mapping[name];
    if (!Number.isInteger(index) || index < 0 || index > 255) throw new Error('Invalid gamepad axis mapping.');
    const value = pad.axes?.[index];
    return mapping.invert?.includes(name) && Number.isFinite(value) ? -value : value;
  };
  const move = stickVector(axis('moveX'), axis('moveY'), deadzone), look = stickVector(axis('lookX'), axis('lookY'), deadzone);
  return { moveX: move[0], moveY: move[1] ? -move[1] : 0, lookX: look[0], lookY: look[1], ...Object.fromEntries(ACTIONS.map(name => [name, button(name)])) };
}

// Mouse movement is a displacement and is consumed once, without dt scaling.
// Stick look is an angular rate. Both feed PC view angles, never Wii sticks.
export class FPSInput {
  constructor({ mouseRadiansPerPixel = .002, padRadiansPerSecond = 2.4, deadzone = .18, invertY = false, bindings = {}, padProfile = null } = {}) {
    if (!Number.isFinite(mouseRadiansPerPixel) || mouseRadiansPerPixel <= 0 || mouseRadiansPerPixel > 1 || !Number.isFinite(padRadiansPerSecond) || padRadiansPerSecond <= 0 || padRadiansPerSecond > 100) throw new Error('Invalid FPS look sensitivity.');
    stickVector(0, 0, deadzone);
    Object.assign(this, { mouseRadiansPerPixel, padRadiansPerSecond, deadzone, invertY: !!invertY, padProfile });
    this.bindings = { ...DEFAULT_BINDINGS, ...bindings };
    for (const value of Object.values(this.bindings)) if (![value].flat().every(code => typeof code === 'string' && /^[A-Za-z0-9]{1,40}$/.test(code))) throw new Error('Invalid keyboard binding.');
    // taps/tapButtons latch presses released before the next sample (quick taps).
    this.keys = new Set(); this.taps = new Set(); this.mouse = [0, 0]; this.buttons = new Set(); this.tapButtons = new Set(); this.previous = {};
    this.active = false; this.locked = false; this.resetSerial = 0; this.detach = null;
    // Wii input: a WebHID Wiimote driver and/or DolphinBar pointer mode (the IR
    // pointer drives the absolute mouse cursor; B/A arrive as right/left click).
    this.wiimote = null; this.pointerMode = false; this.rawPointer = null; this.wiiSettings = { ...WII_POINTER_DEFAULTS };
    this.pointerFilter = createPointerFilter(this.wiiSettings); this.aimGeometry = null; this.cHeld = 0; this.shakeCooldown = 0;
    this.lookSuppressed = false; this.commandHolds = new Set();
  }
  bind(key, action) {
    const name = normalizeBindAction(action);
    const code = normalizeBindKey(key);
    if (!code || (!ACTIONS.includes(name) && name !== 'menu' && name !== 'voicerecord' && !MOVE_ACTIONS.includes(name) && !VIEW_ACTIONS.includes(name))) return false;
    for (const bound of Object.keys(this.bindings)) {
      const codes = [this.bindings[bound]].flat().filter(item => item !== code);
      this.bindings[bound] = codes.length === 1 ? codes[0] : codes.length ? codes : [];
    }
    this.bindings[name] = code;
    return true;
  }
  unbind(action) {
    const name = normalizeBindAction(action);
    if (!(name in this.bindings)) return false;
    this.bindings[name] = [];
    return true;
  }
  setCommand(action, down) {
    const name = normalizeBindAction(action);
    if (down) this.commandHolds.add(name); else this.commandHolds.delete(name);
  }
  resetWii() { this.wiiSprint = false; this.wiiOne = false; this.wiiTwo = false; this.wiiEquipmentChord = false; this.wiiPillChord = false; this.wiiUnderbarrelChord = false; this.wiiFlashlightChord=false; this.cHeld = 0; this.shakeCooldown = 0; this.pointerFilter.reset(); }
  setWiimote(driver) { if (driver !== this.wiimote) this.resetWii(); this.wiimote = driver; }
  setPointerMode(enabled) { this.pointerMode = !!enabled; this.rawPointer = null; this.pointerFilter.reset(); }
  setWiiSettings(settings) { Object.assign(this.wiiSettings, settings); this.pointerFilter = createPointerFilter(this.wiiSettings); }
  // () => ({ hfov (degrees), aspect }) so shots and the crosshair follow the pointer.
  setAimGeometry(fn) { this.aimGeometry = fn; }
  // sensitivity 1 keeps the default 0.002 rad/px. The console scale stays in (0, 1] radians.
  setLookScale(scale) {
    if (!Number.isFinite(scale) || scale <= 0) return false;
    const radians = 0.002 * scale;
    if (radians <= 0 || radians > 1) return false;
    this.mouseRadiansPerPixel = radians;
    return true;
  }
  wiiActions(dt) {
    const wii = this.wiimote?.state, out = {};
    let pointer = this.pointerMode ? this.rawPointer : null, move = null;
    if (wii?.connected && (!Number.isFinite(wii.at) || performance.now() - wii.at < 250)) {
      const b = wii.buttons ?? {};
      const dropChord = !!(b.one && b.two);
      if (!dropChord && b.one && !this.wiiOne && !b.down) this.wiiSprint = !this.wiiSprint;
      if (!dropChord && b.two && !this.wiiTwo) this.wiimote?.calibrate?.();
      this.wiiOne = !!b.one; this.wiiTwo = !!b.two;
      for (const [action, names] of Object.entries(WII_LAYOUT)) if ([names].flat().some(n => b[n])) out[action] = true;
      if(!b.up)this.wiiPillChord=false;
      if(b.one&&b.up){out.usePill=true;this.wiiPillChord=true;this.wiiSprint=false;}
      if(this.wiiPillChord)out.throwTactical=false;
      if (!b.right) this.wiiUnderbarrelChord = false;
      if (b.one && b.right) { out.underbarrel = true; this.wiiUnderbarrelChord = true; this.wiiSprint = false; }
      if (this.wiiUnderbarrelChord) out.switchWeapon = !!b.left;
      if(!b.minus)this.wiiFlashlightChord=false;
      if(b.one&&b.minus){out.flashlight=true;this.wiiFlashlightChord=true;this.wiiSprint=false;}
      if(this.wiiFlashlightChord)out.reload=false;
      if (!b.down) this.wiiEquipmentChord = false;
      if (b.one && b.down) { out.placeEquipment = true; this.wiiEquipmentChord = true; this.wiiSprint = false; }
      // Releasing 1 first must not turn the same press into a frag throw.
      if (this.wiiEquipmentChord) out.throwLethal = false;
      if (dropChord) { out.drop = true; this.wiiSprint = false; }
      if (wii.nunchuk) {
        out.ads = wii.nunchuk.z;
        const [x, y] = wii.nunchuk.stick, len = Math.hypot(x, y);
        if (len > .15) move = [x / Math.max(1, len), y / Math.max(1, len)];
        if (y < .4 || out.ads) this.wiiSprint = false;
        out.sprint = !!this.wiiSprint;
        // C: a tap jumps; holding past 0.3 s crouches (the controller turns a
        // longer hold into prone).
        if (wii.nunchuk.c) { this.cHeld += dt; if (this.cHeld >= .3) out.crouch = true; }
        else { if (this.cHeld > 0 && this.cHeld < .3) out.jump = true; this.cHeld = 0; }
      } else { this.cHeld = 0; this.wiiSprint = false; }
      this.shakeCooldown = Math.max(0, this.shakeCooldown - dt);
      if (wii.shake > WII_SHAKE_THRESHOLD && this.shakeCooldown === 0) { out.melee = true; this.shakeCooldown = .6; }
      if (b.home) out.menu = true;
      if (wii.ir) pointer = wii.ir;
      // IR supplies the absolute aim reference; gyro bridges short IR losses.
      // Never integrate an old rate after a radio disconnect.
      if (!wii.ir && wii.gyro?.calibrated && performance.now() - wii.gyro.at < 100) {
        out.gyroYaw = -wii.gyro.rates[0] * dt;
        out.gyroPitch = wii.gyro.rates[1] * dt;
      }
    } else if (this.wiimote) this.resetWii();
    return { out, move, pointer: this.pointerFilter.update(pointer, dt) };
  }
  clear() { this.keys.clear(); this.taps.clear(); this.buttons.clear(); this.tapButtons.clear(); this.commandHolds?.clear(); this.mouse[0] = this.mouse[1] = 0; this.wheel = 0; this.previous = {}; this.resetWii(); this.resetSerial++; }
  held(action) { return this.commandHolds.has(action) || [this.bindings[action]].flat().some(code => this.keys.has(code) || this.taps.has(code)); }
  sample(dt, pad = null) {
    if (!Number.isFinite(dt) || dt < 0) throw new Error('Invalid FPS input timestep.');
    if (!this.active) {
      if (this.keys.size || this.buttons.size || this.mouse.some(Boolean) || Object.keys(this.previous).length) this.clear();
      return { active: false, resetSerial: this.resetSerial, moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, needsMapping: false, pressed: {}, released: {}, menu: false, ...Object.fromEntries(ACTIONS.map(action => [action, false])) };
    }
    const state = readFPSGamepad(pad, this.padProfile, this.deadzone), wii = this.wiiActions(Math.min(dt, .05));
    const axis = (a, b) => Number(this.held(a)) - Number(this.held(b));
    let moveX = axis('right', 'left') + (state?.moveX ?? 0) + (wii.move?.[0] ?? 0), moveY = axis('forward', 'back') + (state?.moveY ?? 0) + (wii.move?.[1] ?? 0);
    const length = Math.hypot(moveX, moveY); if (length > 1) { moveX /= length; moveY /= length; }
    const lookDt = Math.min(dt, .05);
    if (this.lookSuppressed) this.mouse[0] = this.mouse[1] = 0;
    const result = { active: true, resetSerial: this.resetSerial, moveX, moveY,
      yawDelta: this.lookSuppressed ? 0 : this.mouse[0] * this.mouseRadiansPerPixel + (this.lookSuppressed ? 0 : (state?.lookX ?? 0) * this.padRadiansPerSecond * lookDt),
      pitchDelta: this.lookSuppressed ? 0 : (this.mouse[1] * this.mouseRadiansPerPixel + (state?.lookY ?? 0) * this.padRadiansPerSecond * lookDt) * (this.invertY ? -1 : 1),
      needsMapping: !!state?.needsMapping, pressed: {}, released: {} };
    if (!this.lookSuppressed) {
      result.yawDelta += wii.out.gyroYaw ?? 0;
      result.pitchDelta += (wii.out.gyroPitch ?? 0) * (this.invertY ? -1 : 1);
    }
    // DolphinBar pointer mode: B (right click) fires, A (left click) uses.
    const mouseFire = this.pointerMode ? 2 : 0, mouseAds = this.pointerMode ? -1 : 2, mouseUse = this.pointerMode ? 0 : -1;
    for (const action of ACTIONS) {
      result[action] = !!state?.[action] || this.held(action) || !!wii.out[action] || (action === 'fire' && (this.buttons.has(mouseFire) || this.tapButtons.has(mouseFire))) || (action === 'ads' && (this.buttons.has(mouseAds) || this.tapButtons.has(mouseAds))) || (action === 'use' && (this.buttons.has(mouseUse) || this.tapButtons.has(mouseUse))) || (action === 'switchWeapon' && this.wheel > 0);
      result.pressed[action] = result[action] && !this.previous[action];
      result.released[action] = !result[action] && !!this.previous[action];
    }
    for (const action of VIEW_ACTIONS) {
      result[action] = this.held(action);
      result.pressed[action] = result[action] && !this.previous[action];
    }
    const menuKey = [this.bindings.menu].flat().some(code => this.keys.has(code) || this.taps.has(code));
    result.menu = menuKey || this.commandHolds.has('menu') || this.buttons.has(1) || this.tapButtons.has(1) || padMenuHeld(pad) || !!wii.out.menu;
    // Pointer aiming: free reticle inside the bounding box, turning past it;
    // shots and the crosshair follow the pointer.
    if (wii.pointer && !this.lookSuppressed) {
      const turn = boundingBoxTurn(wii.pointer, lookDt, this.wiiSettings, result.ads);
      result.yawDelta += turn.yawDelta; result.pitchDelta += turn.pitchDelta; result.pointer = { ...wii.pointer };
      const geometry = this.aimGeometry?.();
      if (geometry) { const off = pointerAimOffset(wii.pointer, geometry.hfov, geometry.aspect); result.aimYaw = off.yaw; result.aimPitch = off.pitch; }
    }
    this.previous = result; this.mouse[0] = this.mouse[1] = 0; this.wheel = 0; this.taps.clear(); this.tapButtons.clear(); return result;
  }
  // unlockedFallback: embedded browsers (webviews, sandboxed frames) can reject
  // pointer lock outright. Opt-in fallback keeps the cursor visible, reads
  // relative mouse motion over the page and releases on Escape/blur.
  attach(canvas, { onCaptureError = () => {}, onLockChange = () => {}, unlockedFallback = false } = {}) {
    if (!canvas?.ownerDocument?.defaultView || typeof canvas.requestPointerLock !== 'function') throw new Error('Pointer lock needs a browser canvas.');
    this.detach?.();
    const abort = new AbortController(), options = { signal: abort.signal };
    const doc = canvas.ownerDocument, win = doc.defaultView;
    let disposed = false, notifiedLocked = false, requesting = false;
    this.unlocked = false;
    const suspend = () => {
      const wasActive = this.active || this.locked;
      this.active = this.locked = this.unlocked = false; this.clear();
      if (wasActive && notifiedLocked) { notifiedLocked = false; onLockChange(false); }
      if (doc.pointerLockElement === canvas) doc.exitPointerLock();
    };
    win.addEventListener('keydown', e => {
      if (this.suspended || !this.active || !this.locked || e.repeat || e.target?.closest?.('input,textarea,[contenteditable=true]')) return;
      if (this.unlocked && e.code === 'Escape') { e.preventDefault(); suspend(); return; }
      if (Object.values(this.bindings).flat().includes(e.code)) { e.preventDefault(); this.keys.add(e.code); this.taps.add(e.code); }
    }, options);
    win.addEventListener('keyup', e => this.keys.delete(e.code), options);
    win.addEventListener('blur', suspend, options);
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) suspend(); }, options);
    doc.addEventListener('mousemove', e => {
      if (this.pointerMode) { const r = canvas.getBoundingClientRect(); if (r.width && r.height) this.rawPointer = { x: (e.clientX - r.left) / r.width * 2 - 1, y: (e.clientY - r.top) / r.height * 2 - 1 }; return; }
      if (this.active && this.locked) {
        if (Number.isFinite(e.movementX)) this.mouse[0] += e.movementX;
        if (Number.isFinite(e.movementY)) this.mouse[1] += e.movementY;
      }
    }, options);
    canvas.addEventListener('wheel', e => { if (this.active && this.locked) { e.preventDefault(); this.wheel = 1; } }, { ...options, passive: false });
    canvas.addEventListener('mousedown', e => { if (this.active && this.locked) { e.preventDefault(); this.buttons.add(e.button); this.tapButtons.add(e.button); } }, options);
    win.addEventListener('mouseup', e => this.buttons.delete(e.button), options);
    canvas.addEventListener('contextmenu', e => { if (this.active && this.locked) e.preventDefault(); }, options);
    doc.addEventListener('pointerlockchange', () => {
      if (this.unlocked) return;
      const locked = doc.pointerLockElement === canvas;
      this.active = this.locked = locked; this.clear();
      if (locked !== notifiedLocked) { notifiedLocked = locked; onLockChange(locked); }
    }, options);
    doc.addEventListener('pointerlockerror', () => { if (!disposed && !requesting) onCaptureError('Mouse capture is unavailable in this browser.'); }, options);
    const dispose = () => {
      if (disposed) return;
      disposed = true; abort.abort(); this.active = this.locked = false; this.clear();
      if (doc.pointerLockElement === canvas) doc.exitPointerLock();
      if (this.detach === dispose) this.detach = null;
    };
    this.detach = dispose;
    return {
      capture: async () => {
        if (disposed) throw new Error('FPS input has been disposed.');
        this.active = false; this.clear();
        // Pointer mode needs the absolute cursor, so it never locks the pointer.
        if (this.pointerMode) { this.active = this.locked = this.unlocked = true; if (!notifiedLocked) { notifiedLocked = true; onLockChange(true); } return true; }
        requesting = true;
        try { await canvas.requestPointerLock({ unadjustedMovement: true }); }
        catch {
          if (disposed) { requesting = false; return false; }
          try { await canvas.requestPointerLock(); }
          catch (error) {
            requesting = false; this.clear();
            if (unlockedFallback && !disposed) { this.active = this.locked = this.unlocked = true; if (!notifiedLocked) { notifiedLocked = true; onLockChange(true); } return true; }
            this.active = this.locked = false; onCaptureError(error.message || 'Mouse capture failed.'); return false;
          }
        }
        requesting = false;
        if (disposed) { if (doc.pointerLockElement === canvas) doc.exitPointerLock(); return false; }
        // Legacy browsers signal acquisition later through pointerlockchange.
        this.active = this.locked = doc.pointerLockElement === canvas;
        return this.locked;
      },
      dispose,
    };
  }
}
