import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FPSInput, readFPSGamepad, stickVector, STANDARD_PAD } from '../web/game/fps-input.mjs';

test('equipment has independent keyboard, pad and Wii edges without accidental frag throws', () => {
  const input = new FPSInput(); input.active = true; input.keys.add('KeyX');
  assert.equal(input.sample(.016).pressed.placeEquipment, true);
  assert.equal(input.sample(.016).pressed.placeEquipment, false);
  input.keys.clear(); input.sample(.016);
  const pad = { mapping: 'standard', axes: [], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 13 })) };
  assert.equal(input.sample(.016, pad).pressed.placeEquipment, true);
  input.sample(.016);
  const state = { connected: true, buttons: { one: true, down: true }, nunchuk: { stick: [0, 1] } };
  input.setWiimote({ state });
  const placed = input.sample(.016);
  assert.equal(placed.pressed.placeEquipment, true); assert.equal(placed.throwLethal, false); assert.equal(placed.sprint, false);
  state.buttons.one = false;
  assert.equal(input.sample(.016).throwLethal, false);
  state.buttons.down = false; input.sample(.016); state.buttons.down = true;
  assert.equal(input.sample(.016).pressed.throwLethal, true);
});
test('G drops the held gun, C throws the lethal, and the pad and Wii have a drop', () => {
  const input = new FPSInput(); input.active = true; input.keys.add('KeyG');
  const dropped = input.sample(.016); assert.equal(dropped.pressed.drop, true); assert.equal(dropped.throwLethal, false);
  input.keys.clear(); input.sample(.016); input.keys.add('KeyC');
  assert.equal(input.sample(.016).pressed.throwLethal, true);
  input.keys.clear(); input.sample(.016);
  const pad = { mapping: 'standard', axes: [], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 8 })) };
  assert.equal(input.sample(.016, pad).pressed.drop, true);
  input.sample(.016, { mapping: 'standard', axes: [], buttons: [] });
  let calibrated = 0;
  input.setWiimote({ state: { connected: true, buttons: { one: true, two: true }, nunchuk: { stick: [0, 0] } }, calibrate() { calibrated += 1; } });
  const chord = input.sample(.016);
  assert.equal(chord.pressed.drop, true); assert.equal(chord.sprint, false); assert.equal(calibrated, 0);
});
test('3 draws the knife and 4 draws the frag without throwing either one', () => {
  const input = new FPSInput(); input.active = true; input.keys.add('Digit3');
  const knife = input.sample(.016); assert.equal(knife.pressed.readyKnife, true); assert.equal(knife.pressed.underbarrel, false);
  input.keys.clear(); input.sample(.016); input.keys.add('Digit4');
  const frag = input.sample(.016); assert.equal(frag.pressed.readyGrenade, true); assert.equal(frag.pressed.throwLethal, false);
});

