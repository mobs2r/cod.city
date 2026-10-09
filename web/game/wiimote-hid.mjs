// Wii Remote + Nunchuk over WebHID (Chrome/Edge), following the documented
// Wiimote HID protocol (WiiBrew): reporting mode 0x37 = core buttons +
// accelerometer + 10 bytes basic IR + 6 bytes extension; IR camera enabled
// with the standard sensitivity blocks; Nunchuk initialised unencrypted
// (0x55 -> 0xA400F0, 0x00 -> 0xA400FB). Report parsing is pure and tested.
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
  const accel = [data[2] << 2 | (data[0] >> 5 & 3), data[3] << 1 | (data[1] >> 5 & 1), data[4] << 1 | (data[1] >> 6 & 1)];
  return { buttons, accel, ir: irPointer(parseBasicIR(data.subarray(5, 15))), nunchuk: parseNunchuk(data.subarray(15, 21)) };
}

export function createWiimoteDriver(hid = globalThis.navigator?.hid) {
  let device = null, state = { connected: false, buttons: parseButtons(0, 0), accel: [512, 512, 512], ir: null, nunchuk: null, shake: 0 };
  const listeners = new Set(), emit = () => listeners.forEach(fn => fn(state));
  const send = (id, bytes) => device.sendReport(id, Uint8Array.from(bytes));
  const writeRegister = (address, data) => send(0x16, [0x04, address >> 16 & 255, address >> 8 & 255, address & 255, data.length, ...data, ...new Array(16 - data.length).fill(0)]);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function initialise() {
    await send(0x13, [0x04]); await wait(50); await send(0x1a, [0x04]); await wait(50);   // IR camera clock + enable
    await writeRegister(0xb00030, [0x08]); await wait(50);
    await writeRegister(0xb00000, IR_BLOCK1); await wait(50); await writeRegister(0xb0001a, IR_BLOCK2); await wait(50);
    await writeRegister(0xb00033, [0x01]); await wait(50); await writeRegister(0xb00030, [0x08]); await wait(50);  // basic IR mode
    await initialiseExtension();
  }
  async function initialiseExtension() {
    await writeRegister(0xa400f0, [0x55]); await wait(50); await writeRegister(0xa400fb, [0x00]); await wait(50);
    await send(0x12, [0x04, 0x37]);   // continuous reporting, mode 0x37
  }
  let previousAccel = null;
  function onInput(event) {
    const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    if (event.reportId === 0x20) { initialiseExtension().catch(() => {}); return; } // status: extension changed
    if (event.reportId !== 0x37) return;
    const r = parseReport37(data);
    // Shake (melee): a sharp change of the remote's acceleration vector.
    const jolt = previousAccel ? Math.hypot(...r.accel.map((v, i) => v - previousAccel[i])) : 0; previousAccel = r.accel;
    state = { connected: true, ...r, shake: jolt };
    emit();
  }
  return {
    get supported() { return !!hid; },
    get state() { return state; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // Must run from a user gesture (Chrome shows the device picker).
    async connect() {
      if (!hid) throw new Error('WebHID is not available in this browser (use Chrome or Edge).');
      const [picked] = await hid.requestDevice({ filters: WIIMOTE_FILTERS });
      if (!picked) return false;
      device = picked; if (!device.opened) await device.open();
      device.addEventListener('inputreport', onInput); await initialise();
      state = { ...state, connected: true }; emit(); return true;
    },
    async disconnect() { if (device) { device.removeEventListener('inputreport', onInput); try { await device.close(); } catch {} } device = null; state = { ...state, connected: false }; emit(); },
  };
}
