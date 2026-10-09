import { GX_FORMATS, gxLevelBytes } from './gx-texture.mjs';

// Wii-specific records reconstructed from the retail Zombies REL loaders:
// GfxImage 0x808C8614 (84 bytes), XModel 0x808CA334 (252),
// XSurface 0x808C8358 (84), GfxWorld 0x808D40A0 (1064).
// This validates candidate records, not a complete pointer-resolving DB loader.
export function findInlineWiiImages(bytes, { includeCubemaps = false, includeBuiltins = false } = {}) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const images = [];
  for (let h = 0; h + 85 <= bytes.length; h++) {
    if (bytes[h + 80] !== 255 || view.getUint32(h + 80) !== 0xffffffff || view.getUint32(h + 68) !== 0xffffffff) continue;
    const textureType = view.getUint32(h), faceCount = textureType === 5 ? 6 : 1;
    if (textureType !== 3 && !(includeCubemaps && textureType === 5)) continue;
    const width = view.getUint16(h + 60), height = view.getUint16(h + 62), format = bytes[h + 8];
    // CI8 requires a resolved TLUT pointer. This raw inline scanner cannot
    // locate that palette; only the native database material reader can.
    if (format === 9) continue;
    // Retail loading screens are 640x480: GX tiling does not require powers of two.
    if (!GX_FORMATS[format] || width < 1 || height < 1 || width > 2048 || height > 2048) continue;
    if (width !== view.getUint16(h + 4) || height !== view.getUint16(h + 6)) continue;
    const dataBytes = view.getUint32(h + 56);
    if (dataBytes % faceCount || dataBytes / faceCount < gxLevelBytes(width, height, format) || dataBytes > 16 * 1024 * 1024) continue;
    let end = h + 84;
    while (end < Math.min(bytes.length, h + 340) && bytes[end] >= 32 && bytes[end] <= 126) end++;
    if (end === h + 84 || bytes[end] !== 0 || end + 1 + dataBytes > bytes.length) continue;
    const name = new TextDecoder().decode(bytes.subarray(h + 84, end));
    if (!(includeBuiltins ? /^[~$a-zA-Z0-9_./+-]+$/ : /^[~a-zA-Z0-9_./+-]+$/).test(name)) continue;
    images.push({ name, headerOffset: h, dataOffset: end + 1, dataBytes, width, height, format, formatName: GX_FORMATS[format], textureType, faceCount });
    h = end + dataBytes;
  }
  return images;
}

// Skeleton-only inventory also supports skinned models. It deliberately does
// not claim that their multi-weight GX geometry is decoded/renderable yet.
export function findInlineWiiSkeletons(bytes, scriptStrings) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), output = [];
  for (let h = 0; h + 253 < bytes.length; h++) {
    if (bytes[h] !== 255 || v.getUint32(h) !== 0xffffffff || v.getUint32(h + 8) !== 0xffffffff) continue;
    const bones = bytes[h + 4], roots = bytes[h + 5], surfaces = bytes[h + 6];
    if (!bones || !roots || roots > bones || !surfaces || surfaces > 128) continue;
    let end = h + 252;
    while (end < Math.min(bytes.length, h + 508) && bytes[end] >= 32 && bytes[end] <= 126) end++;
    if (end === h + 252 || bytes[end] !== 0) continue;
    const name = new TextDecoder().decode(bytes.subarray(h + 252, end));
    if (!/^[a-zA-Z0-9_./-]+$/.test(name)) continue;
    let cursor = end + 1;
    const consume = (field, count) => {
      const p = v.getUint32(h + field); if (!p) return null;
      if (p !== 0xffffffff || cursor + count > bytes.length) throw new Error('Skeleton needs pointer resolution.');
      const offset = cursor; cursor += count; return offset;
    };
    try {
      const names = consume(8, bones * 2), parents = consume(12, bones - roots);
      const quats = consume(16, (bones - roots) * 8), translations = consume(20, (bones - roots) * 16);
      consume(24, bones); const baseMat = consume(28, bones * 32);
      if (names == null || baseMat == null || (bones !== roots && (parents == null || quats == null || translations == null))) continue;
      const boneIds = Array.from({ length: bones }, (_, i) => v.getUint16(names + i * 2)), boneNames = boneIds.map(id => scriptStrings[id]);
      if (boneNames.some(n => typeof n !== 'string')) continue;
      const parentDistances = parents == null ? [] : [...bytes.subarray(parents, parents + bones - roots)];
      if (parentDistances.some((distance, i) => !distance || distance > i + roots)) continue;
      const bindPose = Array.from({ length: bones }, (_, i) => Array.from({ length: 8 }, (_, j) => v.getFloat32(baseMat + i * 32 + j * 4)));
      if (bindPose.some(p => p.some(n => !Number.isFinite(n) || Math.abs(n) > 1e8))) continue;
      output.push({ name, headerOffset: h, numBones: bones, numRootBones: roots, numSurfs: surfaces, boneIds, boneNames, parentDistances, bindPose, streamBytes: v.getUint32(h + 212), streamLocator: v.getUint32(h + 224), geometryReady: false });
      h = cursor - 1;
    } catch { /* Skeleton aliases remain unresolved, never guessed. */ }
  }
  return output;
}

