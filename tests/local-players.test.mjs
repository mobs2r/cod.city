import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FPSInput, readFPSGamepad } from '../web/game/fps-input.mjs';
import { classifyPad, createSlotTable, padEdges, padKey, padSample, createCalibration, CALIBRATION_STEPS, validProfile, loadPadProfile, savePadProfile,
  splitLayout, viewportPixels, viewportAspect, routePads, createLocalRelay, localRoster, wiimoteLedMask, SLOT_COLORS, KEYBOARD_KEY } from '../web/game/local-players.mjs';

const pad = (index, id, { mapping = 'standard', axes = [0, 0, 0, 0], pressed = [] } = {}) =>
  ({ index, id, mapping, connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });

test('controllers are told apart: XInput and driver PS3 pads play at once, raw pads must calibrate', () => {
  assert.deepEqual(classifyPad(pad(0, 'Xbox 360 Controller (XInput STANDARD GAMEPAD)')), { type: 'xbox', label: 'Xbox 360 controller', needsCalibration: false });
  assert.equal(classifyPad(pad(1, 'PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)')).type, 'ps3');
  assert.deepEqual(classifyPad(pad(2, 'PLAYSTATION(R)3 Controller (Vendor: 054c Product: 0268)', { mapping: '' })), { type: 'ps3-raw', label: 'PS3 controller (raw)', needsCalibration: true });
  assert.equal(classifyPad(pad(3, 'USB Joystick (Vendor: 0079 Product: 0006)', { mapping: '' })).needsCalibration, true);
});

test('the first press on a device takes the lowest free slot; leaving frees only that slot', () => {
  const table = createSlotTable();
  assert.equal(table.join({ key: KEYBOARD_KEY, kind: 'kbm' }), 0);
  assert.equal(table.join({ key: 'pad:0:x', kind: 'pad' }), 1);
  assert.equal(table.join({ key: 'pad:0:x', kind: 'pad' }), 1, 'pressing again keeps the same slot');
  assert.equal(table.join({ key: 'wii:0', kind: 'wii' }), 2);
  assert.equal(table.slots[2].color, SLOT_COLORS[2]);
  assert.equal(table.leave('pad:0:x'), 1);
  assert.deepEqual(table.players().map(p => p.slot), [0, 2], 'P3 keeps its number when P2 leaves');
  assert.equal(table.join({ key: 'pad:1:y', kind: 'pad' }), 1, 'the next device fills the gap');
  assert.equal(table.join({ key: 'pad:2:z', kind: 'pad' }), 3);
  assert.equal(table.join({ key: 'pad:3:w', kind: 'pad' }), -1, 'a fifth device is turned away');
  assert.equal(table.count, 4);
  assert.throws(() => createSlotTable(5));
});

test('join-screen edges: A or Start joins, Start begins, B or Back leaves; raw pads join on any button', () => {
  const rest = padSample(pad(0, 'x'));
  assert.deepEqual(padEdges(rest, padSample(pad(0, 'x', { pressed: [0] }))), { join: true, leave: false, start: false });
  assert.deepEqual(padEdges(rest, padSample(pad(0, 'x', { pressed: [9] }))), { join: true, leave: false, start: true });
  assert.equal(padEdges(rest, padSample(pad(0, 'x', { pressed: [1] }))).leave, true);
  assert.equal(padEdges(rest, padSample(pad(0, 'x', { pressed: [8] }))).leave, true);
  const held = padSample(pad(0, 'x', { pressed: [0] }));
  assert.equal(padEdges(held, held).join, false, 'a held button is not a new press');
  assert.equal(padEdges(rest, padSample(pad(0, 'r', { mapping: '', pressed: [13] })), { raw: true }).join, true);
  assert.equal(wiimoteLedMask(0), 0x10); assert.equal(wiimoteLedMask(3), 0x80);
});

