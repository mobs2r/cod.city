// Wii Remote + Nunchuk over WebHID (Chrome/Edge), following the documented
// Wiimote HID protocol (WiiBrew): reporting mode 0x37 = core buttons +
// accelerometer + 10 bytes basic IR + 6 bytes extension; IR camera enabled
// with the standard sensitivity blocks; Nunchuk initialised unencrypted
// (0x55 -> 0xA400F0, 0x00 -> 0xA400FB). Report parsing is pure and tested.
import { parseMotionPlus, parsePassthroughNunchuk, createGyroCalibration } from './wii-motion.mjs';
export const WIIMOTE_FILTERS = Object.freeze([{ vendorId: 0x057e, productId: 0x0306 }, { vendorId: 0x057e, productId: 0x0330 }]);
const BUTTON_BITS = Object.freeze({ left: [0, 0x01], right: [0, 0x02], down: [0, 0x04], up: [0, 0x08], plus: [0, 0x10], two: [1, 0x01], one: [1, 0x02], b: [1, 0x04], a: [1, 0x08], minus: [1, 0x10], home: [1, 0x80] });
// IR sensitivity "level 3" blocks (WiiBrew, suggested by Nintendo/Marcan).
const IR_BLOCK1 = [0x02, 0x00, 0x00, 0x71, 0x01, 0x00, 0xaa, 0x00, 0x64], IR_BLOCK2 = [0x63, 0x03];

export function parseButtons(b0, b1) { return Object.fromEntries(Object.entries(BUTTON_BITS).map(([name, [byte, mask]]) => [name, ((byte ? b1 : b0) & mask) !== 0])); }

// Basic IR (10 bytes, two pairs of points): 10-bit x (0..1023), y (0..767).
export function parseBasicIR(bytes) {
  const points = [];
  for (let pair = 0; pair < 2; pair++) {
    const o = pair * 5, hi = bytes[o + 2];
    const p1 = { x: bytes[o] | ((hi >> 4) & 3) << 8, y: bytes[o + 1] | ((hi >> 6) & 3) << 8 };
    const p2 = { x: bytes[o + 3] | (hi & 3) << 8, y: bytes[o + 4] | ((hi >> 2) & 3) << 8 };
    for (const p of [p1, p2]) if (p.x !== 1023 && p.y !== 1023) points.push(p);
  }
  return points;
}

// Pointer from the two sensor-bar dots: midpoint, camera x mirrored, -1..1.
export function irPointer(points) {
  if (!points.length) return null;
  const use = points.length >= 2 ? points.slice(0, 2) : points, mx = use.reduce((n, p) => n + p.x, 0) / use.length, my = use.reduce((n, p) => n + p.y, 0) / use.length;
  return { x: -((mx / 1023) * 2 - 1), y: (my / 767) * 2 - 1, dots: use.length };
}

// Nunchuk (unencrypted): stick x/y (centre ~128), accel 10-bit, C/Z active low.
export function parseNunchuk(bytes, calibration = { cx: 128, cy: 128, range: 100 }) {
  if (bytes.every(v => v === 0xff) || bytes.every(v => v === 0)) return null;
  const sx = (bytes[0] - calibration.cx) / calibration.range, sy = (bytes[1] - calibration.cy) / calibration.range;
  return { stick: [Math.max(-1, Math.min(1, sx)), Math.max(-1, Math.min(1, sy))], accel: [bytes[2] << 2 | (bytes[5] >> 2 & 3), bytes[3] << 2 | (bytes[5] >> 4 & 3), bytes[4] << 2 | (bytes[5] >> 6 & 3)], z: (bytes[5] & 1) === 0, c: (bytes[5] & 2) === 0 };
}

// Input report 0x37 payload (after the report id): 2 buttons, 3 accel, 10 IR, 6 extension.
export function parseReport37(data) {
  if (data.length < 21) throw new Error('Short Wiimote 0x37 report.');
  const buttons = parseButtons(data[0], data[1]);
  const accel = [data[2] << 2 | (data[0] >> 5 & 3), data[3] << 2 | (data[1] >> 4 & 2), data[4] << 2 | (data[1] >> 5 & 2)];
  return { buttons, accel, ir: irPointer(parseBasicIR(data.subarray(5, 15))), nunchuk: parseNunchuk(data.subarray(15, 21)) };
}

