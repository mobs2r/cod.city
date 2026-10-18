// Original Wii collision in the SAME address space as the native asset DB.
// This marshals the ABI; it does not substitute a JS collision algorithm.
import { readTraceMaterial } from './trace-material.mjs';
export const NATIVE_COLLISION = Object.freeze({
  initializeHunk: 0x80a8a0e0, loadMap: 0x80a14bb0, boxTrace: 0x80a1cb5c, initializeContext: 0x80a19f50,
  transformedBoxTrace: 0x80a1cbe8, allocateDvars: 0x80a94748, dvarPool: 0x80f20000 + 17608 + 13616,
  registerBool: 0x80a92a90, doubleSidedDvar: 0x80eeb030, doubleSidedName: 0x80d922b0,
  map: 0x80ed4300,
});
const SCRATCH = 0x93d00000, NAME = SCRATCH, CHECKSUM = SCRATCH + 0x400;
const RESULT = SCRATCH + 0x500, START = SCRATCH + 0x600, END = SCRATCH + 0x610;
const MINS = SCRATCH + 0x620, MAXS = SCRATCH + 0x630, CONTEXT = SCRATCH + 0x700;
const ORIGIN = SCRATCH + 0x640, AXIS = SCRATCH + 0x660, CALL_STACK = 0x817ff000;

// Engine AnglesToAxis: forward, left (= -right), up rows.
function anglesToAxisRows([pitch, yaw, roll]) {
  const r = Math.PI / 180, sp = Math.sin(pitch * r), cp = Math.cos(pitch * r), sy = Math.sin(yaw * r), cy = Math.cos(yaw * r), sr = Math.sin(roll * r), cr = Math.cos(roll * r);
  const right = [-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp];
  return [[cp * cy, cp * sy, -sp], right.map(n => -n), [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp]];
}

