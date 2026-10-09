import { WiiAddressSpace, loadDolImage, loadRelImage } from './wii-memory.mjs';
import { readWiiAnimationStreamLayout } from './wii-animation.mjs';

export const NATIVE_ANIMATION_BIND = 0x80ab45e8;
export const NATIVE_ANIMATION_SAMPLE = Object.freeze({ byteFrames: 0x80ab6d3c, shortFrames: 0x80ab8308, finalFrame: 0x80ab59cc });
const DESCRIPTOR = 0x93e00000, SOURCE = DESCRIPTOR + 0x1000, CURSOR = DESCRIPTOR + 0x2000;
const PAYLOAD = DESCRIPTOR + 0x10000, NAME = DESCRIPTOR + 0x3000, NOTIFIES = DESCRIPTOR + 0x4000;
const BONE_MAP = DESCRIPTOR + 0x5000, SKIP_MASK = DESCRIPTOR + 0x5800, POSE = DESCRIPTOR + 0x6000;
const MODEL = 0x93c00000, MODEL_POSE = MODEL + 0x1000, MODEL_STATE = MODEL + 0x3000;
const DOBJ = MODEL + 0x4000, MODELS = MODEL + 0x5000, MODEL_MASK = MODEL + 0x6000, MODEL_ZERO_MASK = MODEL_MASK + 32;
const MODEL_ARRAYS = MODEL + 0x8000;
export const NATIVE_MODEL_POSE = Object.freeze({ bindLocals: 0x80aab534, roots: 0x80aaa6e0, children: 0x80aaacf8 });
const POINTER_FIELDS = { bones: 68, dataByte: 72, dataShort: 76, dataInt: 80, randomByte: 88, randomShort: 84, randomInt: 92, indices: 96 };