// Status report 0x20 (after the report id): 2 buttons, flags, 2 reserved, battery.
// Battery reads about 0xC8 on fresh cells; flag bit 0 is the remote's own low warning.
export function parseStatus(data) {
  if (!data || data.length < 6) return null;
  return { battery: Math.max(0, Math.min(1, data[5] / 0xc8)), low: !!(data[2] & 1), extension: !!(data[2] & 2), leds: data[2] >> 4 };
}

export function createWiimoteDriver(hid = globalThis.navigator?.hid) {
  let device = null, state = { connected: false, buttons: parseButtons(0, 0), accel: [512, 512, 512], ir: null, nunchuk: null, shake: 0 };
  const listeners = new Set(), emit = () => listeners.forEach(fn => fn(state));
  const send = (id, bytes) => device.sendReport(id, Uint8Array.from(bytes));
  const writeRegister = (address, data) => send(0x16, [0x04, address >> 16 & 255, address >> 8 & 255, address & 255, data.length, ...data, ...new Array(16 - data.length).fill(0)]);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let pendingRead = null, motionPlus = false, initialising = false, extensionConnected = null;
  const calibration = createGyroCalibration();
  const resetState = () => { previousAccel = null; calibration.reset(); state = { ...state, connected: false, buttons: parseButtons(0, 0), nunchuk: null, gyro: null, ir: null, shake: 0, at: undefined }; emit(); };
  const disconnected = event => { if (event.device === device) { pendingRead?.reject(); resetState(); } };
  function readRegister(address, length) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pendingRead = null; reject(new Error('Extension did not respond')); }, 500);
      pendingRead = { offset: address & 65535, resolve: value => { clearTimeout(timer); pendingRead = null; resolve(value); }, reject: () => { clearTimeout(timer); pendingRead = null; reject(new Error('Extension unavailable')); } };
      send(0x17, [4, address >> 16 & 255, address >> 8 & 255, address & 255, length >> 8, length & 255]).catch(() => pendingRead?.reject());
    });
  }
  async function initialise() {
    await send(0x13, [0x04]); await wait(50); await send(0x1a, [0x04]); await wait(50);   // IR camera clock + enable
    await writeRegister(0xb00030, [0x08]); await wait(50);
    await writeRegister(0xb00000, IR_BLOCK1); await wait(50); await writeRegister(0xb0001a, IR_BLOCK2); await wait(50);
    await writeRegister(0xb00033, [0x01]); await wait(50); await writeRegister(0xb00030, [0x08]); await wait(50);  // basic IR mode
    await initialiseExtension();
  }
  async function initialiseExtension() {
    if (initialising) return;
    initialising = true; motionPlus = false; calibration.reset();
    state = { ...state, nunchuk: null, gyro: null };
    try {
      await writeRegister(0xa400f0, [0x55]); await wait(50); await writeRegister(0xa400fb, [0x00]); await wait(50);
      try {
        const id = await readRegister(0xa600fa, 6);
        if (id[5] === 5) { await writeRegister(0xa600fe, [0x05]); await wait(100); motionPlus = true; }
      } catch { /* Ordinary Remote + Nunchuk: keep its original report format. */ }
      await send(0x12, [0x04, 0x37]);
      await send(0x15, [rumbling]).catch(() => {}); // status report: battery level
    } finally { initialising = false; }
  }
  let previousAccel = null, lastSetup = -Infinity, leds = 0, rumbling = 0, rumbleTimer = 0;
  function onInput(event) {
    const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    if (event.reportId === 0x21 && pendingRead && data.length >= 5) {
      if (data[2] & 15) pendingRead.reject();
      else if ((data[3] << 8 | data[4]) === pendingRead.offset) pendingRead.resolve(data.slice(5, 5 + (data[2] >> 4) + 1));
      return;
    }
    if (event.reportId === 0x20 && data.length >= 3) {
      const connected = !!(data[2] & 2), status = parseStatus(data);
      if (status) { state = { ...state, battery: status.battery, batteryLow: status.low }; emit(); }
      if (extensionConnected !== null && extensionConnected !== connected && !initialising) initialiseExtension().catch(() => {});
      // WiiBrew: a status report can stop data reports until the mode is set again.
      else if (!initialising && device) send(0x12, [0x04 | rumbling, 0x37]).catch(() => {});
      extensionConnected = connected; return;
    }
    // A remote that syncs to a DolphinBar slot after it was opened starts in
    // the default core-buttons report (0x30): show its buttons (the join screen
    // reads A / +) and set it up for 0x37.
    if (event.reportId === 0x30 && data.length >= 2) {
      state = { ...state, connected: true, buttons: parseButtons(data[0], data[1]), nunchuk: null, gyro: null, ir: null, shake: 0, at: performance.now() }; previousAccel = null; emit();
      if (!initialising && performance.now() - lastSetup > 1500) { lastSetup = performance.now(); initialise().catch(() => {}); }
      return;
    }
    if (event.reportId !== 0x37 || data.length < 21) return;
    const r = parseReport37(data);
    let gyro = null;
    if (motionPlus) {
      const ext = data.subarray(15, 21), report = parseMotionPlus(ext);
      if (report) { gyro = { ...calibration.sample(report), at: performance.now() }; r.nunchuk = report.extension ? state.nunchuk : null; }
      else { r.nunchuk = parsePassthroughNunchuk(ext); gyro = state.gyro; }
    }
    // Shake (melee): a sharp change of the remote's acceleration vector.
    const jolt = previousAccel ? Math.hypot(...r.accel.map((v, i) => v - previousAccel[i])) : 0; previousAccel = r.accel;
    state = { connected: true, ...r, gyro, motionPlus, battery: state.battery, batteryLow: state.batteryLow, at: performance.now(), shake: jolt };
    emit();
  }
  return {
    get supported() { return !!hid; },
    get state() { return state; },
    calibrate() { calibration.reset(); state = { ...state, gyro: null }; emit(); },
    get device() { return device; },
    // Player LEDs (output report 0x11, bits 4-7); local play lights the slot.
    async setLeds(mask) { leds = mask & 0xf0; if (device) await send(0x11, [leds | rumbling]); },
    get leds() { return leds; },
    // Rumble (bit 0 of every output report): a short pulse, like the Wii Menu's hover tick.
    rumble(ms = 40) {
      if (!device) return;
      clearTimeout(rumbleTimer); rumbling = 1; send(0x10, [1]).catch(() => {});
      rumbleTimer = setTimeout(() => { rumbling = 0; if (device) send(0x10, [0]).catch(() => {}); }, Math.max(10, Math.min(1000, ms)));
    },
    requestStatus() { if (device) send(0x15, [rumbling]).catch(() => {}); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // Must run from a user gesture (Chrome shows the device picker).
    async connect() {
      if (!hid) throw new Error('WebHID is not available in this browser (use Chrome or Edge).');
      const [picked] = await hid.requestDevice({ filters: WIIMOTE_FILTERS });
      if (!picked) return false;
      await this.open(picked); return true;
    },
    // An already-granted device (navigator.hid.getDevices()). A DolphinBar in
    // mode 4 exposes four of these, one per Wii Remote slot, remote or not:
    // the remote counts as present once it sends a report.
    async open(picked) {
      if (device && device !== picked) await this.disconnect();
      device = picked; if (!device.opened) await device.open();
      hid?.addEventListener?.('disconnect', disconnected);
      device.addEventListener('inputreport', onInput); lastSetup = performance.now();
      await initialise();
      if (leds) await send(0x11, [leds]).catch(() => {});
    },
    async disconnect() { clearTimeout(rumbleTimer); rumbling = 0; hid?.removeEventListener?.('disconnect', disconnected); pendingRead?.reject(); if (device) { device.removeEventListener('inputreport', onInput); try { await device.close(); } catch {} } device = null; resetState(); },
  };
}

const isWiimote = d => WIIMOTE_FILTERS.some(f => d?.vendorId === f.vendorId && d?.productId === f.productId);
// Wii Remotes this site may already open without a picker.
export async function grantedWiimotes(hid = globalThis.navigator?.hid) {
  if (!hid?.getDevices) return [];
  return (await hid.getDevices()).filter(isWiimote);
}
// The device picker (needs a user gesture); Chrome lists each DolphinBar slot.
export async function requestWiimotes(hid = globalThis.navigator?.hid) {
  if (!hid?.requestDevice) throw new Error('WebHID is not available in this browser (use Chrome or Edge).');
  return (await hid.requestDevice({ filters: WIIMOTE_FILTERS })).filter(isWiimote);
}