test('relative mouse look is not frame-rate dependent or clamped into a Wii stick', () => {
  const input = new FPSInput(); input.active = true;
  input.mouse = [1000, -100]; const a = input.sample(1 / 30);
  input.mouse = [1000, -100]; const b = input.sample(1 / 144);
  assert.equal(a.yawDelta, 2); assert.equal(a.yawDelta, b.yawDelta); assert.equal(a.pitchDelta, -.2);
  assert.equal(input.sample(1 / 60).yawDelta, 0);
});
test('WASD diagonal movement is normalized, actions are edge triggered and inactive input clears', () => {
  const input = new FPSInput(); input.active = true; input.keys = new Set(['KeyW', 'KeyD', 'KeyR']);
  const a = input.sample(1 / 60); assert.equal(Math.hypot(a.moveX, a.moveY), 1); assert.equal(a.pressed.reload, true);
  assert.equal(input.sample(1 / 60).pressed.reload, false);
  input.active = false; assert.equal(input.sample(1 / 60).moveX, 0); assert.equal(input.keys.size, 0);
});
test('standard Xbox/PS3 driver mapping uses independent sticks and analog triggers', () => {
  const pad = { id: 'standard', mapping: 'standard', axes: [1, 0, 0, -1], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
  pad.buttons[7].value = .8; pad.buttons[6].pressed = true;
  const state = readFPSGamepad(pad); assert.equal(state.moveX, 1); assert.equal(state.lookY, -1); assert.equal(state.fire, true); assert.equal(state.ads, true);
  assert.deepEqual(stickVector(.1, .1), [0, 0]);
  const input = new FPSInput(); input.active = true; assert.equal(input.sample(1 / 60, pad).pitchDelta, -.04);
});
test('nonstandard PS3 adapters require calibration instead of assuming Xbox button indices', () => {
  const pad = { id: 'PS3 raw', mapping: '', axes: [0, 0, 0, 0], buttons: [] };
  assert.equal(readFPSGamepad(pad).needsMapping, true);
  assert.equal(readFPSGamepad(pad, STANDARD_PAD).needsMapping, undefined);
});

function browserCanvas(request) {
  const win = new EventTarget(), doc = new EventTarget(), canvas = new EventTarget();
  doc.defaultView = win; doc.pointerLockElement = null; doc.hidden = false; canvas.ownerDocument = doc;
  const lock = () => { doc.pointerLockElement = canvas; doc.dispatchEvent(new Event('pointerlockchange')); };
  doc.exitPointerLock = () => { doc.pointerLockElement = null; doc.dispatchEvent(new Event('pointerlockchange')); };
  canvas.requestPointerLock = options => request ? request(options, lock) : lock();
  const emit = (target, type, values = {}) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values));
  return { win, doc, canvas, lock, emit };
}

test('raw pointer lock falls back when unsupported and unlock clears all device state', async () => {
  const requests = [], locks = [];
  const dom = browserCanvas((options, lock) => {
    requests.push(options);
    if (options) throw new Error('Raw mouse is unsupported');
    lock();
  });
  const input = new FPSInput(), controls = input.attach(dom.canvas, { onLockChange: locked => locks.push(locked) });
  try {
    assert.equal(await controls.capture(), true);
    assert.deepEqual(requests, [{ unadjustedMovement: true }, undefined]);
    dom.emit(dom.win, 'keydown', { code: 'KeyW', repeat: false });
    dom.emit(dom.doc, 'mousemove', { movementX: 100, movementY: -50 });
    dom.emit(dom.canvas, 'mousedown', { button: 0 });
    const first = input.sample(1 / 60); assert.equal(first.moveY, 1); assert.equal(first.yawDelta, .2); assert.equal(first.fire, true);
    const serial = first.resetSerial; dom.doc.exitPointerLock();
    const neutral = input.sample(1 / 60); assert.equal(neutral.active, false); assert.equal(neutral.fire, false); assert.equal(neutral.moveY, 0); assert.ok(neutral.resetSerial > serial);
    assert.deepEqual(locks, [true, false]);
    await controls.capture(); assert.equal(input.sample(1 / 60).yawDelta, 0); assert.equal(input.sample(1 / 60).fire, false);
  } finally { controls.dispose(); }
});

test('blur and hidden tabs suspend captured keyboard, mouse and gamepad actions', async () => {
  const dom = browserCanvas(), input = new FPSInput(), locks = [], controls = input.attach(dom.canvas, { onLockChange: locked => locks.push(locked) });
  try {
    await controls.capture(); dom.emit(dom.win, 'keydown', { code: 'ControlLeft', repeat: false });
    assert.equal(input.sample(.01).crouchHold, true);
    dom.emit(dom.win, 'blur'); assert.equal(input.active, false); assert.equal(dom.doc.pointerLockElement, null);
    assert.deepEqual(locks, [true, false]);
    dom.emit(dom.win, 'keydown', { code: 'KeyW', repeat: false });
    const pad = { mapping: 'standard', axes: [0, -1, 1, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: true })) };
    assert.equal(input.sample(.01, pad).fire, false); assert.equal(input.keys.size, 0);
    await controls.capture(); dom.doc.hidden = true; dom.emit(dom.doc, 'visibilitychange'); assert.equal(input.active, false);
  } finally { controls.dispose(); }
});