// A raw DualShock 3 as Windows reports it without a driver mapping: sticks on
// axes 0/1/2/5 (Y down positive except a reversed right stick), triggers as axes.
function rawPS3(state = {}) {
  const axes = [0, 0, 0, 0, 0, 0, -1, -1], buttons = new Array(17).fill(false);
  if (state.lx) axes[0] = state.lx; if (state.ly) axes[1] = state.ly; if (state.rx) axes[2] = state.rx; if (state.ry) axes[5] = -state.ry;
  if (state.l2) axes[6] = 1; if (state.r2) axes[7] = 1;
  for (const b of state.buttons ?? []) buttons[b] = true;
  return { axes, buttons };
}
// DS3 HID report order: select 0, L3 1, R3 2, start 3, L1 10, R1 11, triangle 12, circle 13, cross 14, square 15.
const PS3_PRESSES = [{ lx: 1 }, { ly: 1 }, { rx: 1 }, { ry: 1 }, { buttons: [14] }, { buttons: [13] }, { buttons: [15] }, { buttons: [12] }, { buttons: [10] }, { buttons: [11] }, { l2: true }, { r2: true }, { buttons: [3] }, { buttons: [1] }, { buttons: [2] }];

test('press-each-button calibration builds a raw PS3 profile that drives the FPS actions', () => {
  const cal = createCalibration(rawPS3());
  assert.equal(cal.total, CALIBRATION_STEPS.length);
  for (const press of PS3_PRESSES) {
    assert.equal(cal.feed(rawPS3(press)), true, cal.step?.prompt);
    assert.equal(cal.feed(rawPS3(press)), false, 'holding the same input does not fill the next step');
    cal.feed(rawPS3());
  }
  assert.equal(cal.done, true);
  const profile = cal.profile();
  assert.deepEqual([profile.moveX, profile.moveY, profile.lookX, profile.lookY], [0, 1, 2, 5]);
  assert.deepEqual(profile.invert, ['lookY']);
  assert.deepEqual(profile.fire, { axis: 7, sign: 1 }); assert.equal(profile.jump, 14); assert.equal(profile.use, 15);
  const live = (state) => { const s = rawPS3(state); return { mapping: '', axes: s.axes, buttons: s.buttons.map(p => ({ pressed: p, value: p ? 1 : 0 })) }; };
  const read = readFPSGamepad(live({ ly: -1, ry: 1, r2: true, buttons: [14] }), profile);
  assert.equal(read.moveY, 1, 'stick up walks forward'); assert.equal(read.lookY, 1, 'the reversed right stick reads down as down');
  assert.equal(read.fire, true); assert.equal(read.jump, true); assert.equal(read.ads, false);
  // Saved per pad id, and checked again on load.
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  savePadProfile(storage, 'ps3-id', profile);
  assert.deepEqual(loadPadProfile(storage, 'ps3-id'), profile);
  assert.equal(loadPadProfile(storage, 'other'), null);
  assert.equal(validProfile({ moveX: 0, moveY: 1, lookX: 2 }), null, 'a profile without all four stick axes is refused');
});

test('calibration ignores an input already used and needs sticks on axes', () => {
  const cal = createCalibration(rawPS3());
  assert.equal(cal.feed(rawPS3({ buttons: [14] })), false, 'a button cannot be a stick');
  cal.feed(rawPS3());
  assert.equal(cal.feed(rawPS3({ lx: 1 })), true); cal.feed(rawPS3());
  assert.equal(cal.feed(rawPS3({ lx: -1 })), false, 'the same axis cannot fill the next stick');
  assert.throws(() => cal.profile(), /not finished/);
});

test('split screen: top/bottom for two, quadrants for three and four, exact pixel tiling', () => {
  assert.deepEqual(splitLayout(2), [{ x: 0, y: 0, w: 1, h: .5 }, { x: 0, y: .5, w: 1, h: .5 }]);
  assert.equal(splitLayout(3).length, 3); assert.deepEqual(splitLayout(4)[3], { x: .5, y: .5, w: .5, h: .5 });
  assert.throws(() => splitLayout(5));
  const [top, bottom] = splitLayout(2).map(r => viewportPixels(r, 1921, 1081));
  assert.deepEqual(top, { x: 0, y: 540, width: 1921, height: 541 }, 'WebGL origin is bottom-left');
  assert.deepEqual(bottom, { x: 0, y: 0, width: 1921, height: 540 });
  const quads = splitLayout(4).map(r => viewportPixels(r, 1001, 701));
  assert.equal(quads[0].width + quads[1].width, 1001); assert.equal(quads[0].height + quads[2].height, 701);
  assert.ok(Math.abs(viewportAspect(splitLayout(2)[0], 1920, 1080) - 1920 / 540) < 1e-9, 'each view keeps its own aspect for pointer aim');
});