// Skeleton-only reader for inline XModels whose surfaces use the CPU skinning
// layout (readInlineWiiModel accepts only single-rigid weapon surfaces).
// Returns the fields createNativeAnimationBinder().sampleModel() consumes.
export function readInlineWiiSkeleton(bytes, name) {
  const encoded = new TextEncoder().encode(name + '\0'), v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let n = bytes.indexOf(encoded[0], 252); n >= 0; n = bytes.indexOf(encoded[0], n + 1)) {
    let match = true; for (let j = 1; j < encoded.length; j++) if (bytes[n + j] !== encoded[j]) { match = false; break; }
    if (!match) continue;
    const h = n - 252, numBones = bytes[h + 4], numRootBones = bytes[h + 5], numSurfs = bytes[h + 6];
    if (v.getUint32(h) !== 0xffffffff || !numBones || !numRootBones || numBones < numRootBones || !numSurfs || numSurfs > 128) continue;
    let cursor = n + encoded.length;
    const consume = (field, count) => { const p = v.getUint32(h + field); if (!p) return null; if (p !== 0xffffffff) throw new Error(`${name} field ${field} needs serialized pointer resolution.`); const o = cursor; cursor += count; if (cursor > bytes.length) throw new Error(`Truncated skeleton ${name}.`); return o; };
    const boneNames = consume(8, numBones * 2), parents = consume(12, numBones - numRootBones), quats = consume(16, (numBones - numRootBones) * 8), translations = consume(20, (numBones - numRootBones) * 16);
    consume(24, numBones); const baseMat = consume(28, numBones * 32);
    if (boneNames == null || baseMat == null) throw new Error(`${name} has no inline skeleton.`);
    return { name, headerOffset: h, numBones, numRootBones, numSurfs,
      boneNames: Array.from({ length: numBones }, (_, i) => v.getUint16(boneNames + i * 2)),
      parents: parents == null ? [] : [...bytes.subarray(parents, parents + numBones - numRootBones)],
      boneOffsets: { parents, quats, translations, baseMat },
      bindPose: Array.from({ length: numBones }, (_, i) => Array.from({ length: 8 }, (_, j) => v.getFloat32(baseMat + i * 32 + j * 4))) };
  }
  throw new Error(`Model ${name} is absent.`);
}

export function readInlineWiiModel(bytes, name) {
  const encoded = new TextEncoder().encode(name + '\0');
  let n = -1;
  outer: for (let i = 252; i + encoded.length <= bytes.length; i++) {
    if (bytes[i] !== encoded[0]) continue;
    for (let j = 1; j < encoded.length; j++) if (bytes[i + j] !== encoded[j]) continue outer;
    n = i; break;
  }
  if (n < 0) throw new Error(`Model ${name} is absent.`);
  const h = n - 252, v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numBones = bytes[h + 4], numRootBones = bytes[h + 5], numSurfs = bytes[h + 6];
  if (v.getUint32(h) !== 0xffffffff || numBones < numRootBones || !numSurfs || numSurfs > 128) throw new Error(`Invalid Wii XModel ${name}.`);
  let cursor = n + encoded.length;
  const consume = (field, count) => {
    const pointer = v.getUint32(h + field);
    if (!pointer) return null;
    if (pointer !== 0xffffffff) throw new Error(`${name} field ${field} needs serialized pointer resolution.`);
    const offset = cursor; cursor += count;
    if (cursor > bytes.length) throw new Error(`Truncated model ${name}.`);
    return offset;
  };
  const boneNames = consume(8, numBones * 2);
  const parents = consume(12, numBones - numRootBones);
  const quats = consume(16, (numBones - numRootBones) * 8);
  const translations = consume(20, (numBones - numRootBones) * 16);
  consume(24, numBones);
  const baseMat = consume(28, numBones * 32);
  const surfaceOffset = consume(32, numSurfs * 84);
  const surfaces = Array.from({ length: numSurfs }, (_, i) => {
    const s = surfaceOffset + i * 84;
    return { offset: s, vertexCount: v.getUint16(s + 4), triangleCount: v.getUint16(s + 6), rigidListCount: bytes[s + 1], indexPointer: v.getUint32(s + 8), vertexPointer: v.getUint32(s + 72), displayListPointer: v.getUint32(s + 64) };
  });
  for (const surface of surfaces) {
    const pointer = v.getUint32(surface.offset + 32);
    if (pointer !== 0xffffffff || surface.rigidListCount !== 1 || surface.indexPointer || surface.vertexPointer) throw new Error(`${name} has an unsupported inline or multi-rigid surface layout.`);
    if (cursor + 12 > bytes.length || v.getUint32(cursor + 8)) throw new Error(`${name} needs collision-tree pointer resolution.`);
    surface.boneIndex = v.getUint16(cursor) / 64;
    surface.retailTriangleCount = v.getUint16(cursor + 6);
    cursor += 12;
  }
  return {
    name, headerOffset: h, numBones, numRootBones, numSurfs,
    boneNames: boneNames == null ? [] : Array.from({ length: numBones }, (_, i) => v.getUint16(boneNames + i * 2)),
    parents: parents == null ? [] : [...bytes.subarray(parents, parents + numBones - numRootBones)],
    boneOffsets: { parents, quats, translations, baseMat }, surfaces,
    bindPose: baseMat == null ? [] : Array.from({ length: numBones }, (_, i) => Array.from({ length: 8 }, (_, j) => v.getFloat32(baseMat + i * 32 + j * 4))),
    streamBytes: v.getUint32(h + 212), streamLocator: v.getUint32(h + 224),
    geometryStatus: surfaces.some(s => s.displayListPointer || s.vertexPointer) ? 'inline-or-aliased' : 'streamed-payload-unresolved',
  };
}