test('failed or disposed capture cannot leave live controls behind', async () => {
  const errors = [], dom = browserCanvas(() => { throw new Error('Denied'); }), input = new FPSInput(), controls = input.attach(dom.canvas, { onCaptureError: message => errors.push(message) });
  assert.equal(await controls.capture(), false); assert.equal(input.active, false); assert.deepEqual(errors, ['Denied']);
  controls.dispose(); controls.dispose(); await assert.rejects(controls.capture(), /disposed/);
  dom.emit(dom.win, 'keydown', { code: 'KeyW', repeat: false }); assert.equal(input.keys.size, 0);
});

test('disposing an in-flight capture releases any late acquisition', async () => {
  let resolveCapture;
  const dom = browserCanvas((options, lock) => new Promise(resolve => { resolveCapture = () => { lock(); resolve(); }; }));
  const input = new FPSInput(), controls = input.attach(dom.canvas), pending = controls.capture();
  controls.dispose(); resolveCapture(); assert.equal(await pending, false);
  assert.equal(input.active, false); assert.equal(input.locked, false); assert.equal(dom.doc.pointerLockElement, null);
});

test('gamepad drift, disconnected devices and nonfinite axes never create commands', () => {
  const pad = { mapping: 'standard', axes: [NaN, Infinity, undefined, -.1], buttons: [] };
  const state = readFPSGamepad(pad); assert.equal(state.moveX, 0); assert.equal(state.moveY, 0); assert.equal(state.lookX, 0); assert.equal(state.lookY, 0);
  assert.equal(readFPSGamepad({ ...pad, connected: false }), null);
  assert.throws(() => stickVector(0, 0, 1), /deadzone/); assert.throws(() => new FPSInput({ mouseRadiansPerPixel: NaN }), /sensitivity/);
});

test('PC prone and crouch hold have explicit edges and custom binding aliases', () => {
  const input = new FPSInput({ bindings: { sprint: ['ShiftLeft', 'ShiftRight'] } }); input.active = true;
  input.keys = new Set(['KeyZ', 'ControlLeft', 'ShiftRight']);
  const first = input.sample(.01); assert.equal(first.pressed.prone, true); assert.equal(first.crouchHold, true); assert.equal(first.sprint, true);
  assert.equal(input.sample(.01).pressed.prone, false); input.keys.clear();
  const released = input.sample(.01); assert.equal(released.released.prone, true); assert.equal(released.released.crouchHold, true);
  assert.throws(() => input.sample(NaN), /timestep/);
});

test('right click ADS is independent of mouse fire and stick turn uses elapsed time', () => {
  const input = new FPSInput(); input.active = true; input.buttons.add(2);
  const pad = { mapping: 'standard', axes: [0, 0, 1, 0], buttons: [] };
  const a = input.sample(1 / 30, pad), b = input.sample(1 / 60, pad);
  assert.equal(a.ads, true); assert.equal(a.fire, false); assert.equal(a.yawDelta, 2 * b.yawDelta);
  assert.equal(input.sample(1, pad).yawDelta, .12);
});
test('a key or click released before the next sample still registers one press', () => {
  const input = new FPSInput(); input.active = true;
  input.keys.add('KeyE'); input.taps.add('KeyE'); input.keys.delete('KeyE'); // keydown + keyup inside one frame
  input.tapButtons.add(0);
  const a = input.sample(1 / 60);
  assert.equal(a.pressed.use, true); assert.equal(a.pressed.fire, true);
  const b = input.sample(1 / 60);
  assert.equal(b.use, false); assert.equal(b.released.use, true); assert.equal(b.fire, false);
});
