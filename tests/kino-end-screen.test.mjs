import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMenuNav, menuButtons, END_ACTIONS } from '../web/game/kino-end-screen.mjs';

// Playtest: the round did not end when the player died. The end screen offers
// Restart / Back to menu and must work from the Wii Remote alone.
const none = { prev: false, next: false, confirm: false, back: false };

test('a button still held from play (A was use) does not select until released', () => {
  const nav = createMenuNav(2);
  assert.equal(nav.poll({ ...none, confirm: true }), null);
  assert.equal(nav.poll(none), null);
  assert.equal(nav.poll({ ...none, confirm: true }), 'confirm');
  assert.equal(END_ACTIONS[nav.focus], 'restart');
});

test('D-pad moves between Restart and Back to menu; B goes back', () => {
  const nav = createMenuNav(2); nav.poll(none);
  nav.poll({ ...none, next: true }); nav.poll(none);
  assert.equal(END_ACTIONS[nav.focus], 'menu');
  nav.poll({ ...none, next: true }); nav.poll(none);
  assert.equal(END_ACTIONS[nav.focus], 'restart', 'wraps around');
  assert.equal(nav.poll({ ...none, back: true }), 'back');
});

test('Wii Remote and standard gamepad buttons map to the menu', () => {
  assert.deepEqual(menuButtons({ wii: { connected: true, buttons: { right: true, a: true } } }), { prev: false, next: true, confirm: true, back: false });
  assert.deepEqual(menuButtons({ wii: { connected: true, buttons: { up: true, b: true } } }), { prev: true, next: false, confirm: false, back: true });
  assert.deepEqual(menuButtons({ wii: { connected: false, buttons: { a: true } } }), none, 'a disconnected remote is ignored');
  const pad = { buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0 || i === 15 })), axes: [0, 0, 0, 0] };
  assert.deepEqual(menuButtons({ pad }), { prev: false, next: true, confirm: true, back: false });
});
