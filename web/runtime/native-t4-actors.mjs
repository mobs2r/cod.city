// Actor data for World at War Wii (T4) bodies, in the shape the actor service
// takes (build/mp-actors.json / kino actors): bone names, parents, bind pose,
// per-bone hit boxes and hit-location classes, read from WaW's own structures.
//  - Script strings: gScrMemTreePub.mt_buffer (pointer at 0x80DB1200, set by
//    the original SL_Init); string id N is at buffer + N*12 + 4. All 52 bones
//    of charw_usa_raider_1 resolve (tag_origin, j_mainroot, tag_sync, ...).
//  - XModel: +8 bone name ids, +12 parent distances, +24 partClassification,
//    +28 baseMat (Black Ops offsets), +152 XBoneInfo[] of 40 bytes (bounds
//    mins/maxs, offset, radiusSquared +36); Black Ops keeps 44-byte entries at +172.
export const T4_SCRIPT_STRINGS = Object.freeze({ bufferPointer: 0x80db1200, stride: 12, offset: 4 });
export const T4_BONE_INFO = Object.freeze({ pointer: 152, stride: 40, radiusSquared: 36 });

const dv = (memory, a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
export function t4ScriptString(memory, id) {
  const buffer = dv(memory, T4_SCRIPT_STRINGS.bufferPointer, 4).getUint32(0);
  if (!buffer || !Number.isInteger(id) || id < 0 || id > 0xffff) return null;
  const bytes = memory.view(buffer + id * T4_SCRIPT_STRINGS.stride + T4_SCRIPT_STRINGS.offset, 64), end = bytes.indexOf(0);
  const s = end > 0 ? new TextDecoder('latin1').decode(bytes.subarray(0, end)) : null;
  return s && /^[\x21-\x7e]+$/.test(s) ? s : null;
}

// model: readNativeCharacterModel(..., { layout: T4_XMODEL_LAYOUT }); address: its XModel.
export function readT4ActorData(memory, address, model) {
  const u32 = a => dv(memory, a, 4).getUint32(0), f32 = a => dv(memory, a, 4).getFloat32(0);
  const n = model.numBones, roots = model.numRootBones;
  const bones = model.boneIds.map(id => t4ScriptString(memory, id) ?? `#${id}`);
  if (new Set(bones).size !== n) throw new Error(`${model.name} bone names are not unique.`);
  const parents = model.boneIds.map((_, i) => i < roots ? -1 : i - model.parents[i - roots]);
  if (parents.some((p, i) => p >= i)) throw new Error(`${model.name} parents are not ordered.`);
  const info = u32(address + T4_BONE_INFO.pointer);
  const hitBoxes = info ? Array.from({ length: n }, (_, i) => {
    const o = info + i * T4_BONE_INFO.stride, box = Array.from({ length: 6 }, (_, k) => f32(o + k * 4));
    if (box.every(v => v === 0)) return null;
    if (!box.every(Number.isFinite) || box[0] > box[3] || box[1] > box[4] || box[2] > box[5]) throw new Error(`${model.name} bone ${bones[i]} hit box is invalid.`);
    return { mins: box.slice(0, 3).map(v => +v.toFixed(3)), maxs: box.slice(3).map(v => +v.toFixed(3)), radiusSquared: +f32(o + T4_BONE_INFO.radiusSquared).toFixed(3) };
  }) : null;
  const parts = u32(address + 24), partClassification = parts ? [...memory.view(parts, n)] : null;
  return { numBones: n, numRootBones: roots, boneIds: model.boneIds.slice(), bones, parents, bind: model.bindPose.map(b => b.slice(0, 7).map(v => +v.toFixed(6))), hitBoxes, partClassification };
}