export function findWiiWorldHeaders(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), records = [];
  for (let h = 0; h + 1064 < bytes.length; h++) {
    if (v.getUint32(h + 32) !== 0xffffffff || v.getUint32(h + 40) !== 0xffffffff || v.getUint32(h + 772) !== 0xffffffff || v.getUint32(h + 776) !== 0xffffffff) continue;
    const planes = v.getUint32(h + 8), nodes = v.getUint32(h + 12), surfaces = v.getUint32(h + 24), streamCells = v.getUint32(h + 28), streamIndices = v.getUint32(h + 36);
    if (planes < 1 || planes > 100000 || nodes < 1 || nodes > 100000 || surfaces < 100 || surfaces > 30000 || streamCells < 1 || streamCells > 10000 || streamIndices < 1 || streamIndices > 50000) continue;
    records.push({ headerOffset: h, headerBytes: 1064, planes, nodes, surfaces, streamCells, streamIndices, staticModels: v.getUint32(h + 688), status: 'header-candidate-not-rendered' });
  }
  return records;
}

// GfxSurface loader 0x808C96A4 / array loader 0x808C970C: 64 bytes,
// material handle at +20, bounds +28/+40, inline GX arrays at +52.
// This locates and validates the complete table but deliberately does not
// guess DB-block aliases into materials or inline vertex arrays.
export function findWiiSurfaceTable(bytes, world) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), matches = [];
  const isMaterial = p => p === 0xffffffff || p === 0xfffffffe || (p >>> 24) === 0x80;
  for (let remainder = 0; remainder < 64; remainder++) {
    let run = 0;
    for (let offset = remainder; offset + 4 <= bytes.length; offset += 64) {
      if (isMaterial(v.getUint32(offset))) { run++; continue; }
      if (run === world.surfaces) {
        const start = offset - run * 64 - 20;
        if (start < world.headerOffset || start + run * 64 > bytes.length) { run = 0; continue; }
        const records = [];
        for (let id = 0; id < run; id++) {
          const h = start + id * 64, bounds = Array.from({ length: 6 }, (_, k) => v.getFloat32(h + 28 + k * 4));
          const attributeCount = v.getUint32(h + 52);
          if (bounds.some(n => !Number.isFinite(n) || Math.abs(n) > 1e7) || bounds.slice(0, 3).some((n, k) => n > bounds[k + 3]) || attributeCount > 8) break;
          records.push({ surfaceId: id, materialHandle: v.getUint32(h + 20), bounds, attributeCount, arraysPointer: v.getUint32(h + 56), displayPointer: v.getUint32(h + 60) });
        }
        if (records.length === run) matches.push({ headerOffset: start, recordBytes: 64, surfaces: records, materialBindingReady: false });
      }
      run = 0;
    }
  }
  if (matches.length !== 1) throw new Error(`Expected one complete Wii surface table, found ${matches.length}.`);
  return matches[0];
}
