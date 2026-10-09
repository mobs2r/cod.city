// Retail Wii loaders: XAnimParts 0x808C63A0 (108 bytes), streaming
// layout 0x80AB45E8, bone remap 0x80AB4998, PAK filename hash 0x808DDB58.
// This reads assets, not a replacement animation or gameplay implementation.
const decoder = new TextDecoder();
export const WII_XANIM_BYTES = 108;

export function wiiPakNameHash(name) {
  if (typeof name !== 'string' || !/^[\x20-\x7e]+$/.test(name)) throw new Error('PAK filenames must be printable ASCII.');
  let hash = 5381;
  for (const c of name.toLowerCase()) hash = (Math.imul(hash, 65599) + c.charCodeAt(0)) >>> 0;
  return hash || 1;
}

export function readWiiAnimationHeader(bytes, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset + WII_XANIM_BYTES > bytes.length) throw new Error('Truncated Wii XAnimParts header.');
  const v = new DataView(bytes.buffer, bytes.byteOffset + offset, WII_XANIM_BYTES);
  const numFrames = v.getUint16(18), framerate = v.getFloat32(52), frequency = v.getFloat32(56);
  if (!Number.isFinite(framerate) || framerate <= 0 || framerate > 1000 || !Number.isFinite(frequency) || (numFrames===0?frequency!==0:frequency<=0)) throw new Error('Invalid Wii animation timing.');
  const boneCounts = [...bytes.subarray(offset + 28, offset + 40)], numBones = boneCounts[11];
  // Rotation and translation categories overlap; summing them is not a bone count.
  if (!numBones || boneCounts.some(n => n > numBones) || boneCounts.slice(0, 7).reduce((a, b) => a + b, 0) !== numBones || boneCounts.slice(7, 11).reduce((a, b) => a + b, 0) !== numBones) throw new Error('Invalid Wii animation bone counts.');
  return {
    headerOffset: offset, numFrames, framerate, frequency, static:numFrames===0, boneCounts, numBones,
    streamBytes: v.getUint32(24),
    flagsWord: v.getUint32(20), notifyCount: bytes[offset + 40], assetType: bytes[offset + 41],
    counts: { dataByte: v.getUint16(8), dataShort: v.getUint16(10), dataInt: v.getUint16(12), randomByte: v.getUint16(14), randomInt: v.getUint16(16), randomShort: v.getUint32(44), indices: v.getUint32(48) },
  };
}

export function findInlineWiiAnimations(bytes, scriptStrings) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), output = [];
  for (let h = 0; h + WII_XANIM_BYTES < bytes.length; h++) {
    if (bytes[h] !== 255 || v.getUint32(h) !== 0xffffffff || v.getUint32(h + 4) !== 0 || v.getUint32(h + 68) !== 0xffffffff) continue;
    let end = h + WII_XANIM_BYTES;
    while (end < Math.min(bytes.length, h + 364) && bytes[end] >= 32 && bytes[end] <= 126) end++;
    if (end === h + WII_XANIM_BYTES || bytes[end] !== 0) continue;
    const name = decoder.decode(bytes.subarray(h + WII_XANIM_BYTES, end));
    if (!/^[a-zA-Z0-9_./-]+$/.test(name)) continue;
    try {
      const header = readWiiAnimationHeader(bytes, h);
      let cursor = end + 1;
      if (cursor + header.numBones * 2 > bytes.length) continue;
      const boneIds = Array.from({ length: header.numBones }, (_, i) => v.getUint16(cursor + i * 2));
      const boneNames = boneIds.map(id => scriptStrings[id]);
      if (boneNames.some(n => typeof n !== 'string')) continue;
      cursor += boneIds.length * 2;
      const notifyPointer = v.getUint32(h + 100), notifies = [];
      if (header.notifyCount && notifyPointer !== 0xffffffff) continue;
      if (cursor + header.notifyCount * 8 > bytes.length) continue;
      for (let i = 0; i < header.notifyCount; i++) {
        const id = v.getUint16(cursor + i * 8), time = v.getFloat32(cursor + i * 8 + 4);
        if (typeof scriptStrings[id] !== 'string' || !Number.isFinite(time) || time < 0 || time > 1) throw new Error('Invalid animation notify.');
        notifies.push({ id, name: scriptStrings[id], time });
      }
      output.push({ name, ...header, boneIds, boneNames, notifies, notifyOffset: cursor, streamHash: wiiPakNameHash(name + '.ahi') });
      h = cursor + header.notifyCount * 8 - 1;
    } catch { /* Not a validated inline record; no partial animation is returned. */ }
  }
  return output;
}

