import test from 'node:test';
import assert from 'node:assert/strict';
import { FPSInput, DEFAULT_BINDINGS } from '../web/game/fps-input.mjs';
import { execCvarLine, readCvars, defaultCvars } from '../web/game/client-cvars.mjs';
import { contextMenuModel, applyContextItem } from '../web/game/context-menu.mjs';
import { defaultEmoteWheel } from '../web/game/emote-wheel.mjs';
import { noteAdminStaff } from '../web/game/admin-staff.mjs';

const memory = () => ({ getItem: () => null, setItem() {} });

test('the hold menu defaults to M and leaves C, G, and Q on their actions', () => {
  assert.equal(DEFAULT_BINDINGS.menu, 'KeyM');
  assert.equal(DEFAULT_BINDINGS.throwLethal, 'KeyC');
  assert.equal(DEFAULT_BINDINGS.drop, 'KeyG');
  assert.ok([DEFAULT_BINDINGS.switchWeapon].flat().includes('KeyQ'));
  const input = new FPSInput();
  assert.equal(input.bind('m', '+menu'), true);
  assert.equal(input.bindings.menu, 'KeyM');
  assert.equal(input.bind('q', '+menu'), true);
  assert.equal(input.bindings.menu, 'KeyQ');
  assert.equal([input.bindings.switchWeapon].flat().includes('KeyQ'), false);
  assert.equal(input.unbind('+menu'), true);
  assert.deepEqual(input.bindings.menu, []);
  input.active = true;
  input.keys.add('KeyM');
  assert.equal(input.sample(1 / 60).menu, false);
  assert.equal(input.bind('c', 'throwLethal'), true);
  assert.equal(input.bindings.throwLethal, 'KeyC');
  assert.equal(input.bind('nope key', '+menu'), false);
});

test('+menu and -menu are console holds and bind accepts the action name', () => {
  const state = readCvars(memory());
  const down = execCvarLine(state, '+menu');
  assert.equal(down.effect?.type, 'hold');
  assert.equal(down.effect.action, 'menu');
  assert.equal(down.effect.down, true);
  const up = execCvarLine(state, '-menu');
  assert.equal(up.effect.down, false);
  const bound = execCvarLine(state, 'bind m +menu');
  assert.deepEqual(bound.effect, { type: 'bind', key: 'm', action: '+menu' });
  assert.match(execCvarLine(state, 'help +menu').lines[0].text, /context menu/i);
  const input = new FPSInput();
  input.active = true;
  input.setCommand('+menu', true);
  assert.equal(input.sample(1 / 60).menu, true);
  input.setCommand('+menu', false);
  assert.equal(input.sample(1 / 60).menu, false);
});

test('M, middle mouse, Wii Home, and a guide button hold the menu without stealing pause', () => {
  const input = new FPSInput();
  input.active = true;
  input.keys.add('KeyM');
  assert.equal(input.sample(1 / 60).menu, true);
  assert.equal(input.sample(1 / 60).throwLethal, false);
  input.keys.clear();
  input.sample(1 / 60);
  input.buttons.add(1);
  assert.equal(input.sample(1 / 60).menu, true);
  input.buttons.clear();
  input.sample(1 / 60);
  input.setWiimote({ state: { connected: true, at: performance.now(), buttons: { home: true }, nunchuk: { stick: [0, 0] } } });
  const wii = input.sample(1 / 60);
  assert.equal(wii.menu, true);
  assert.equal(wii.pause, false);
  input.setWiimote(null);
  input.sample(1 / 60);
  const pad = { mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, index) => ({ pressed: index === 16, value: index === 16 ? 1 : 0 })) };
  assert.equal(input.sample(1 / 60, pad).menu, true);
  assert.equal(input.sample(1 / 60, pad).pause, false);
  const touch = { mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, index) => ({ pressed: index === 17, value: 0 })) };
  touch.buttons[17].value = 1;
  assert.equal(input.sample(1 / 60, touch).menu, true);
});

