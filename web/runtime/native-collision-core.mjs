// Address-parameterised copy of native-collision.mjs for databases other
// than the verified Kino one (native-collision.mjs stays unchanged). Same
// original CM_LoadMap / CM_BoxTrace / CM_TransformedBoxTrace ABI.
import { NATIVE_COLLISION } from './native-collision.mjs';
import { readTraceMaterial } from './trace-material.mjs';

export const ZOMBIE_COLLISION_ADDRESSES = Object.freeze({ ...NATIVE_COLLISION, threadInfo: 0x80a32480 });
// Multiplayer REL (wii_t5mp_revf_rel.rel). Code from build/mp-rel-address-map.json
// (masked match + call-graph checks; initializeHunk by its 5 string literals).
// dvarPool: Dvar_Init's pool store moved from +0x3530 to +0x39E0 of its base
// (zombie lis 0x80F2/0x44C8, MP lis 0x80FE/0x40E0), read off both functions.
export const MP_COLLISION_ADDRESSES = Object.freeze({
  initializeHunk: 0x80a902b4, loadMap: 0x809f3fb0, boxTrace: 0x809fba8c, initializeContext: 0x809f8e80,
  transformedBoxTrace: 0x809fbb18, allocateDvars: 0x80a9a1d0, dvarPool: 0x80fe40e0 + 0x39e0,
  registerBool: 0x80a98528, doubleSidedDvar: 0x80f8dfb0, doubleSidedName: 0x80d9b500,
  map: 0x80f5f380, threadInfo: 0x80a17dec,
});
// World at War REL (cod5_revf_rel.rel), abi 't4': matched from the zombie REL
// (initializeHunk/loadMap/allocateDvars/registerBool/map by masked match +
// string/call checks). CM_BoxTrace 0x8098FFD4 / CM_TransformedBoxTrace
// 0x809903C4 by shape: the IW trace wrapper (memset 56, fraction 1.0 at +16;
// the box one marks hitId 254 at +42 where Black Ops uses +38) forwarding
// (results, start, end, mins, maxs, model, brushmask, r10, [sp+8]) to the
// trace cores 0x8098F8AC / 0x8099020C. Callers (CG_Trace and others) pass
// model 0 and r10 = [sp+8] = 0 for the box trace; the transformed core reads
// its angles vector from [sp+8]. No trace context, no thread-info table and
// no doublesided_raycasts dvar in WaW. The clip map resolves as type 12 like
// Black Ops (the zone directory lists it under the type-11 alias).
// dvarPool: Dvar_Init stores its pool at lis 0x80D1 + 6288.
export const T4_COLLISION_ADDRESSES = Object.freeze({
  abi: 't4',
  initializeHunk: 0x809d0a64, loadMap: 0x8098890c, boxTrace: 0x8098ffd4, transformedBoxTrace: 0x809903c4,
  allocateDvars: 0x809d9bf8, dvarPool: 0x80d11890, registerBool: 0x809d8e00, doubleSidedDvar: null, doubleSidedName: null,
  map: 0x80c9e300, threadInfo: null, initializeContext: null,
  // clipMap_t: numSubModels +148 (mak 204 = highest "*203" brush model + 1), cmodels +152, mapEnts +180.
  mapLayout: Object.freeze({ bytes: 360, inUse: 4, subModels: 148 }),
  // trace_t: hitId u16 +42 (254 = none), allsolid +46, startsolid +47 (a 1x1x1
  // box started 0.5-4 units inside a 6-unit Makin wall brush: fraction 0, 1/1).
  resultLayout: Object.freeze({ allSolid: 46, startSolid: 47 }),
});
// WaW MP's 43 x 64 KiB virtual hunk pool normally comes from the same MEM2
// region our browser DB zones occupy. Reserve host-owned, nonoverlapping RAM.
// Pool-pointer global: 0x809AC8A4 / 0x809AC8D0; allocation stride: 0x809AC974.
export const T4MP_HUNK_RESERVE = Object.freeze({ pointer:0x80ddae6c, base:0x93d10000, bytes:43 * 65536 });
const SCRATCH = 0x93d00000, NAME = SCRATCH, CHECKSUM = SCRATCH + 0x400;
const RESULT = SCRATCH + 0x500, START = SCRATCH + 0x600, END = SCRATCH + 0x610;
const MINS = SCRATCH + 0x620, MAXS = SCRATCH + 0x630, CONTEXT = SCRATCH + 0x700;
const ORIGIN = SCRATCH + 0x640, AXIS = SCRATCH + 0x660, ANGLES = SCRATCH + 0x690, CALL_STACK = 0x817ff000;
// clipMap_t / trace_t fields the core reads (Black Ops layout by default).
const DEFAULT_MAP_LAYOUT = Object.freeze({ bytes: 332, inUse: 4, subModels: 140 });
const DEFAULT_RESULT_LAYOUT = Object.freeze({ allSolid: 42, startSolid: 43 });