// Root motion (XAnimDeltaPart, header flag 4): { trans*, quat2* } followed by
// the present parts. XAnimPartTrans: u16 size (keys - 1), u8 smallTrans,
// pad; size 0 -> vec3 frame0; else vec3 mins, vec3 scale, frames*, inline key
// frame indices (u8 when numFrames < 256, else u16), align 4, then keys as
// u8/u16 x3 (value = mins + key * scale). XAnimDeltaPartQuat2: u16 size, pad;
// size 0 -> s16 frame0[2]; else frames*, inline indices, align 4, s16 x2 keys
// (the yaw quaternion's z and w over 32767). Verified against the retail
// binder 0x80AB45E8, which reports the exact consumed length.
export function readWiiDeltaPart(bytes, offset, numFrames) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), align = n => Math.ceil(n / 4) * 4;
  const need = n => { if (n > bytes.length) throw new Error('Truncated Wii animation delta part.'); };
  need(offset + 8);
  const hasTrans = v.getUint32(offset) !== 0, hasQuat = v.getUint32(offset + 4) !== 0, indexBytes = numFrames < 256 ? 1 : 2;
  if (!hasTrans && !hasQuat) throw new Error('Wii animation delta part is empty.');
  let cursor = offset + 8, trans = null, quat2 = null;
  const indices = (at, count) => Array.from({ length: count }, (_, i) => indexBytes === 1 ? bytes[at + i] : v.getUint16(at + i * 2));
  if (hasTrans) {
    need(cursor + 4); const size = v.getUint16(cursor), small = bytes[cursor + 2] !== 0;
    if (size === 0) { need(cursor + 16); trans = { keys: [{ frame: 0, value: [0, 1, 2].map(k => v.getFloat32(cursor + 4 + k * 4)) }] }; cursor += 16; }
    else {
      need(cursor + 32); const mins = [0, 1, 2].map(k => v.getFloat32(cursor + 4 + k * 4)), scale = [0, 1, 2].map(k => v.getFloat32(cursor + 16 + k * 4));
      const count = size + 1, at = cursor + 32; need(at + count * indexBytes); const frames = indices(at, count);
      let keys = align(at + count * indexBytes); const width = small ? 1 : 2; need(keys + count * 3 * width);
      trans = { keys: frames.map((frame, i) => ({ frame, value: [0, 1, 2].map(k => mins[k] + (width === 1 ? bytes[keys + i * 3 + k] : v.getUint16(keys + (i * 3 + k) * 2)) * scale[k]) })) };
      cursor = align(keys + count * 3 * width);
    }
    if (trans.keys.some((k, i) => k.frame > numFrames || (i && k.frame <= trans.keys[i - 1].frame) || k.value.some(n => !Number.isFinite(n)))) throw new Error('Invalid Wii animation delta translation.');
  }
  if (hasQuat) {
    need(cursor + 4); const size = v.getUint16(cursor);
    if (size === 0) { need(cursor + 8); quat2 = { keys: [{ frame: 0, value: [v.getInt16(cursor + 4) / 32767, v.getInt16(cursor + 6) / 32767] }] }; cursor += 8; }
    else {
      const count = size + 1, at = cursor + 8; need(at + count * indexBytes); const frames = indices(at, count);
      const keys = align(at + count * indexBytes); need(keys + count * 4);
      quat2 = { keys: frames.map((frame, i) => ({ frame, value: [v.getInt16(keys + i * 4) / 32767, v.getInt16(keys + i * 4 + 2) / 32767] })) };
      cursor = align(keys + count * 4);
    }
  }
  return { offset, bytes: cursor - offset, trans, quat2 };
}

// Validate lengths before giving an untrusted stream to the translated binder.
export function readWiiAnimationStreamLayout(bytes) {
  const header = readWiiAnimationHeader(bytes);
  let cursor = 0;
  const reserve = length => {
    const offset = cursor;
    cursor = Math.ceil((cursor + length) / 4) * 4;
    if (!Number.isSafeInteger(cursor) || cursor > bytes.length) throw new Error('Truncated Wii animation stream array.');
    return { offset, bytes: length };
  };
  reserve(WII_XANIM_BYTES);
  const arrays = {
    bones: reserve(header.numBones * 2), dataByte: reserve(header.counts.dataByte),
    dataShort: reserve(header.counts.dataShort * 2), dataInt: reserve(header.counts.dataInt * 4),
    randomByte: reserve(header.counts.randomByte), randomShort: reserve(header.counts.randomShort * 2),
    randomInt: reserve(header.counts.randomInt * 4), indices: reserve(header.counts.indices * (header.numFrames < 256 ? 1 : 2)),
  };
  let delta = null;
  if (header.flagsWord & 4) { delta = readWiiDeltaPart(bytes, cursor, header.numFrames); cursor += delta.bytes; arrays.delta = { offset: delta.offset, bytes: delta.bytes }; }
  // PAK entries are 32-byte padded; unexplained tail data isn't accepted.
  // The writer also appends a full pad block when the data ends on a boundary.
  if (bytes.length % 32 || bytes.length - cursor > 32 || bytes.subarray(cursor).some(n => n !== 0)) throw new Error('Wii animation stream length does not match its header.');
  return { header, arrays, delta, consumedBytes: cursor };
}

export function resolveWiiAnimationStream(pakBytes, entries, animation) {
  const entry = entries.find(e => e.key === animation.streamHash);
  if (!entry || entry.size !== animation.streamBytes) throw new Error(`No exact PAK binding for ${animation.name}.`);
  const payload = pakBytes.subarray(entry.offset, entry.offset + entry.size);
  const layout = readWiiAnimationStreamLayout(payload);
  if (layout.header.numFrames !== animation.numFrames || layout.header.numBones !== animation.boneIds.length || layout.header.notifyCount !== animation.notifyCount || Math.abs(layout.header.framerate - animation.framerate) > .001) throw new Error('Animation stream does not match its zone header.');
  const v = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const boneOrder = Array.from({ length: animation.boneIds.length }, (_, i) => v.getUint16(layout.arrays.bones.offset + i * 2));
  if (boneOrder.some(i => i >= animation.boneIds.length) || new Set(boneOrder).size !== boneOrder.length) throw new Error('Invalid animation bone-order mapping.');
  return { entry, payload, layout, boneOrder, boneIds: boneOrder.map(i => animation.boneIds[i]), boneNames: boneOrder.map(i => animation.boneNames[i]) };
}