test('the menu lists emotes and client toggles, and hides cheats and admin until the gate allows them', () => {
  noteAdminStaff(false);
  const slots = defaultEmoteWheel();
  const locked = contextMenuModel({
    values: defaultCvars(),
    gate: { publicMatch: true, admin: false, host: false },
    players: [{ id: 'me', name: 'You', you: true }, { id: 'them', name: 'Reznov\ninject', you: false }],
    slots,
  });
  assert.equal(locked.emotes[0].emote, slots[0]);
  assert.ok(locked.pageCount > 1);
  assert.ok(locked.actions.some(item => item.id === 'cl_showfps' && item.command === 'toggle cl_showfps'));
  assert.ok(locked.actions.some(item => item.id === 'net_graph'));
  assert.ok(locked.actions.some(item => item.id === 'r_drawviewmodel'));
  assert.ok(locked.actions.some(item => item.id === 'cl_righthand'));
  assert.ok(locked.actions.some(item => item.id === 'viewmodel_fov_down'));
  assert.equal(locked.actions.some(item => item.id === 'noclip' || item.id === 'cl_draw_clipbrushes' || item.id === 'sv_cheats' || item.id === 'thirdperson' || item.id.startsWith('kick:')), false);

  const local = defaultCvars();
  const off = contextMenuModel({ values: local, gate: { publicMatch: false, admin: false, host: true }, slots });
  assert.ok(off.actions.some(item => item.id === 'sv_cheats' && item.command === 'sv_cheats 1'));
  assert.equal(off.actions.some(item => item.id === 'noclip'), false);

  local.sv_cheats = 1;
  local.cl_draw_clipbrushes = 1;
  const open = contextMenuModel({ values: local, gate: { publicMatch: false, admin: false, host: true }, thirdPerson: true, slots, page: 1 });
  assert.equal(open.page, 1);
  assert.ok(open.actions.some(item => item.id === 'cl_draw_clipbrushes' && item.command === 'cl_draw_clipbrushes 2'));
  assert.equal(open.actions.some(item => item.id === 'thirdperson'), false);
  assert.ok(open.actions.some(item => item.command === 'noclip'));
  const view = contextMenuModel({ values: local, gate: { publicMatch: false, admin: false, host: true, thirdPersonAllowed: true }, thirdPerson: true, slots });
  assert.ok(view.actions.some(item => item.id === 'thirdperson' && item.command === 'firstperson'));
  assert.ok(view.actions.some(item => item.id === 'shoulder' && item.command === 'shoulder'));
  assert.equal(open.actions.some(item => item.id.startsWith('kick:')), false);
  assert.equal(open.emotes.some(item => item.emote === slots[0]), false);

  const admin = contextMenuModel({
    values: defaultCvars(),
    gate: { publicMatch: true, admin: true, host: false },
    players: [{ id: 'me', name: 'You', you: true }, { id: 'them', name: 'Reznov\ninject', you: false }],
    slots,
  });
  assert.ok(admin.actions.some(item => item.id === 'noclip'));
  assert.equal(admin.actions.some(item => item.id === 'thirdperson'), false);
  assert.ok(admin.actions.some(item => item.id === 'players' && item.admin.action === 'players'));
  const kick = admin.actions.find(item => item.id === 'kick:them');
  assert.equal(kick.admin.arg, 'Reznovinject');
  assert.equal(admin.actions.some(item => item.id === 'kick:me'), false);
  const calls = [];
  assert.equal(applyContextItem(kick, { exec: () => calls.push('exec'), admin: (action, arg) => calls.push(`${action}:${arg}`), emote: () => calls.push('emote') }), true);
  assert.deepEqual(calls, ['kick:Reznovinject']);
  const played = [];
  applyContextItem(open.emotes[0], { emote: id => played.push(id) });
  assert.equal(played[0], open.emotes[0].emote);
});