export function createNativeCollision(database) {
  const { memory, call } = database;
  const view = (address, length) => { const b = memory.view(address, length); return new DataView(b.buffer, b.byteOffset, length); };
  const vector = (address, value) => {
    if (!value || value.length !== 3 || !Array.from(value).every(Number.isFinite)) throw new Error('Collision vectors need three finite components.');
    value.forEach((n, i) => view(address, 12).setFloat32(i * 4, n));
  };
  let loaded = false, loadedName, mapInfo, failed = false;
  return {
    loadMap(name = 'maps/zombie_theater.d3dbsp') {
      if (failed) throw new Error('Dispose the database after interrupted collision initialization.');
      if (loaded) {
        if (name !== loadedName) throw new Error('Native collision map switching is not ported yet.');
        return mapInfo;
      }
      const asset = database.findAsset(12, name);
      if (!asset) throw new Error('Original collision map is not registered.');
      const bytes = new TextEncoder().encode(name + '\0');
      if (bytes.length > 1024) throw new Error('Collision map name is too long.');
      failed = true;
      memory.copy(NAME, bytes); memory.clear(CHECKSUM, 4);
      if (!loaded) call(NATIVE_COLLISION.initializeHunk);
      if (!view(NATIVE_COLLISION.dvarPool, 4).getUint32(0)) call(NATIVE_COLLISION.allocateDvars);
      // Replay the exact Com_RegisterDvars registration at 80A282B8..282C8:
      // doublesided_raycasts, false, flags 128. Do not let a NULL dvar read
      // accidentally consult Wii physical low RAM and appear to work.
      if (!view(NATIVE_COLLISION.doubleSidedDvar, 4).getUint32(0)) {
        const nameBytes = memory.view(NATIVE_COLLISION.doubleSidedName, 21);
        if (new TextDecoder().decode(nameBytes) !== 'doublesided_raycasts\0') throw new Error('Retail collision dvar provenance mismatch.');
        const dvar = call(NATIVE_COLLISION.registerBool, [NATIVE_COLLISION.doubleSidedName, 0, 128]);
        if (!dvar || new TextDecoder().decode(memory.view(view(dvar, 28).getUint32(0), 21)) !== 'doublesided_raycasts\0' || view(dvar, 28).getUint8(24) !== 0) throw new Error('Native collision dvar registration failed.');
        view(NATIVE_COLLISION.doubleSidedDvar, 4).setUint32(0, dvar);
      }
      call(NATIVE_COLLISION.loadMap, [NAME, CHECKSUM]);
      const map = view(NATIVE_COLLISION.map, 332);
      if (!map.getUint32(0) || map.getUint32(4) !== 1 || !map.getUint32(140)) throw new Error('Native collision map initialization is incomplete.');
      const threadInfo = call(0x80a32480, [3]);
      if (!threadInfo) throw new Error('Original collision thread-local storage is not initialized.');
      memory.view(threadInfo, 20);
      loaded = true; loadedName = name; failed = false;
      return mapInfo = Object.freeze({ name, checksum: view(CHECKSUM, 4).getUint32(0), subModels: map.getUint32(140), originalEntry: NATIVE_COLLISION.loadMap, gameplayReady: false });
    },
    trace({ start, end, mins = [0, 0, 0], maxs = [0, 0, 0], mask = 1 }) {
      if (!loaded) throw new Error('Load the original collision map before tracing.');
      if (failed) throw new Error('Dispose the database after an interrupted collision trace.');
      if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) throw new Error('Collision contents mask is invalid.');
      vector(START, start); vector(END, end); vector(MINS, mins); vector(MAXS, maxs);
      if (mins.some((n, i) => n > maxs[i])) throw new Error('Collision box bounds are inverted.');
      memory.clear(CONTEXT, 40); call(NATIVE_COLLISION.initializeContext, [CONTEXT]);
      // CM_BoxTrace initializes its retail 56-byte trace. Its final argument
      // is an original TraceThreadInfo context, not a guessed boolean.
      failed = true;
      call(NATIVE_COLLISION.boxTrace, [RESULT, START, END, MINS, MAXS, mask, CONTEXT]);
      const result = view(RESULT, 56);
      const fraction = result.getFloat32(16), normal = [0, 4, 8].map(o => result.getFloat32(o));
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 || !normal.every(Number.isFinite)) throw new Error('Native collision returned invalid trace data.');
      failed = false;
      return { fraction, normal, surfaceFlags: result.getUint32(20), contents: result.getUint32(24), material: readTraceMaterial(memory, result), allSolid: !!result.getUint8(42), startSolid: !!result.getUint8(43), originalEntry: NATIVE_COLLISION.boxTrace, gameplayReady: false };
    },
    // Brush entity (submodel) trace through the original CM_TransformedBoxTrace
    // (0x80A1CBE8): results, start, end, mins, maxs, model, brushmask, origin
    // in r3-r10 and the axis as the 9th (stack) argument. Like CM_BoxTrace,
    // the caller prepares the 56-byte result (zeroed, fraction 1, +38 = 254).
    traceModel({ model, start, end, mins = [0, 0, 0], maxs = [0, 0, 0], mask = 1, origin = [0, 0, 0], angles = [0, 0, 0] }) {
      if (!loaded) throw new Error('Load the original collision map before tracing.');
      if (failed) throw new Error('Dispose the database after an interrupted collision trace.');
      if (!Number.isInteger(model) || model < 1 || model >= mapInfo.subModels) throw new Error('Collision submodel index is invalid.');
      if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) throw new Error('Collision contents mask is invalid.');
      vector(START, start); vector(END, end); vector(MINS, mins); vector(MAXS, maxs); vector(ORIGIN, origin);
      if (mins.some((n, i) => n > maxs[i])) throw new Error('Collision box bounds are inverted.');
      anglesToAxisRows(angles).flat().forEach((n, i) => { if (!Number.isFinite(n)) throw new Error('Collision angles are invalid.'); view(AXIS + i * 4, 4).setFloat32(0, n); });
      memory.clear(RESULT, 56); view(RESULT + 16, 4).setFloat32(0, 1); view(RESULT + 38, 2).setUint16(0, 254);
      view(CALL_STACK + 8, 4).setUint32(0, AXIS);
      failed = true;
      call(NATIVE_COLLISION.transformedBoxTrace, [RESULT, START, END, MINS, MAXS, model, mask, ORIGIN], CALL_STACK);
      const result = view(RESULT, 56);
      const fraction = result.getFloat32(16), normal = [0, 4, 8].map(o => result.getFloat32(o));
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 || !normal.every(Number.isFinite)) throw new Error('Native collision returned invalid trace data.');
      failed = false;
      return { fraction, normal, surfaceFlags: result.getUint32(20), contents: result.getUint32(24), material: readTraceMaterial(memory, result), allSolid: !!result.getUint8(42), startSolid: !!result.getUint8(43), model, originalEntry: NATIVE_COLLISION.transformedBoxTrace, gameplayReady: false };
    },
  };
}
