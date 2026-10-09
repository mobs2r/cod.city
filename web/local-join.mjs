// "Press A / Start to join" for local play. Polls every input device on the PC:
// standard pads (Xbox 360, PS3 behind DsHidMini / SCP / ViGEm), raw pads (they
// calibrate once, saved per pad id), Wii Remotes over WebHID (a DolphinBar in
// mode 4 shows each remote as its own device) and the keyboard + mouse. The
// first press on a device takes the next free slot; B / Back leaves. The menu
// draws the slots (cod-menu.mjs 'local' screen) from view().
import { classifyPad, createCalibration, createSlotTable, loadPadProfile, padEdges, padKey, padSample, savePadProfile, wiimoteKey, wiimoteLedMask, KEYBOARD_KEY, SLOT_NAMES } from './game/local-players.mjs';
import { createWiimoteDriver, grantedWiimotes, requestWiimotes } from './game/wiimote-hid.mjs';

// Opened Wii Remotes stay open between join screens and matches (keyed by HIDDevice).
const wiiDrivers = new Map();
const WII_FRESH_MS = 1500, WII_GONE_MS = 4000;
async function openWiimote(device) {
  if (wiiDrivers.has(device)) return wiiDrivers.get(device);
  const driver = createWiimoteDriver(); wiiDrivers.set(device, driver);
  try { await driver.open(device); } catch (error) { console.warn('Wii Remote slot could not be opened:', error.message); }
  return driver;
}

