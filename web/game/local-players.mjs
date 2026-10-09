// Local (same-PC) play: 1-4 players, each on their own input device, sharing the
// screen. Pure pieces only (no DOM, no WebGL), so they run under node --test:
//  - controller detection and the join/leave slot table;
//  - press-each-button calibration for pads without the standard mapping
//    (raw PS3 pads and other DirectInput adapters), saved per pad id;
//  - split-screen layout (2 = top/bottom, 3-4 = quadrants) in viewport rects;
//  - routing each player's own device to them (never a shared pad);
//  - an in-memory relay with the match-net.mjs link shape, so every local
//    player runs the same co-op / multiplayer session code as an online match.
import { STANDARD_PAD } from './fps-input.mjs';

export const MAX_LOCAL_PLAYERS = 4;
// Wii player LED colours, in slot order.
export const SLOT_COLORS = Object.freeze(['#3d9bff', '#ff4d5e', '#4cd07d', '#ffc93c']);
export const SLOT_NAMES = Object.freeze(['Blue', 'Red', 'Green', 'Yellow']);
export const KEYBOARD_KEY = 'kbm';

export const padKey = pad => `pad:${pad.index}:${pad.id}`;
export const wiimoteKey = index => `wii:${index}`;
// Wiimote output report 0x11: player LEDs 1-4 are bits 4-7.
export const wiimoteLedMask = slot => 0x10 << Math.max(0, Math.min(3, slot | 0));

// What a connected Gamepad is, as far as the browser tells us. Standard mapping
// covers Xbox 360 pads and PS3 pads behind DsHidMini / SCP / ViGEm; anything
// else needs the calibration below before it can play.
export function classifyPad(pad) {
  const id = String(pad?.id ?? ''), standard = pad?.mapping === 'standard';
  const sony = /054c|playstation|ps3|dualshock|sixaxis|sony/i.test(id), xbox = /xinput|xbox|045e/i.test(id);
  if (standard && xbox) return { type: 'xbox', label: 'Xbox 360 controller', needsCalibration: false };
  if (standard && sony) return { type: 'ps3', label: 'PS3 controller', needsCalibration: false };
  if (standard) return { type: 'pad', label: 'Controller', needsCalibration: false };
  if (sony) return { type: 'ps3-raw', label: 'PS3 controller (raw)', needsCalibration: true };
  return { type: 'raw', label: 'Controller (raw)', needsCalibration: true };
}

// A Gamepad reduced to plain values (also what the calibration reads).
export function padSample(pad) {
  return { axes: Array.from(pad?.axes ?? [], v => Number.isFinite(v) ? v : 0), buttons: Array.from(pad?.buttons ?? [], b => !!b && (b.pressed === true || Number.isFinite(b.value) && b.value > .5)) };
}

const pressedIn = (sample, mapping) => mapping === undefined ? false : typeof mapping === 'object' ? (sample.axes[mapping.axis] ?? 0) * mapping.sign > .5 : !!sample.buttons[mapping];
// Join-screen edges for one pad: A / Start join (Start also starts the match),
// B / Back leave. Uncalibrated raw pads join on any button.
export function padEdges(previous, sample, { profile = null, raw = false } = {}) {
  const was = previous ?? { axes: [], buttons: [] };
  if (raw && !profile) return { join: sample.buttons.some((b, i) => b && !was.buttons[i]), leave: false, start: false };
  const map = profile ?? STANDARD_PAD, edge = mapping => pressedIn(sample, mapping) && !pressedIn(was, mapping);
  // Back / Select (button 8) only exists on the standard layout.
  return { join: edge(map.jump) || edge(map.pause), leave: edge(map.crouch) || (!profile && edge(8)), start: edge(map.pause) };
}