test('each player reads only their own pad, also after it reconnects under a new index', () => {
  const players = [{ kind: 'kbm', key: KEYBOARD_KEY }, { kind: 'pad', key: 'pad:0:Xbox A' }, { kind: 'pad', key: 'pad:1:Xbox A' }, { kind: 'pad', key: 'pad:2:PS3' }];
  const a = pad(0, 'Xbox A'), b = pad(1, 'Xbox A'), ps3 = pad(2, 'PS3');
  let routed = routePads(players, [a, b, ps3]);
  assert.equal(routed.get('pad:0:Xbox A'), a); assert.equal(routed.get('pad:1:Xbox A'), b); assert.equal(routed.get('pad:2:PS3'), ps3);
  assert.equal(routed.has(KEYBOARD_KEY), false);
  const ps3Again = pad(3, 'PS3');
  routed = routePads(players, [a, null, ps3Again]);
  assert.equal(routed.get('pad:2:PS3'), ps3Again, 'reconnected pad found by its id');
  assert.equal(routed.get('pad:1:Xbox A'), null, 'an ambiguous twin is never handed to the wrong player');
  assert.equal(padKey(a), 'pad:0:Xbox A');
});

test('multi-device input: one FPSInput per player, no keyboard or pad bleeding between players', () => {
  const kbm = new FPSInput(), p2 = new FPSInput(), wiiPlayer = new FPSInput();
  [kbm, p2, wiiPlayer].forEach(i => { i.active = true; });
  kbm.keys = new Set(['KeyW']);
  const stickRight = pad(0, 'Xbox', { axes: [1, 0, 0, 0], pressed: [7] });
  wiiPlayer.setWiimote({ state: { connected: true, buttons: { b: true }, nunchuk: { stick: [0, 1], z: false, c: false }, shake: 0, ir: null } });
  const a = kbm.sample(1 / 60, null), b = p2.sample(1 / 60, stickRight), c = wiiPlayer.sample(1 / 60, null);
  assert.equal(a.moveY, 1); assert.equal(a.fire, false);
  assert.equal(b.moveX, 1); assert.equal(b.moveY, 0); assert.equal(b.fire, true, 'only P2 fires');
  assert.equal(c.fire, true); assert.ok(c.moveY > .9); assert.equal(c.moveX, 0);
});

test('the in-memory relay matches the matchmaking relay: JSON copies, never echoed, zhit to the host only', () => {
  const queue = [], relay = createLocalRelay({ matchId: 'm1', playlist: 'zombies', players: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], schedule: fn => queue.push(fn), now: () => 5 });
  const [l1, l2, l3] = ['p1', 'p2', 'p3'].map(id => relay.link(id));
  assert.equal(l1.players[0].host, true); assert.equal(l2.players[1].host, false); assert.equal(l2.you, 'p2'); assert.equal(l2.playlist, 'zombies');
  const got = { p1: [], p2: [], p3: [] };
  l1.onRelay(m => got.p1.push(m)); const off2 = l2.onRelay(m => got.p2.push(m)); l3.onRelay(m => got.p3.push(m));
  const data = { pos: [1, 2, 3] };
  l1.relay('state', data); data.pos[0] = 99;
  l2.relay('zhit', { handle: 4 });
  l3.relay('state', [1, 2]); // arrays are refused like the server does
  queue.splice(0).forEach(fn => fn());
  assert.deepEqual(got.p1, [{ type: 'relay', matchId: 'm1', from: 'p2', kind: 'zhit', data: { handle: 4 }, t: 5 }]);
  assert.deepEqual(got.p2.map(m => m.data.pos), [[1, 2, 3]], 'a copy, taken when sent');
  assert.deepEqual(got.p3.map(m => m.kind), ['state'], 'zhit skipped the non-host');
  off2(); l1.relay('coop', { e: 'use' }); queue.splice(0).forEach(fn => fn());
  assert.equal(got.p2.length, 1); assert.equal(got.p3.length, 2);
  relay.dispose(); l1.relay('coop', { e: 'use' }); assert.equal(queue.length, 0);
  assert.throws(() => createLocalRelay({ players: [{ id: 'a' }, { id: 'a' }] }), /unique/);
  assert.deepEqual(localRoster([{ slot: 0 }, { slot: 2 }], { mode: 'multiplayer', playlist: 'tdm' }).map(p => [p.id, p.team]), [['local-p1', 'a'], ['local-p3', 'b']]);
  assert.deepEqual(localRoster([{ slot: 0 }, { slot: 1 }], { mode: 'multiplayer', playlist: 'ffa' }).map(p => p.team), [null, null]);
});

