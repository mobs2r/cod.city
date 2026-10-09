import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundingBoxTurn, pointerAimOffset, createPointerFilter, WII_POINTER_DEFAULTS } from '../web/game/wii-pointer.mjs';
import { parseButtons, parseBasicIR, irPointer, parseNunchuk, parseReport37 } from '../web/game/wiimote-hid.mjs';
import { FPSInput, WII_SHAKE_THRESHOLD } from '../web/game/fps-input.mjs';

test('pointer inside the bounding box aims without turning; past the edge it turns faster further out', () => {
  assert.deepEqual(boundingBoxTurn({ x: .4, y: -.3 }, 1 / 60), { yawDelta: 0, pitchDelta: 0 });
  const half = boundingBoxTurn({ x: (1 + WII_POINTER_DEFAULTS.boxX) / 2, y: 0 }, 1), edge = boundingBoxTurn({ x: 1, y: 0 }, 1);
  assert.ok(Math.abs(half.yawDelta - WII_POINTER_DEFAULTS.yawSpeed / 2) < 1e-9 && Math.abs(edge.yawDelta - WII_POINTER_DEFAULTS.yawSpeed) < 1e-9);
  assert.ok(boundingBoxTurn({ x: -1, y: 1 }, 1).yawDelta < 0 && boundingBoxTurn({ x: -1, y: 1 }, 1).pitchDelta > 0, 'left turns left, low looks down');
  assert.ok(Math.abs(boundingBoxTurn({ x: 1, y: 0 }, 1, {}, true).yawDelta - WII_POINTER_DEFAULTS.yawSpeed * WII_POINTER_DEFAULTS.adsScale) < 1e-9);
  const aim = pointerAimOffset({ x: 1, y: 0 }, 90, 16 / 9); assert.ok(Math.abs(aim.yaw - Math.PI / 4) < 1e-9 && aim.pitch === 0);
  const f = createPointerFilter({ smoothing: 0, deadzone: .05 }); f.update({ x: 0, y: 0 }); assert.deepEqual(f.update({ x: .01, y: 0 }), { x: 0, y: 0 }, 'jitter inside the deadzone is ignored');
});

test('Wiimote report 0x37 parsing: buttons, two-dot IR pointer and Nunchuk stick/C/Z', () => {
  assert.deepEqual(Object.entries(parseButtons(0x08 | 0x10, 0x04 | 0x10)).filter(([, v]) => v).map(([k]) => k).sort(), ['b', 'minus', 'plus', 'up']);
  // Two dots at x 412/612 (centre 512), y 384: pointer at screen centre.
  const ir = [412 & 255, 384 & 255, ((412 >> 8) << 4) | ((384 >> 8) << 6) | (612 >> 8) | ((384 >> 8) << 2), 612 & 255, 384 & 255, 255, 255, 255, 255, 255];
  const points = parseBasicIR(Uint8Array.from(ir)); assert.equal(points.length, 2);
  const p = irPointer(points); assert.ok(Math.abs(p.x) < .01 && Math.abs(p.y) < .01 && p.dots === 2);
  assert.ok(irPointer([{ x: 100, y: 384 }]).x > .7, 'camera x is mirrored: a dot on the left means pointing right');
  const n = parseNunchuk(Uint8Array.from([228, 128, 128, 128, 128, 0b10])); assert.deepEqual([n.stick, n.z, n.c], [[1, 0], true, false]);
  const report = new Uint8Array(21); report[1] = 0x04; report.set(ir, 5); report.set([128, 228, 128, 128, 128, 0b11], 15);
  const r = parseReport37(report); assert.equal(r.buttons.b, true); assert.deepEqual(r.nunchuk.stick, [0, 1]); assert.ok(r.ir);
  report.set([128,128,128],2); report[1] |= 0x60;
  assert.deepEqual(parseReport37(report).accel, [512,514,514], 'all accelerometer axes use the same ten-bit scale');
});

test('the default Wii layout drives the FPS command: stick, pointer turn/aim, B/Z/A/C/minus/shake', () => {
  const input = new FPSInput(); input.active = true;
  const state = { connected: true, buttons: parseButtons(0, 0x04 | 0x08 | 0x10), accel: [512, 512, 512], ir: { x: 1, y: 0 }, nunchuk: { stick: [0, 1], c: true, z: true, accel: [0, 0, 0] }, shake: WII_SHAKE_THRESHOLD + 1 };
  input.setWiimote({ state }); input.setWiiSettings({ smoothing: 0, deadzone: 0 }); input.setAimGeometry(() => ({ hfov: 90, aspect: 16 / 9 }));
  const a = input.sample(1 / 60);
  assert.equal(a.moveY, 1); assert.ok(a.fire && a.use && a.reload && a.ads && a.melee, 'B fire, A use, minus reload, Z aim, shake melee');
  assert.ok(a.yawDelta > 0, 'pointer at the right edge turns right'); assert.ok(Math.abs(a.aimYaw - Math.PI / 4) < 1e-9); assert.deepEqual(a.pointer, { x: 1, y: 0 });
  assert.equal(a.melee && input.sample(1 / 60).melee, false, 'shake melee has a cooldown');
  state.nunchuk = { ...state.nunchuk, c: false }; state.ir = null;
  for (let i = 0; i < 3; i++) input.sample(1 / 60);
  state.nunchuk = { ...state.nunchuk, c: true }; input.sample(1 / 60); state.nunchuk = { ...state.nunchuk, c: false };
  assert.equal(input.sample(1 / 60).jump, true, 'a C tap jumps');
  state.nunchuk = { ...state.nunchuk, c: true }; let crouch = false; for (let i = 0; i < 30; i++) crouch ||= input.sample(1 / 60).crouch;
  assert.equal(crouch, true, 'holding C crouches');
});
