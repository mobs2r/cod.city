import test from 'node:test';
import assert from 'node:assert/strict';
import { MenuPadInput } from '../web/menu-pad-input.mjs';

const pad = (buttons = [], axes = [0, 0], extra = {}) => ({ connected: true, mapping: 'standard', id: 'test-pad', index: 0,
  axes, buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: buttons.includes(index), value: buttons.includes(index) ? 1 : 0 })), ...extra });

test('new connection, reconnect and reset require neutral before accepting held buttons', () => {
  const input = new MenuPadInput();
  assert.deepEqual(input.sample(pad([0]), 0), []);
  assert.deepEqual(input.sample(pad([0]), 100), []);
  assert.deepEqual(input.sample(pad(), 110), []);
  assert.deepEqual(input.sample(pad([0]), 120), ['confirm']);
  assert.deepEqual(input.sample(null, 130), []);
  assert.deepEqual(input.sample(pad([0]), 140), []);
  input.sample(pad(), 150);
  assert.deepEqual(input.sample(pad([0]), 160), ['confirm']);
  input.reset();
  assert.deepEqual(input.sample(pad([0]), 170), []);
  input.sample(pad(), 180);
  assert.deepEqual(input.sample(pad([0], [0, 0], { id: 'replacement' }), 190), []);
  assert.deepEqual(input.sample(pad([14], [0, 0], { id: 'replacement' }), 200), []);
});

test('confirm, back, pickup, tabs and start are edge-only actions', () => {
  const input = new MenuPadInput(); input.sample(pad(), 0);
  const buttons = [0, 1, 2, 4, 5, 9], actions = ['confirm', 'back', 'pickup', 'previous-tab', 'next-tab', 'start'];
  assert.deepEqual(input.sample(pad(buttons), 1), actions);
  assert.deepEqual(input.sample(pad(buttons), 10000), []);
  input.sample(pad(), 10001);
  assert.deepEqual(input.sample(pad([4]), 10002), ['previous-tab']);
  assert.deepEqual(input.sample(pad([4, 5]), 10003), ['next-tab']);
  assert.deepEqual(input.sample(pad([4, 5]), 11000), []);
});

test('D-pad initial repeat is 320ms, subsequent repeats 120ms, without catch-up bursts', () => {
  const input = new MenuPadInput(); input.sample(pad(), 0);
  assert.deepEqual(input.sample(pad([15]), 10), ['right']);
  assert.deepEqual(input.sample(pad([15]), 329), []);
  assert.deepEqual(input.sample(pad([15]), 330), ['right']);
  assert.deepEqual(input.sample(pad([15]), 449), []);
  assert.deepEqual(input.sample(pad([15]), 450), ['right']);
  assert.deepEqual(input.sample(pad([15]), 10000), ['right']);
  assert.deepEqual(input.sample(pad([15]), 10001), []);
  input.sample(pad(), 10002);
  assert.deepEqual(input.sample(pad([15]), 10003), ['right']);
});

test('stick uses .55 entry and .35 release hysteresis and ignores small drift', () => {
  const input = new MenuPadInput();
  assert.deepEqual(input.sample(pad([], [.54, 0]), 0), []);
  assert.deepEqual(input.sample(pad([], [.2, -.2]), 1), []);
  assert.deepEqual(input.sample(pad([], [.54, 0]), 2), []);
  assert.deepEqual(input.sample(pad([], [.55, 0]), 3), ['right']);
  assert.deepEqual(input.sample(pad([], [.4, 0]), 323), ['right']);
  assert.deepEqual(input.sample(pad([], [.35, 0]), 324), []);
  assert.deepEqual(input.sample(pad([], [.4, 0]), 325), []);
  assert.deepEqual(input.sample(pad([], [-.55, -.55]), 326), ['left', 'up']);
  assert.deepEqual(input.sample(pad([], [-.35, -.35]), 327), []);
  assert.deepEqual(input.sample(pad([], [0, .55]), 328), ['down']);
});

test('opposing D-pad directions cancel even with a tilted stick and single D-pad overrides stick', () => {
  const input = new MenuPadInput(); input.sample(pad(), 0);
  assert.deepEqual(input.sample(pad([12, 13, 14, 15], [1, 1]), 1), []);
  assert.deepEqual(input.sample(pad([14], [1, 0]), 2), ['left']);
  assert.deepEqual(input.sample(pad([12], [0, 1]), 3), ['up']);
});

test('disconnected, nonstandard or malformed samples fail closed and disarm', () => {
  const invalid = [null, {}, pad([], [0, 0], { connected: false }), pad([], [0, 0], { mapping: '' }), pad([], [NaN, 0]), pad([], [0, Infinity]),
    pad([], [1.1, 0]), pad([], [0]), pad([], Array(2)), pad([], [0, 0], { buttons: Array(17) }),
    pad([], [0, 0], { buttons: [] }), pad([], [0, 0], { index: -1 }), pad([], [0, 0], { id: null })];
  const brokenButton = pad(); brokenButton.buttons[0].value = NaN; invalid.push(brokenButton);
  for (const value of invalid) {
    const input = new MenuPadInput(); input.sample(pad(), 0);
    assert.deepEqual(input.sample(value, 1), []);
    assert.deepEqual(input.sample(pad([0]), 2), []);
  }
  for (const now of [NaN, Infinity, -1, '20']) {
    const input = new MenuPadInput(); input.sample(pad(), 0);
    assert.deepEqual(input.sample(pad([0]), now), []);
    assert.deepEqual(input.sample(pad([0]), 1), []);
  }
  const backwards = new MenuPadInput(); backwards.sample(pad(), 100);
  assert.deepEqual(backwards.sample(pad([0]), 99), []);
});