export function anglesToAxisRows([pitch, yaw, roll]) {
  const r = Math.PI / 180, sp = Math.sin(pitch * r), cp = Math.cos(pitch * r), sy = Math.sin(yaw * r), cy = Math.cos(yaw * r), sr = Math.sin(roll * r), cr = Math.cos(roll * r);
  const right = [-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp];
  return [[cp * cy, cp * sy, -sp], right.map(n => -n), [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp]];
}

export function createNativeCollisionCore(database, A = ZOMBIE_COLLISION_ADDRESSES) {
  const { memory, call } = database;
  const view = (address, length) => { const b = memory.view(address, length); return new DataView(b.buffer, b.byteOffset, length); };
  const vector = (address, value) => {
    if (!value || value.length !== 3 || !Array.from(value).every(Number.isFinite)) throw new Error('Collision vectors need three finite components.');
    value.forEach((n, i) => view(address, 12).setFloat32(i * 4, n));
  };
  const t4 = A.abi === 't4', ML = A.mapLayout ?? DEFAULT_MAP_LAYOUT, RL = A.resultLayout ?? DEFAULT_RESULT_LAYOUT;
  const checkResult = () => {
    const result = view(RESULT, 56), fraction = result.getFloat32(16), normal = [0, 4, 8].map(o => result.getFloat32(o));
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 || !normal.every(Number.isFinite)) throw new Error('Native collision returned invalid trace data.');
    return { fraction, normal, surfaceFlags: result.getUint32(20), contents: result.getUint32(24), material: readTraceMaterial(memory, result), allSolid: !!result.getUint8(RL.allSolid), startSolid: !!result.getUint8(RL.startSolid), gameplayReady: false };
  };
  let loaded = false, loadedName, mapInfo, failed = false;
  return {
    loadMap(name) {
      if (failed) throw new Error('Dispose the database after interrupted collision initialization.');
      if (loaded) { if (name !== loadedName) throw new Error('Native collision map switching is not ported yet.'); return mapInfo; }
      if (!database.findAsset(A.clipMapType ?? 12, name)) throw new Error('Original collision map is not registered.');
      const bytes = new TextEncoder().encode(name + '\0');
      if (bytes.length > 1024) throw new Error('Collision map name is too long.');
      failed = true;
      memory.copy(NAME, bytes); memory.clear(CHECKSUM, 4);
      if (A.hunkReserve && !view(A.hunkReserve.pointer,4).getUint32(0)) {
        const {pointer,base,bytes} = A.hunkReserve;
        if (!Number.isInteger(pointer) || !Number.isInteger(base) || !Number.isInteger(bytes) || base < 0x93d10000 || base % 65536 || bytes <= 0 || base + bytes > 0x94000000) throw Error('Invalid isolated collision hunk reserve.');
        memory.clear(base,bytes); view(pointer,4).setUint32(0,base);
      }
      call(A.initializeHunk);
      if (!view(A.dvarPool, 4).getUint32(0)) call(A.allocateDvars);
      if (!view(A.dvarPool, 4).getUint32(0)) throw new Error('Original dvar pool allocation did not store its pool.');
      if (A.doubleSidedDvar && !view(A.doubleSidedDvar, 4).getUint32(0)) {
        if (new TextDecoder().decode(memory.view(A.doubleSidedName, 21)) !== 'doublesided_raycasts\0') throw new Error('Retail collision dvar provenance mismatch.');
        const dvar = call(A.registerBool, [A.doubleSidedName, 0, 128]);
        if (!dvar || new TextDecoder().decode(memory.view(view(dvar, 28).getUint32(0), 21)) !== 'doublesided_raycasts\0' || view(dvar, 28).getUint8(24) !== 0) throw new Error('Native collision dvar registration failed.');
        view(A.doubleSidedDvar, 4).setUint32(0, dvar);
      }
      call(A.loadMap, [NAME, CHECKSUM]);
      const map = view(A.map, ML.bytes);
      if (!map.getUint32(0) || map.getUint32(ML.inUse) !== 1 || !map.getUint32(ML.subModels)) throw new Error('Native collision map initialization is incomplete.');
      if (A.threadInfo && !call(A.threadInfo, [3])) throw new Error('Original collision thread-local storage is not initialized.');
      loaded = true; loadedName = name; failed = false;
      return mapInfo = Object.freeze({ name, checksum: view(CHECKSUM, 4).getUint32(0), subModels: map.getUint32(ML.subModels), originalEntry: A.loadMap, gameplayReady: false });
    },
    trace({ start, end, mins = [0, 0, 0], maxs = [0, 0, 0], mask = 1 }) {
      if (!loaded) throw new Error('Load the original collision map before tracing.');
      if (failed) throw new Error('Dispose the database after an interrupted collision trace.');
      if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) throw new Error('Collision contents mask is invalid.');
      vector(START, start); vector(END, end); vector(MINS, mins); vector(MAXS, maxs);
      if (mins.some((n, i) => n > maxs[i])) throw new Error('Collision box bounds are inverted.');
      failed = true;
      if (t4) { view(CALL_STACK + 8, 4).setUint32(0, 0); call(A.boxTrace, [RESULT, START, END, MINS, MAXS, 0, mask, 0], CALL_STACK); }
      else { memory.clear(CONTEXT, 40); call(A.initializeContext, [CONTEXT]); call(A.boxTrace, [RESULT, START, END, MINS, MAXS, mask, CONTEXT]); }
      const out = checkResult(); failed = false;
      return { ...out, originalEntry: A.boxTrace };
    },
    traceModel({ model, start, end, mins = [0, 0, 0], maxs = [0, 0, 0], mask = 1, origin = [0, 0, 0], angles = [0, 0, 0] }) {
      if (!loaded) throw new Error('Load the original collision map before tracing.');
      if (failed) throw new Error('Dispose the database after an interrupted collision trace.');
      if (!Number.isInteger(model) || model < 1 || model >= mapInfo.subModels) throw new Error('Collision submodel index is invalid.');
      if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) throw new Error('Collision contents mask is invalid.');
      vector(START, start); vector(END, end); vector(MINS, mins); vector(MAXS, maxs); vector(ORIGIN, origin);
      if (mins.some((n, i) => n > maxs[i])) throw new Error('Collision box bounds are inverted.');
      if (t4) {
        // WaW's transformed wrapper clears the result itself and takes angles.
        if (!angles || angles.length !== 3 || !angles.every(Number.isFinite)) throw new Error('Collision angles are invalid.');
        vector(ANGLES, angles); view(CALL_STACK + 8, 4).setUint32(0, ANGLES);
      } else {
        anglesToAxisRows(angles).flat().forEach((n, i) => { if (!Number.isFinite(n)) throw new Error('Collision angles are invalid.'); view(AXIS + i * 4, 4).setFloat32(0, n); });
        memory.clear(RESULT, 56); view(RESULT + 16, 4).setFloat32(0, 1); view(RESULT + 38, 2).setUint16(0, 254);
        view(CALL_STACK + 8, 4).setUint32(0, AXIS);
      }
      failed = true;
      call(A.transformedBoxTrace, [RESULT, START, END, MINS, MAXS, model, mask, ORIGIN], CALL_STACK);
      const out = checkResult(); failed = false;
      return { ...out, model, originalEntry: A.transformedBoxTrace };
    },
  };
}
