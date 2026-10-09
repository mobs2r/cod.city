import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMotionPlus, parsePassthroughNunchuk, createGyroCalibration } from '../web/game/wii-motion.mjs';
import { FPSInput } from '../web/game/fps-input.mjs';
import { parseButtons } from '../web/game/wiimote-hid.mjs';

test('MotionPlus parses all three axes and slow-mode flags independently', () => {
  const b = Uint8Array.from([127, 128, 129, (31 << 2) | 3, (32 << 2) | 1, (33 << 2) | 2]);
  assert.deepEqual(parseMotionPlus(b), { raw: [8063, 8577, 8320], slow: [true, true, false], extension: true });
  assert.equal(parseMotionPlus(new Uint8Array(6)), null);
});
test('passthrough preserves the Nunchuk stick and shifted C/Z buttons', () => {
  const n = parsePassthroughNunchuk(Uint8Array.from([128, 228, 128, 128, 129, 8]));
  assert.deepEqual(n.stick, [0, 1]); assert.equal(n.c, false); assert.equal(n.z, true);
  assert.equal(parsePassthroughNunchuk(Uint8Array.from([128,128,128,128,129,2])), null);
});
test('gyro calibration requires a stationary sample window and removes drift', () => {
  const g = createGyroCalibration(), still = { raw: [8063, 8100, 8090], slow: [true, true, true] };
  let s; for (let i = 0; i < 120; i++) s = g.sample(still);
  assert.equal(s.calibrated, true); assert.deepEqual(s.rates, [0, 0, 0]);
  const turning = g.sample({ ...still, raw: [8200,8100,8090] }); assert.ok(turning.rates[0] > 0);
  g.reset(); assert.equal(g.sample(still).calibrated, false);
  for (let i = 0; i < 120; i++) s = g.sample({ ...still, raw: [i % 2 ? 9000 : 8063,8100,8090] });
  assert.equal(s.calibrated, false);
});
test('Wii sprint toggles with 1, ADS cancels it, gyro bridges IR loss and stale input releases', () => {
  const input = new FPSInput(); input.active = true;
  const state = { connected: true, at: performance.now(), buttons: { ...parseButtons(0,0), one: true }, nunchuk: { stick: [0,1], c: false, z: false }, shake: 0, gyro: { calibrated: true, at: performance.now(), rates: [1, .5, 0] }, ir: null };
  input.setWiimote({ state });
  const first = input.sample(1/60); assert.equal(first.sprint, true); assert.ok(first.yawDelta < 0 && first.pitchDelta > 0);
  state.nunchuk.z = true; assert.equal(input.sample(1/60).sprint, false);
  state.at = performance.now() - 500; const lost = input.sample(1/60); assert.equal(lost.moveY, 0); assert.equal(lost.ads, false); assert.equal(lost.yawDelta, 0);
});
