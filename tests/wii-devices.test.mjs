import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWiiDevicePool, wiiMenuPad, WiiCaptureInput } from '../web/game/wii-devices.mjs';
import { MenuPadInput } from '../web/menu-pad-input.mjs';
import { FPSInput } from '../web/game/fps-input.mjs';
import { menuButtons } from '../web/game/kino-end-screen.mjs';

test('one HID connection survives menu/match handoff and concurrent restores', async () => {
  let opens = 0;
  const device = { opened: false }, state = { connected: true, at: 100 };
  const pool = createWiiDevicePool({ hid: {}, createDriver: () => ({ state, async open(d) { opens++; await Promise.resolve(); d.opened = true; }, async disconnect() {} }) });
  const [menu, match] = await Promise.all([pool.open(device), pool.open(device)]);
  assert.equal(menu, match); assert.equal(opens, 1);
  assert.equal(await pool.open(device), menu); assert.equal(opens, 1);
  assert.equal(pool.primary(101), menu); assert.equal(pool.primary(351), null);
});

test('a denied or failed HID open can be retried', async () => {
  let attempts = 0, closed = 0;
  const device = { opened: false };
  const pool = createWiiDevicePool({ hid: {}, createDriver: () => ({ async open(d) { if (++attempts === 1) throw Error('busy'); d.opened = true; }, async disconnect() { closed++; } }) });
  await assert.rejects(pool.open(device), /busy/);
  assert.equal(pool.drivers.size, 0); assert.equal(closed, 1);
  await pool.open(device); assert.equal(pool.drivers.size, 1); assert.equal(attempts, 2);
});

test('Wii channel navigation uses neutral gating, D-pad, Nunchuk and A/B/+/-', () => {
  const nav = new MenuPadInput(), state = { connected: true, at: 100, buttons: { a: true } };
  assert.deepEqual(nav.sample(wiiMenuPad(state, 100), 100), []);
  state.buttons = {}; nav.sample(wiiMenuPad(state, 101), 101);
  state.buttons = { a: true, plus: true, minus: true, down: true };
  assert.deepEqual(nav.sample(wiiMenuPad(state, 102), 102), ['down', 'confirm', 'select', 'start']);
  assert.deepEqual(nav.sample(wiiMenuPad(state, 103), 103), []);
  state.buttons = { b: true }; state.nunchuk = { stick: [-1, 1] };
  assert.deepEqual(nav.sample(wiiMenuPad(state, 104), 104), ['left', 'up', 'back']);
  assert.equal(wiiMenuPad(state, 350), null);
  assert.equal(wiiMenuPad({ ...state, connected: false }, 104), null);
});

test('radio loss, Nunchuk removal and remote replacement cannot leave a queued C jump or sprint', () => {
  const input = new FPSInput(); input.active = true;
  const state = { connected: true, buttons: { one: true }, nunchuk: { stick: [0, 1], c: true, z: false } };
  input.setWiimote({ state }); assert.equal(input.sample(.05).sprint, true);
  state.connected = false; assert.equal(input.sample(.05).sprint, false);
  state.connected = true; state.buttons = {}; state.nunchuk.c = false;
  const restored = input.sample(.05); assert.equal(restored.jump, false); assert.equal(restored.sprint, false);
  state.nunchuk.c = true; input.sample(.05); state.nunchuk = null; input.sample(.05);
  state.nunchuk = { stick: [0, 0], c: false }; assert.equal(input.sample(.05).jump, false);
  state.nunchuk.c = true; input.sample(.05);
  input.setWiimote({ state: { connected: true, buttons: {}, nunchuk: { stick: [0, 0], c: false } } });
  assert.equal(input.sample(.05).jump, false);
});

test('stale reports cannot activate result-screen actions', () => {
  const buttons = menuButtons({ wii: { connected: true, at: performance.now() - 500, buttons: { a: true, b: true, down: true } }, pad: { connected: false, axes: [1, 1], buttons: [{ pressed: true }] } });
  assert.deepEqual(buttons, { prev: false, next: false, confirm: false, back: false });
});

test('Wii A resumes without mouse capture, only after neutral and with browser focus', () => {
  const capture = new WiiCaptureInput(), state = { connected: true, at: 100, buttons: { a: true } };
  const sample = options => capture.sample(state, { now: 101, ...options });
  assert.equal(sample(), null); state.buttons = {}; sample(); state.buttons = { a: true };
  assert.equal(sample(), 'resume'); assert.equal(sample(), null);
  sample({ focused: false }); assert.equal(sample(), null);
  state.buttons = {}; sample(); state.buttons = { a: true }; assert.equal(sample({ active: true }), null);
  assert.equal(sample({ now: 500 }), null);
});