// Slots keep their number while taken: leaving frees that slot and the next
// device to join takes the lowest free one, like the Wii's player LEDs.
export function createSlotTable(max = MAX_LOCAL_PLAYERS) {
  if (!Number.isInteger(max) || max < 1 || max > MAX_LOCAL_PLAYERS) throw new Error('Local play supports 1-4 players.');
  const slots = new Array(max).fill(null);
  const find = key => slots.findIndex(s => s?.key === key);
  return {
    get slots() { return slots.map(s => s && { ...s }); },
    get count() { return slots.filter(Boolean).length; },
    has: key => find(key) >= 0,
    slotOf: find,
    join(device) {
      if (typeof device?.key !== 'string' || !device.key) throw new Error('A join needs a device key.');
      const existing = find(device.key); if (existing >= 0) return existing;
      const free = slots.indexOf(null); if (free < 0) return -1;
      slots[free] = { ...device, slot: free, color: SLOT_COLORS[free] }; return free;
    },
    leave(key) { const i = find(key); if (i >= 0) slots[i] = null; return i; },
    update(key, patch) { const i = find(key); if (i >= 0) slots[i] = { ...slots[i], ...patch, key: slots[i].key, slot: i, color: slots[i].color }; return i; },
    // Joined players in slot order; the first one hosts the shared session.
    players() { return slots.filter(Boolean).map(s => ({ ...s })); },
    clear() { slots.fill(null); },
  };
}

// Press-each-button calibration. Steps use the FPS action names of STANDARD_PAD;
// use shares reload (X / Square), as on a standard pad.
export const CALIBRATION_STEPS = Object.freeze([
  { action: 'moveX', kind: 'axis', prompt: 'Push the left stick right' },
  { action: 'moveY', kind: 'axis', prompt: 'Push the left stick down' },
  { action: 'lookX', kind: 'axis', prompt: 'Push the right stick right' },
  { action: 'lookY', kind: 'axis', prompt: 'Push the right stick down' },
  { action: 'jump', kind: 'button', prompt: 'Press Cross / A (jump)' },
  { action: 'crouch', kind: 'button', prompt: 'Press Circle / B (crouch)' },
  { action: 'reload', kind: 'button', prompt: 'Press Square / X (reload, use)' },
  { action: 'switchWeapon', kind: 'button', prompt: 'Press Triangle / Y (switch weapon)' },
  { action: 'throwTactical', kind: 'button', prompt: 'Press L1 / LB (tactical)' },
  { action: 'throwLethal', kind: 'button', prompt: 'Press R1 / RB (grenade)' },
  { action: 'ads', kind: 'button', prompt: 'Press L2 / LT (aim)' },
  { action: 'fire', kind: 'button', prompt: 'Press R2 / RT (fire)' },
  { action: 'pause', kind: 'button', prompt: 'Press Start (pause)' },
  { action: 'sprint', kind: 'button', prompt: 'Press the left stick in (sprint)' },
  { action: 'melee', kind: 'button', prompt: 'Press the right stick in (melee)' },
]);
const AXIS_MOVE = .6, AXIS_REST = .3;

// The input that moved away from the resting baseline, if any.
export function detectInput(baseline, sample) {
  const button = sample.buttons.findIndex((b, i) => b && !baseline.buttons[i]);
  if (button >= 0) return { button };
  let best = null;
  sample.axes.forEach((v, axis) => { const d = v - (baseline.axes[axis] ?? 0); if (Math.abs(d) > AXIS_MOVE && (!best || Math.abs(d) > Math.abs(best.d))) best = { axis, sign: d > 0 ? 1 : -1, d }; });
  return best && { axis: best.axis, sign: best.sign };
}
const atRest = (baseline, sample) => sample.buttons.every((b, i) => !b || baseline.buttons[i]) && sample.axes.every((v, i) => Math.abs(v - (baseline.axes[i] ?? 0)) < AXIS_REST);