// ABI marshalling only. The translated retail PPC routine mutates all stream
// pointers and restores the original name/notifies. The retail sampler below
// evaluates local bone transforms; it is not the full DObj hierarchy, blending
// graph, weapon state machine, or playable gameplay.
export function createNativeAnimationBinder(runtime, dolBytes, relBytes) {
  if (typeof runtime._codtendo_set_gpr !== 'function' || typeof runtime._codtendo_set_lr !== 'function' || typeof runtime._codtendo_set_gqr !== 'function') throw new Error('Rebuild the animation subset with its ABI exports.');
  if (!runtime._codtendo_init()) throw new Error('Native animation memory allocation failed.');
  const memory = new WiiAddressSpace({ memory: { get buffer() { return runtime.HEAPU8.buffer; } }, mem1Bytes: runtime._codtendo_mem1_size(), mem2Bytes: runtime._codtendo_mem2_size(), mem1Offset: runtime._codtendo_mem1_pointer(), mem2Offset: runtime._codtendo_mem2_pointer() });
  loadDolImage(memory, dolBytes); loadRelImage(memory, relBytes, 0x80800000);
  const view = (a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  let disposed = false, current = null;
  function call(address, registers, floats = []) {
    runtime._codtendo_set_gpr(1, 0x817ff000);
    registers.forEach((n, i) => runtime._codtendo_set_gpr(i + 3, n));
    floats.forEach((n, i) => runtime._codtendo_set_fpr(i + 1, n));
    runtime._codtendo_set_lr(0); runtime._codtendo_set_pc(address);
    let steps = 0;
    while (runtime._codtendo_get_pc() !== 0 && steps++ < 4096) if (runtime._codtendo_step() !== 1) throw new Error(`Translated Wii animation stopped at 0x${(runtime._codtendo_get_pc() >>> 0).toString(16)} (instruction 0x${(runtime._codtendo_get_srr0() >>> 0).toString(16)}).`);
    if (runtime._codtendo_get_pc() !== 0 || runtime._codtendo_get_exception()) throw new Error('Translated Wii animation failed to return cleanly.');
  }
  // Retail main-DOL paired-single startup: sets HID2 PSE/LSQE and resets
  // GQR0..7. Do not silently disable CPU legality checks for isolated calls.
  call(0x800aa890, []);
  // Game-specific quantization state from retail REL 0x80A318C0..80A318EC:
  // unsigned byte/short, signed byte/short. This is CPU ABI setup, not a
  // substitute sampler; otherwise byte data is incorrectly read as floats.
  [0x00040004, 0x00050005, 0x00060006, 0x00070007].forEach((value, i) => runtime._codtendo_set_gqr(i + 2, value));
  const readPose = (address, count) => {
    const v = view(address, count * 32);
    return Array.from({ length: count }, (_, i) => ({ quaternion: [0, 4, 8, 12].map(o => v.getFloat32(i * 32 + o)), translation: [16, 20, 24].map(o => v.getFloat32(i * 32 + o)), translationWeight: v.getFloat32(i * 32 + 28) }));
  };
  return {
    memory,
    bind(animation, payload) {
      if (disposed) throw new Error('Native animation binder was disposed.');
      const layout = readWiiAnimationStreamLayout(payload);
      if (payload.length > 1024 * 1024 || !animation?.name || animation.notifyCount !== animation.notifies?.length || animation.notifyCount > 255 || layout.header.numBones > 160 || layout.header.numFrames !== animation.numFrames || layout.header.numBones !== animation.boneIds?.length || layout.header.notifyCount !== animation.notifyCount) throw new Error('Invalid native animation binding inputs.');
      const name = new TextEncoder().encode(animation.name + '\0');
      if (name.length > 256) throw new Error('Native animation name is too long.');
      for (const n of animation.notifies) if (!Number.isInteger(n.id) || n.id <= 0 || n.id > 65535 || !Number.isFinite(n.time) || n.time < 0 || n.time > 1) throw new Error('Invalid native animation notify.');
      memory.clear(DESCRIPTOR, 0x10000 + payload.length);
      memory.copy(PAYLOAD, payload); memory.copy(NAME, name);
      view(DESCRIPTOR + 4, 4).setUint32(0, SOURCE); view(CURSOR, 4).setUint32(0, PAYLOAD);
      view(SOURCE, 4).setUint32(0, NAME); view(SOURCE + 100, 4).setUint32(0, NOTIFIES);
      animation.notifies.forEach((n, i) => { const v = view(NOTIFIES + i * 8, 8); v.setUint16(0, n.id); v.setFloat32(4, n.time); });
      call(NATIVE_ANIMATION_BIND, [DESCRIPTOR, CURSOR]);
      const bound = view(DESCRIPTOR + 8, 4).getUint32(0);
      if (bound !== PAYLOAD || view(CURSOR, 4).getUint32(0) !== PAYLOAD + layout.consumedBytes) throw new Error('Native animation layout disagrees with the validated stream.');
      for (const [field, offset] of Object.entries(POINTER_FIELDS)) if (view(bound + offset, 4).getUint32(0) !== PAYLOAD + layout.arrays[field].offset) throw new Error(`Native ${field} pointer did not bind correctly.`);
      if (view(bound, 4).getUint32(0) !== NAME || view(bound + 100, 4).getUint32(0) !== NOTIFIES) throw new Error('Native animation name/notify preservation failed.');
      current = { animation, layout, address: bound };
      return { address: bound, payloadAddress: PAYLOAD, layout, nameAddress: NAME, notifyAddress: NOTIFIES, name: animation.name, status: 'retail-stream-bound-not-pose-sampled' };
    },
    sample(normalizedTime) {
      if (disposed) throw new Error('Native animation binder was disposed.');
      if (!current) throw new Error('Bind a retail animation before sampling.');
      if (!Number.isFinite(normalizedTime) || normalizedTime < 0 || normalizedTime > 1) throw new Error('Animation time must be between 0 and 1.');
      const count = current.layout.header.numBones;
      memory.clear(BONE_MAP, 256); memory.clear(SKIP_MASK, 32); memory.clear(POSE, count * 32);
      memory.copy(BONE_MAP, Uint8Array.from({ length: count }, (_, i) => i));
      // Direct sampler ABI, identity destination mapping, one unblended clip.
      // Final frame uses the retail endpoint routine instead of reading frame+1.
      if (normalizedTime === 1) call(NATIVE_ANIMATION_SAMPLE.finalFrame, [current.address, BONE_MAP, POSE, SKIP_MASK], [1]);
      else call(current.layout.header.numFrames < 256 ? NATIVE_ANIMATION_SAMPLE.byteFrames : NATIVE_ANIMATION_SAMPLE.shortFrames, [current.address, BONE_MAP, POSE, SKIP_MASK], [normalizedTime, 1]);
      return readPose(POSE, count);
    },
    sampleModel(model, zoneBytes, boneNames, normalizedTime = null) {
      if (disposed) throw new Error('Native animation binder was disposed.');
      const count = model?.numBones, children = count - model?.numRootBones;
      if (!Number.isInteger(count) || count < 1 || count > 160 || !Number.isInteger(children) || children < 0 || model.numRootBones < 1 || !Array.isArray(boneNames) || boneNames.length !== count || boneNames.some(n => typeof n !== 'string') || new Set(boneNames).size !== count) throw new Error('Invalid native model skeleton inputs.');
      if (model.parents?.length !== children || model.parents.some((d, i) => !d || d > i + model.numRootBones)) throw new Error('Invalid native model parent distances.');
      const copyZone = (address, offset, length) => {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > zoneBytes.length) throw new Error('Truncated native model skeleton array.');
        memory.copy(address, zoneBytes.subarray(offset, offset + length));
      };
      memory.clear(MODEL, 0x10000);
      copyZone(MODEL, model.headerOffset, 252);
      if (memory.view(MODEL + 4, 2)[0] !== count || memory.view(MODEL + 4, 2)[1] !== model.numRootBones) throw new Error('Native model header disagrees with its skeleton.');
      let array = MODEL_ARRAYS;
      for (const [field, offset, length] of [[12, model.boneOffsets.parents, children], [16, model.boneOffsets.quats, children * 8], [20, model.boneOffsets.translations, children * 16]]) {
        if (length) { copyZone(array, offset, length); view(MODEL + field, 4).setUint32(0, array); array = Math.ceil((array + length) / 4) * 4; }
      }
      view(MODEL_STATE + 64, 4).setUint32(0, MODEL_POSE);
      view(DOBJ + 132, 4).setUint32(0, MODELS); memory.copy(DOBJ + 9, Uint8Array.of(1)); view(MODELS, 4).setUint32(0, MODEL);
      const resetMask = () => { memory.clear(MODEL_MASK, 20); const mask = view(MODEL_MASK, 20); for (let i = 0; i < count; i++) { const o = (i >>> 5) * 4; mask.setUint32(o, (mask.getUint32(o) | (0x80000000 >>> (i & 31))) >>> 0); } };
      resetMask(); call(NATIVE_MODEL_POSE.bindLocals, [DOBJ, MODEL_POSE, MODEL_MASK]);
      if (normalizedTime !== null) {
        this.sample(normalizedTime); // original clip evaluator, no JS interpolation
        const bones = view(current.address + current.layout.arrays.bones.offset, current.layout.arrays.bones.bytes);
        // Stream IDs are original zone-bone indices until the retail remap
        // runs; resolve their names explicitly instead of assuming bone order.
        const streamNames = Array.from({ length: current.layout.header.numBones }, (_, i) => current.animation.boneNames[bones.getUint16(i * 2)]);
        for (const [i, name] of boneNames.entries()) {
          const source = streamNames.indexOf(name);
          // Clips omit static tags such as tag_brass. Keep the retail bind
          // rotation initialized above, with zero animation translation.
          if (source < 0) continue;
          memory.copy(MODEL_POSE + i * 32, memory.view(POSE + source * 32, 32));
        }
      }
      resetMask();
      call(NATIVE_MODEL_POSE.roots, [MODEL, MODEL_STATE, 0, MODEL_MASK]);
      if (children) call(NATIVE_MODEL_POSE.children, [MODEL, MODEL_STATE, model.numRootBones, MODEL_MASK, MODEL_ZERO_MASK]);
      // +28 is no longer a translation accumulator weight after hierarchy:
      // it is the native rotation-matrix factor 2 / quaternion norm squared.
      return readPose(MODEL_POSE, count).map(({ translationWeight, ...bone }) => ({ ...bone, matrixScale: translationWeight }));
    },
    dispose() { if (!disposed) runtime._codtendo_shutdown(); disposed = true; },
  };
}
