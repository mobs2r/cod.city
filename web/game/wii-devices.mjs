import { createWiimoteDriver, grantedWiimotes, requestWiimotes } from './wiimote-hid.mjs';

// One driver per physical HID device, shared by channels, local join and matches.
// Failed opens are evicted so the next permission/connect attempt can recover.
export function createWiiDevicePool({ hid = globalThis.navigator?.hid, createDriver = () => createWiimoteDriver(hid) } = {}) {
  const drivers = new Map(), opening = new Map();
  async function open(device) {
    if (opening.has(device)) return opening.get(device);
    if (drivers.has(device) && device.opened) return drivers.get(device);
    const driver = drivers.get(device) ?? createDriver();
    const pending = (async () => {
      try { await driver.open(device); drivers.set(device, driver); return driver; }
      catch (error) { drivers.delete(device); await driver.disconnect().catch(() => {}); throw error; }
      finally { opening.delete(device); }
    })();
    opening.set(device, pending);
    return pending;
  }
  return {
    drivers, open,
    async restore() { return Promise.allSettled((await grantedWiimotes(hid)).map(open)); },
    async connect() { const [device] = await requestWiimotes(hid); return device ? open(device) : null; },
    primary(now = performance.now()) { return [...drivers.values()].find(driver => wiiFresh(driver.state, now)) ?? null; },
  };
}

export function wiiFresh(state, now = performance.now()) {
  return !!state?.connected && Number.isFinite(state.at) && now >= state.at && now - state.at < 250;
}

// Feed the same neutral/repeat/debounce logic as a standard controller.
export function wiiMenuPad(state, now = performance.now()) {
  if (!wiiFresh(state, now)) return null;
  const b = state.buttons ?? {}, names = ['a', 'b', 'one', null, 'two', null, null, null, 'minus', 'plus', null, null, 'up', 'down', 'left', 'right'];
  return { id: 'Wii Remote menu', index: 0, connected: true, mapping: 'standard',
    axes: state.nunchuk ? [state.nunchuk.stick[0], -state.nunchuk.stick[1]] : [0, 0],
    buttons: names.map(name => ({ pressed: !!b[name], value: b[name] ? 1 : 0 })) };
}

export const wiiDevices = createWiiDevicePool();

export class WiiCaptureInput {
  constructor() { this.reset(); }
  reset() { this.armed = false; this.previous = {}; }
  sample(state, { active = false, focused = true, now = performance.now() } = {}) {
    if (!focused || !wiiFresh(state, now)) { this.reset(); return null; }
    const buttons = state.buttons ?? {};
    if (!this.armed) { if (!buttons.a && !buttons.plus && !buttons.home) this.armed = true; this.previous = { ...buttons }; return null; }
    const resume = !active && buttons.a && !this.previous.a;
    this.previous = { ...buttons };
    return resume ? 'resume' : null;
  }
}

export function attachWiiControls(input, hud) {
  const button = hud?.querySelector('[data-wii-connect]'), status = hud?.querySelector('[data-wii-status]');
  const existing = wiiDevices.primary();
  if (existing && !input.ownPad) input.setWiimote(existing);
  if (!button) return;
  button.disabled = !globalThis.navigator?.hid;
  if (button.disabled) button.title = 'WebHID needs Chrome or Edge';
  button.addEventListener('click', async event => {
    event.stopPropagation(); button.disabled = true;
    try { const driver = await wiiDevices.connect(); if (driver) { input.setWiimote(driver); if (status) status.textContent = 'Wii Remote connected'; } }
    catch (error) { if (status) status.textContent = error.message; }
    finally { button.disabled = false; }
  });
}