export function createCalibration(baseline, steps = CALIBRATION_STEPS) {
  const rest = { axes: [...baseline.axes], buttons: [...baseline.buttons] }, profile = { invert: [] }, used = new Set();
  let index = 0, waitRelease = false;
  return {
    get step() { return steps[index] ?? null; },
    get index() { return index; },
    get total() { return steps.length; },
    get done() { return index >= steps.length; },
    // Feed one sample; returns true when it completed a step.
    feed(sample) {
      if (index >= steps.length) return false;
      if (waitRelease) { if (atRest(rest, sample)) waitRelease = false; return false; }
      const hit = detectInput(rest, sample), step = steps[index];
      if (!hit) return false;
      const id = hit.button !== undefined ? 'b' + hit.button : 'a' + hit.axis + (step.kind === 'axis' ? '' : hit.sign);
      if (used.has(id)) return false;
      if (step.kind === 'axis') {
        if (hit.axis === undefined) return false; // sticks must be axes
        profile[step.action] = hit.axis; if (hit.sign < 0) profile.invert.push(step.action);
        used.add('a' + hit.axis); used.add('a' + hit.axis + '1'); used.add('a' + hit.axis + '-1');
      } else {
        profile[step.action] = hit.button !== undefined ? hit.button : { axis: hit.axis, sign: hit.sign };
        used.add(id);
      }
      index++; waitRelease = true; return true;
    },
    profile() {
      if (index < steps.length) throw new Error('Calibration is not finished.');
      return validProfile({ ...profile, use: profile.reload, invert: [...profile.invert] });
    },
  };
}

const AXIS_ACTIONS = ['moveX', 'moveY', 'lookX', 'lookY'];
// A stored profile is checked before use: four stick axes and button indices.
export function validProfile(p) {
  if (!p || typeof p !== 'object') return null;
  if (!AXIS_ACTIONS.every(a => Number.isInteger(p[a]) && p[a] >= 0 && p[a] < 64)) return null;
  const out = Object.fromEntries(AXIS_ACTIONS.map(a => [a, p[a]]));
  for (const step of CALIBRATION_STEPS.filter(s => s.kind === 'button').map(s => s.action).concat('use')) {
    const v = p[step];
    if (Number.isInteger(v) && v >= 0 && v < 64) out[step] = v;
    else if (v && Number.isInteger(v.axis) && v.axis >= 0 && v.axis < 64 && [1, -1].includes(v.sign)) out[step] = { axis: v.axis, sign: v.sign };
  }
  out.invert = Array.isArray(p.invert) ? p.invert.filter(a => AXIS_ACTIONS.includes(a)) : [];
  return out;
}

const PROFILE_STORE = 'cod.city.pad-profiles.v1';
export function loadPadProfile(storage, id) {
  try { return validProfile(JSON.parse(storage?.getItem(PROFILE_STORE) ?? '{}')?.[id]); } catch { return null; }
}
export function savePadProfile(storage, id, profile) {
  const valid = validProfile(profile); if (!valid) throw new Error('Invalid controller profile.');
  let all = {}; try { all = JSON.parse(storage?.getItem(PROFILE_STORE) ?? '{}') ?? {}; } catch {}
  all[id] = valid; storage?.setItem(PROFILE_STORE, JSON.stringify(all)); return valid;
}

// Split screen: fractions of the screen, origin top-left. 2 players stack
// top/bottom; 3 and 4 use quadrants (the fourth stays empty for 3 players).
export function splitLayout(count) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_LOCAL_PLAYERS) throw new Error('Split screen needs 1-4 players.');
  if (count === 1) return [{ x: 0, y: 0, w: 1, h: 1 }];
  if (count === 2) return [{ x: 0, y: 0, w: 1, h: .5 }, { x: 0, y: .5, w: 1, h: .5 }];
  return [{ x: 0, y: 0, w: .5, h: .5 }, { x: .5, y: 0, w: .5, h: .5 }, { x: 0, y: .5, w: .5, h: .5 }, { x: .5, y: .5, w: .5, h: .5 }].slice(0, count);
}
// One layout rect in WebGL pixels (renderer.setViewport/setScissor use a
// bottom-left origin). Edges are rounded, so neighbouring views tile exactly.
export function viewportPixels(rect, width, height) {
  const x0 = Math.round(rect.x * width), x1 = Math.round((rect.x + rect.w) * width);
  const top = Math.round(rect.y * height), bottom = Math.round((rect.y + rect.h) * height);
  return { x: x0, y: height - bottom, width: x1 - x0, height: bottom - top };
}
// Aspect of one view, for pointerAimOffset and the camera.
export const viewportAspect = (rect, width, height) => { const p = viewportPixels(rect, width, height); return p.width / Math.max(1, p.height); };

