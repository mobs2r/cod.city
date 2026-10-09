import { WiiAddressSpace, loadDolImage, loadRelImage } from './wii-memory.mjs';

export const NATIVE_MOVEMENT = Object.freeze({
  accelerate: 0x80816a64,
  clipVelocity: 0x80815938,
  minimumSpeedDvarPointer: 0x80e112e0,
  relBase: 0x80800000,
});

const PS = 0x93f00000, PML = PS + 0x1000, DIR = PS + 0x2000, DVAR = PS + 0x3000, OUTPUT = PS + 0x4000;
function vector(value, name) {
  if (!value || value.length !== 3 || !Array.from(value).every(Number.isFinite)) throw new Error(`${name} must contain three finite components.`);
}

// ABI bridge only. Acceleration/plane clipping are executed by the translated
// retail PPC functions; no JS movement formula or generic FPS fallback exists.
// This isolated harness is NOT a complete Pmove/game loop or playable mode.
export function createNativeMovement(runtime, dolBytes, relBytes) {
  for (const name of ['_codtendo_set_gpr', '_codtendo_set_fpr', '_codtendo_set_lr']) {
    if (typeof runtime[name] !== 'function') throw new Error('Native movement ABI exports are missing; rebuild the movement subset.');
  }
  if (!runtime._codtendo_init()) throw new Error('Native movement memory allocation failed.');
  const memory = new WiiAddressSpace({
    memory: { get buffer() { return runtime.HEAPU8.buffer; } },
    mem1Bytes: runtime._codtendo_mem1_size(), mem2Bytes: runtime._codtendo_mem2_size(),
    mem1Offset: runtime._codtendo_mem1_pointer(), mem2Offset: runtime._codtendo_mem2_pointer(),
  });
  loadDolImage(memory, dolBytes); loadRelImage(memory, relBytes, NATIVE_MOVEMENT.relBase);
  const view = (address, length) => { const bytes = memory.view(address, length); return new DataView(bytes.buffer, bytes.byteOffset, length); };
  const writeVector = (address, value) => { const v = view(address, 12); value.forEach((n, i) => v.setFloat32(i * 4, n)); };
  const readVector = address => { const v = view(address, 12); return [0, 4, 8].map(o => v.getFloat32(o)); };
  let disposed = false;
  function call(address, a, b, c, f1 = 0, f2 = 0) {
    if (disposed) throw new Error('Native movement was disposed.');
    runtime._codtendo_set_gpr(1, 0x817ff000);
    [a, b, c].forEach((value, i) => runtime._codtendo_set_gpr(i + 3, value));
    runtime._codtendo_set_fpr(1, f1); runtime._codtendo_set_fpr(2, f2);
    runtime._codtendo_set_lr(0); runtime._codtendo_set_pc(address);
    let steps = 0;
    while (runtime._codtendo_get_pc() !== 0 && steps++ < 64) {
      if (runtime._codtendo_step() !== 1) throw new Error(`Retail movement execution stopped at 0x${(runtime._codtendo_get_pc() >>> 0).toString(16)}.`);
    }
    if (runtime._codtendo_get_pc() !== 0 || runtime._codtendo_get_exception()) throw new Error('Retail movement failed to return cleanly.');
  }
  return {
    memory,
    accelerate({ velocity, wishDirection, wishSpeed, acceleration, dt, minimumSpeed, flags = 0 }) {
      if (disposed) throw new Error('Native movement was disposed.');
      vector(velocity, 'Velocity'); vector(wishDirection, 'Wish direction');
      // The caller must supply the engine dvar value. Its registration/default
      // has not been recovered yet; silently assuming a PC default is forbidden.
      if (![wishSpeed, acceleration, dt, minimumSpeed].every(n => Number.isFinite(n) && n >= 0) || dt > .066) throw new Error('Invalid native acceleration inputs; dt must be at most 66 ms.');
      memory.clear(PS, 0x5000);
      view(PS + 8, 4).setUint32(0, flags >>> 0); writeVector(PS + 44, velocity);
      writeVector(DIR, wishDirection); view(PML + 36, 4).setFloat32(0, dt);
      view(DVAR + 24, 4).setFloat32(0, minimumSpeed);
      view(NATIVE_MOVEMENT.minimumSpeedDvarPointer, 4).setUint32(0, DVAR);
      call(NATIVE_MOVEMENT.accelerate, PS, PML, DIR, wishSpeed, acceleration);
      return readVector(PS + 44);
    },
    clipVelocity(velocity, normal) {
      if (disposed) throw new Error('Native movement was disposed.');
      vector(velocity, 'Velocity'); vector(normal, 'Plane normal');
      writeVector(PS, velocity); writeVector(DIR, normal);
      call(NATIVE_MOVEMENT.clipVelocity, PS, DIR, OUTPUT);
      return readVector(OUTPUT);
    },
    dispose() { if (!disposed) runtime._codtendo_shutdown(); disposed = true; },
  };
}
