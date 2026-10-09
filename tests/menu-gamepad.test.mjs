import test from 'node:test';
import assert from 'node:assert/strict';
import { directionalTarget, mountMenuGamepad } from '../web/menu-gamepad.mjs';

test('controller focus favors the requested row or column and never wraps behind the player', () => {
  const origin = { x: 100, y: 100 };
  const items = [{ id: 'below', x: 100, y: 200 }, { id: 'right', x: 200, y: 100 }, { id: 'diagonal', x: 140, y: 130 }, { id: 'above', x: 100, y: 0 }];
  assert.equal(directionalTarget(items, origin, 'down').id, 'below');
  assert.equal(directionalTarget(items, origin, 'right').id, 'right');
  assert.equal(directionalTarget(items, origin, 'up').id, 'above');
  assert.equal(directionalTarget(items, origin, 'left'), null);
  assert.equal(directionalTarget(items, origin, 'bad'), null);
});

function fixture({ pads = [], enabled = true } = {}) {
  const win = new EventTarget(), doc = new EventTarget(), frames = new Map(), timers = new Map();
  let sequence = 0, now = 0, focused = true, scans = 0, entries = 0;
  Object.assign(win, { navigator: { getGamepads: () => { scans++; return pads; } }, performance: { now: () => now },
    requestAnimationFrame: callback => { const id = ++sequence; frames.set(id, callback); return id; }, cancelAnimationFrame: id => frames.delete(id),
    setTimeout: callback => { const id = ++sequence; timers.set(id, callback); return id; }, clearTimeout: id => timers.delete(id),
  });
  Object.assign(doc, { defaultView: win, hidden: false, hasFocus: () => focused, body: { classList: { add() {} } } });
  const controls = mountMenuGamepad({ document: doc, entered: () => false, enter: () => entries++, enabled: () => enabled });
  return { win, doc, frames, timers, controls, get scans() { return scans; }, get entries() { return entries; },
    focus(value) { focused = value; win.dispatchEvent(new Event(value ? 'focus' : 'blur')); },
    hide(value) { doc.hidden = value; doc.dispatchEvent(new Event('visibilitychange')); },
    tick(time) { now = time; const work = [...frames.values(), ...timers.values()]; frames.clear(); timers.clear(); work.forEach(callback => callback(now)); },
  };
}

test('controller-free menus use a slow timer, pause in background and fully dispose', () => {
  const f = fixture();
  assert.equal(f.scans, 1); assert.equal(f.frames.size, 0); assert.equal(f.timers.size, 1);
  f.focus(false); assert.equal(f.timers.size, 0); f.tick(1000); assert.equal(f.scans, 1);
  f.focus(true); assert.equal(f.scans, 2); assert.equal(f.timers.size, 1);
  f.hide(true); assert.equal(f.timers.size, 0); f.hide(false); assert.equal(f.timers.size, 1);
  f.controls.dispose(); assert.equal(f.timers.size, 0); f.focus(true); f.hide(false); assert.equal(f.timers.size, 0);
});

test('active controllers are rate limited, cannot repeat splash entry, and pause during gameplay', () => {
  const pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
  const f = fixture({ pads: [pad] });
  assert.equal(f.frames.size, 1);
  pad.buttons[0].pressed = true; f.tick(40); assert.equal(f.entries, 1);
  f.tick(80); f.tick(500); assert.equal(f.entries, 1);
  f.focus(false); assert.equal(f.frames.size, 0); f.focus(true); f.tick(600); assert.equal(f.entries, 1);
  pad.buttons[0].pressed = false; f.tick(640); pad.buttons[0].pressed = true; f.tick(680); assert.equal(f.entries, 2);
  f.controls.dispose();
  const inactive = fixture({ pads: [pad], enabled: false });
  assert.equal(inactive.frames.size, 0); assert.equal(inactive.timers.size, 1); inactive.tick(1000); assert.equal(inactive.entries, 0); inactive.controls.dispose();
});