// Each player reads only their own device. A pad that reconnects under a new
// index is matched again by its id, if no other player has that pad.
export function routePads(players, pads) {
  const live = [...(pads ?? [])].filter(p => p?.connected !== false && p), taken = new Set(), out = new Map();
  for (const p of players) {
    if (p.kind !== 'pad') continue;
    const exact = live.find(pad => padKey(pad) === p.key);
    if (exact) { out.set(p.key, exact); taken.add(exact); }
  }
  for (const p of players) {
    if (p.kind !== 'pad' || out.has(p.key)) continue;
    const id = p.key.split(':').slice(2).join(':'), same = live.filter(pad => pad.id === id && !taken.has(pad));
    const pad = same.length === 1 ? same[0] : null;
    out.set(p.key, pad); if (pad) taken.add(pad);
  }
  return out;
}

// In-memory relay: one link per local player with the match-net.mjs shape
// ({ matchId, you, players, playlist, relay(kind, data), onRelay(fn) }). It
// forwards like the matchmaking server: JSON payloads, never to the sender,
// zhit to the host only.
export function createLocalRelay({ matchId = 'local-' + Date.now().toString(36), playlist = null, players, schedule = fn => queueMicrotask(fn), now = () => Date.now() }) {
  if (!Array.isArray(players) || players.length < 1 || players.length > MAX_LOCAL_PLAYERS) throw new Error('Local play needs 1-4 players.');
  const roster = players.map((p, i) => ({ id: String(p.id), name: String(p.name ?? `Player ${i + 1}`), team: p.team ?? null, host: i === 0, ...(p.role ? { role: p.role } : {}) }));
  if (new Set(roster.map(p => p.id)).size !== roster.length) throw new Error('Local player ids must be unique.');
  const listeners = new Map(roster.map(p => [p.id, new Set()]));
  let open = true;
  const hostId = roster[0].id;
  function send(from, kind, data) {
    if (!open || typeof kind !== 'string' || typeof data !== 'object' || data === null || Array.isArray(data)) return;
    const payload = JSON.stringify(data), targets = roster.filter(p => p.id !== from && (kind !== 'zhit' || p.id === hostId));
    for (const target of targets) {
      const message = { type: 'relay', matchId, from, kind, data: JSON.parse(payload), t: now() };
      schedule(() => { if (open) for (const fn of [...listeners.get(target.id)]) fn(message); });
    }
  }
  return {
    matchId, players: roster.map(p => ({ ...p })),
    link(id) {
      if (!listeners.has(id)) throw new Error('Unknown local player.');
      return { matchId, you: id, playlist, players: roster.map(p => ({ ...p })), relay: (kind, data) => send(id, kind, data), onRelay: fn => { listeners.get(id).add(fn); return () => listeners.get(id).delete(fn); } };
    },
    dispose() { open = false; listeners.forEach(set => set.clear()); },
  };
}

// The lobby roster for local players: P1 hosts; TDM alternates teams.
export function localRoster(players, { mode, playlist } = {}) {
  const teams = mode === 'multiplayer' && playlist !== 'ffa';
  return players.map((p, i) => ({ id: `local-p${p.slot + 1}`, name: p.name ?? `Player ${p.slot + 1}`, team: teams ? (i % 2 ? 'b' : 'a') : null }));
}