export function mountLocalJoin({ mode, storage = null, onChange = () => {}, onStart = () => {}, onBack = () => {}, win = window }) {
  const doc = win.document, table = createSlotTable(), previous = new Map(), calibrations = new Map(), wiiPrevious = new Map();
  let frame = 0, disposed = false, note = '', wiiBusy = false;
  const changed = () => { if (!disposed) onChange(); };
  const label = (kind, info) => kind === 'kbm' ? 'Keyboard & mouse' : kind === 'wii' ? 'Wii Remote' : info.label;
  function join(device) {
    const slot = table.join(device);
    if (slot < 0) { note = 'All four slots are taken.'; changed(); return; }
    if (device.kind === 'wii') device.driver?.setLeds?.(wiimoteLedMask(slot)).catch(() => {});
    note = ''; changed();
  }
  function leave(key) {
    const slot = table.leave(key); if (slot < 0) return;
    calibrations.delete(key);
    if (key.startsWith('wii:')) [...wiiDrivers.values()][Number(key.slice(4))]?.setLeds?.(0).catch(() => {});
    changed();
  }
  const ready = () => table.count >= 2 && table.players().every(p => !p.needsCalibration);
  function start() {
    if (!ready()) { note = table.count < 2 ? 'Two or more players need to join.' : 'Finish calibrating every controller first.'; changed(); return; }
    onStart(table.players().map(p => ({ slot: p.slot, color: p.color, kind: p.kind, key: p.key, label: p.label, profile: p.profile ?? null, driver: p.driver ?? null })));
  }
  function pollPads() {
    let pads = [];
    try { pads = [...(win.navigator.getGamepads?.() ?? [])].filter(p => p?.connected); } catch {}
    const seen = new Set();
    for (const pad of pads) {
      const key = padKey(pad), info = classifyPad(pad), sample = padSample(pad), was = previous.get(key);
      seen.add(key); previous.set(key, sample);
      if (!was) continue; // first sight: wait for a fresh press
      const joined = table.has(key), slot = joined ? table.slots[table.slotOf(key)] : null;
      if (joined && slot.needsCalibration) {
        let cal = calibrations.get(key);
        if (!cal) { if (sample.buttons.some(Boolean)) continue; cal = createCalibration(sample); calibrations.set(key, cal); changed(); continue; }
        if (cal.feed(sample)) {
          if (cal.done) {
            let profile = cal.profile();
            try { profile = savePadProfile(storage, pad.id, profile); } catch {}
            calibrations.delete(key); table.update(key, { profile, needsCalibration: false });
          }
          changed();
        }
        continue;
      }
      const profile = info.needsCalibration ? (slot?.profile ?? loadPadProfile(storage, pad.id)) : null;
      const edges = padEdges(was, sample, { profile, raw: info.needsCalibration });
      if (!joined) {
        if (edges.join) join({ key, kind: 'pad', label: label('pad', info), type: info.type, profile, needsCalibration: info.needsCalibration && !profile });
        else if (edges.leave && table.count === 0) onBack();
      } else if (edges.start && table.slotOf(key) === table.players()[0]?.slot && table.count >= 2) start();
      else if (edges.leave) leave(key);
    }
    for (const key of previous.keys()) if (!seen.has(key)) { previous.delete(key); if (table.has(key)) { leave(key); note = 'A controller was disconnected.'; changed(); } }
  }
  function pollWiimotes() {
    [...wiiDrivers.values()].forEach((driver, index) => {
      const key = wiimoteKey(index), state = driver.state, present = state.connected && Number.isFinite(state.at) && performance.now() - state.at < WII_FRESH_MS;
      const b = present ? state.buttons : {}, was = wiiPrevious.get(key) ?? {};
      wiiPrevious.set(key, { ...b });
      const edge = name => !!b[name] && !was[name];
      if (!table.has(key)) { if (edge('a') || edge('plus')) join({ key, kind: 'wii', label: state.nunchuk ? 'Wii Remote + Nunchuk' : 'Wii Remote', driver }); else if (edge('b') && table.count === 0) onBack(); }
      else if (edge('plus') && table.slotOf(key) === table.players()[0]?.slot && table.count >= 2) start();
      else if (edge('minus') || edge('b')) leave(key);
      // Joined remotes report continuously (mode 0x37); a long silence means it switched off.
      else if (!state.connected || performance.now() - (state.at ?? 0) > WII_GONE_MS) { leave(key); note = 'A Wii Remote disconnected.'; changed(); }
    });
  }
  const loop = () => { frame = 0; if (disposed) return; pollPads(); pollWiimotes(); frame = win.requestAnimationFrame(loop); };
  const onKey = event => {
    if (event.repeat) return;
    if ((event.key === 'Enter' || event.key === ' ') && !table.has(KEYBOARD_KEY)) { event.preventDefault(); event.stopPropagation(); join({ key: KEYBOARD_KEY, kind: 'kbm', label: label('kbm') }); return; }
    // Enter from the hosting keyboard player starts, wherever menu focus is.
    if (event.key === 'Enter' && table.slotOf(KEYBOARD_KEY) === table.players()[0]?.slot && table.count >= 2) { event.preventDefault(); event.stopPropagation(); start(); return; }
    if (event.key === 'Backspace' && table.has(KEYBOARD_KEY) && !event.target.closest?.('input,textarea')) { event.preventDefault(); leave(KEYBOARD_KEY); }
  };
  doc.addEventListener('keydown', onKey, true);
  grantedWiimotes().then(devices => Promise.all(devices.map(openWiimote))).then(changed, () => {});
  loop();
  return {
    view() {
      return {
        mode, ready: ready(), note, wiiSupported: !!win.navigator.hid,
        slots: table.slots.map((s, i) => {
          if (!s) return { slot: i, open: true, color: null, name: SLOT_NAMES[i] };
          const cal = calibrations.get(s.key);
          const status = s.needsCalibration ? cal ? `Calibrate ${cal.index + 1}/${cal.total}: ${cal.step.prompt}` : 'Release every button to calibrate' : s.slot === table.players()[0]?.slot ? table.count >= 2 ? 'Host · Start / + / Enter begins' : 'Host · waiting for player 2' : 'Ready · B / − / Backspace leaves';
          return { slot: i, open: false, color: s.color, name: SLOT_NAMES[i], kind: s.kind, label: s.label, status };
        }),
      };
    },
    start,
    remove(slot) { const s = table.slots[slot]; if (s) leave(s.key); },
    // The WebHID picker needs this click; each DolphinBar slot can be picked.
    async connectWii() {
      if (wiiBusy) return; wiiBusy = true;
      try { const devices = await requestWiimotes(); await Promise.all(devices.map(openWiimote)); note = devices.length ? 'Press A on a Wii Remote to join.' : ''; }
      catch (error) { note = error.message; }
      finally { wiiBusy = false; changed(); }
    },
    dispose() { disposed = true; if (frame) win.cancelAnimationFrame(frame); doc.removeEventListener('keydown', onKey, true); },
  };
}
