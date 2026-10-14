import test from 'node:test';
import assert from 'node:assert/strict';
import { irToScreen } from '../web/wii-menu-remote.mjs';
import { editText, isTextField } from '../web/wii-keyboard.mjs';
import { wiiStatusView, isDolphinBarPad } from '../web/wii-status.mjs';
import { wiiGlyph, wiiPrompt } from '../web/wii-glyphs.mjs';
import { parseStatus, parseButtons } from '../web/game/wiimote-hid.mjs';
import { createWiiDevicePool } from '../web/game/wii-devices.mjs';
import { mountMenuGamepad } from '../web/menu-gamepad.mjs';

const remote = (extra = {}) => ({ state: { connected: true, at: 1000, buttons: parseButtons(0, 0), ir: null, nunchuk: null, ...extra } });

test('the IR pointer maps to the whole screen with a small overscan and drops out cleanly', () => {
  assert.deepEqual(irToScreen({ x: 0, y: 0 }, 1001, 801), { x: 500, y: 400 });
  assert.deepEqual(irToScreen({ x: -1, y: 1 }, 1001, 801), { x: 0, y: 800 });
  // Overscan: 0.85 of the camera range already reaches the edge.
  assert.equal(irToScreen({ x: .85, y: 0 }, 1001, 801).x, 1000);
  assert.equal(irToScreen(null, 100, 100), null);
  assert.equal(irToScreen({ x: NaN, y: 0 }, 100, 100), null);
});

test('the on-screen keyboard inserts at the caret, deletes and respects maxlength', () => {
  assert.deepEqual(editText('abc', { insert: 'd' }), { value: 'abcd', caret: 4 });
  assert.deepEqual(editText('abc', { start: 1, insert: 'X' }), { value: 'aXbc', caret: 2 });
  assert.deepEqual(editText('abc', { backspace: true }), { value: 'ab', caret: 2 });
  assert.deepEqual(editText('abc', { start: 0, end: 3, backspace: true }), { value: '', caret: 0 });
  assert.deepEqual(editText('ABCD', { insert: 'E', maxLength: 4 }), { value: 'ABCD', caret: 4 });
  assert.equal(isTextField({ tagName: 'INPUT', getAttribute: () => 'text' }), true);
  assert.equal(isTextField({ tagName: 'INPUT', getAttribute: () => 'checkbox' }), false);
  assert.equal(isTextField({ tagName: 'INPUT', getAttribute: () => null }), true);
  assert.equal(isTextField({ tagName: 'INPUT', getAttribute: () => 'text', disabled: true }), false);
});

test('controller status covers live remotes, a DolphinBar in the wrong mode, sleeping remotes and other browsers', () => {
  const live = remote({ nunchuk: { stick: [0, 0] }, battery: .5, batteryLow: false });
  const view = wiiStatusView({ supported: true, drivers: [live], now: 1100 });
  assert.equal(view.kind, 'live');
  assert.deepEqual(view.remotes, [{ slot: 0, nunchuk: true, motionPlus: false, battery: .5, low: false }]);
  assert.equal(wiiStatusView({ supported: true, drivers: [live], now: 5000 }).kind, 'asleep');
  assert.equal(wiiStatusView({ supported: true, drivers: [], pads: [{ connected: true, id: 'Mayflash DolphinBar (Vendor: 0079)' }] }).kind, 'wrong-mode');
  assert.equal(wiiStatusView({ supported: false }).kind, 'unsupported');
  assert.equal(wiiStatusView({ supported: true }).kind, 'unpaired');
  assert.equal(isDolphinBarPad({ connected: true, id: 'Xbox 360 Controller' }), false);
});

test('status reports give the battery level and the low flag', () => {
  assert.deepEqual(parseStatus(Uint8Array.of(0, 0, 0x13, 0, 0, 0x64)), { battery: .5, low: true, extension: true, leds: 1 });
  assert.equal(parseStatus(Uint8Array.of(0, 0, 0, 0, 0, 0xff)).battery, 1);
  assert.equal(parseStatus(Uint8Array.of(1, 2)), null);
});

test('prompts render Wii Remote glyphs and escape everything else', () => {
  assert.match(wiiGlyph('a'), /wii-glyph-a/);
  assert.throws(() => wiiGlyph('x'));
  const html = wiiPrompt('Press [A] <now> [nope]');
  assert.match(html, /wii-glyph-a/); assert.match(html, /&lt;now&gt;/); assert.match(html, /\[nope\]/);
});

test('the shared pool pairs every DolphinBar slot and reports changes', async () => {
  const a = { vendorId: 0x057e, productId: 0x0306, opened: false }, b = { vendorId: 0x057e, productId: 0x0306, opened: false };
  const hid = { requestDevice: async () => [a, b] };
  const pool = createWiiDevicePool({ hid, createDriver: () => ({ state: {}, async open(d) { d.opened = true; }, async disconnect() {} }) });
  let changes = 0; pool.onChange(() => changes++);
  assert.equal(pool.supported, true);
  assert.equal(await pool.pairAll(), 2);
  assert.equal(pool.drivers.size, 2); assert.equal(changes, 2);
  assert.equal(createWiiDevicePool({ hid: {} }).supported, false);
});

test('the menu accepts the Wii pointer hooks and exposes its actions', () => {
  const win = new EventTarget(), doc = new EventTarget();
  Object.assign(win, { navigator: { getGamepads: () => [] }, performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {} });
  Object.assign(doc, { defaultView: win, hidden: false, hasFocus: () => true, body: { classList: { add() {} } }, querySelectorAll: () => [], querySelector: () => null });
  const seen = [];
  const menu = mountMenuGamepad({ document: doc, entered: () => true, enter() {}, intercept: value => { seen.push(value); return value === 'back'; } });
  assert.equal(typeof menu.action, 'function');
  menu.dispose();
});

test('a report newer than the frame timestamp still counts as fresh', async () => {
  const { wiiFresh } = await import('../web/game/wii-devices.mjs');
  assert.equal(wiiFresh({ connected: true, at: 1008 }, 1000), true);
  assert.equal(wiiFresh({ connected: true, at: 5000 }, 1000), false);
  assert.equal(wiiFresh({ connected: true, at: 600 }, 1000), false);
});