test('local links run the online co-op session code: the host relays to clients', async () => {
  const { isKinoCoopNet } = await import('../web/game/kino-coop.mjs');
  const relay = createLocalRelay({ playlist: 'zombies', players: localRoster([{ slot: 0 }, { slot: 1 }], { mode: 'zombies' }) });
  assert.equal(isKinoCoopNet(relay.link('local-p1')), true);
  const { createCoopSession } = await import('../web/game/coop-session.mjs');
  const host = createCoopSession({ net: relay.link('local-p1') }), client = createCoopSession({ net: relay.link('local-p2') });
  assert.equal(host.isHost, true); assert.equal(client.isHost, false);
  host.step(1, { pos: [10, 20, 30], vel: [0, 0, 0], yaw: 0, pitch: 0, stance: 'stand', health: 100 }, {});
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(client.teammates().map(t => [t.id, t.pos]), [['local-p1', [10, 20, 30]]]);
  host.dispose(); client.dispose(); relay.dispose();
});

test('Survival Underground stays "coming soon" and cannot launch the Nuketown stand-in from Play', () => {
  const app = readFileSync(new URL('../web/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /name: 'Underground \(coming soon\)'/);
  assert.match(app, /COMING_SOON = new Set\(\['survival:mp_underground'\]\)/);
  assert.match(app, /\(!state\.netMatch && comingSoon\(mode\)\)\) return;/);
  assert.doesNotMatch(app, /Call of Duty/i);
});

test('Wii Remote driver: opens a granted DolphinBar slot, lights its player LED and reads a late-synced remote', async () => {
  const { createWiimoteDriver, grantedWiimotes } = await import('../web/game/wiimote-hid.mjs');
  const sent = [], listeners = [];
  const device = { vendorId: 0x057e, productId: 0x0306, opened: false, async open() { this.opened = true; }, async close() {}, async sendReport(id, bytes) { sent.push([id, [...bytes]]); },
    addEventListener: (type, fn) => listeners.push(fn), removeEventListener() {} };
  const hid = { getDevices: async () => [device, { vendorId: 0x046d, productId: 1 }], addEventListener() {}, removeEventListener() {} };
  assert.deepEqual(await grantedWiimotes(hid), [device]);
  const driver = createWiimoteDriver(hid);
  await driver.setLeds(wiimoteLedMask(1));
  await driver.open(device);
  assert.equal(device.opened, true);
  assert.deepEqual(sent.at(-1), [0x11, [0x20]], 'P2 LED lit once the slot is open');
  // A remote synced later talks core buttons (0x30) until it is set up: A shows at once.
  const bytes = Uint8Array.from([0x00, 0x08]);
  listeners.forEach(fn => fn({ reportId: 0x30, data: new DataView(bytes.buffer) }));
  assert.equal(driver.state.connected, true); assert.equal(driver.state.buttons.a, true); assert.equal(driver.state.buttons.b, false);
  await driver.disconnect();
});
