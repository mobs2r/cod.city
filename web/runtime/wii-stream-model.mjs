// PAK0 sector archive + relocatable GX stream blobs. Reconstructed from Wii
// REL 0x80BC5C64 (relocations) and 0x80C1DBB0 (XSurface stream binding).
// Rigid M1911 stream import and broad PAK diagnostics. For a resolved world
// use native-world.mjs: only registered .sgm chunks belong to GfxWorld.
// This broad scan also includes model blobs; unsupported commands fail closed.
import { wiiPakNameHash } from './wii-animation.mjs';
export function readWiiPak(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || new TextDecoder().decode(bytes.subarray(0, 4)) !== 'PAK0') throw new Error('Not a Wii PAK0 archive.');
  const count = v.getUint32(8, true), alignment = v.getUint32(12, true), start = v.getUint32(16, true);
  if (alignment !== 2048 || 20 + count * 12 > start || start > bytes.length) throw new Error('Invalid PAK0 directory.');
  return Array.from({ length: count }, (_, i) => {
    const h = 20 + i * 12, offset = start + v.getUint32(h + 4, true) * alignment, size = v.getUint32(h + 8, true);
    if (offset + size > bytes.length) throw new Error(`PAK0 entry ${i} is truncated.`);
    return { index: i, key: v.getUint32(h, true), offset, size };
  });
}

function decodeBlob(bytes, model = null) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const requireRange = (offset, length) => { if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > bytes.length) throw new Error('GX stream range is outside its PAK entry.'); };
  requireRange(0, 8);
  if (v.getUint32(0) !== 0x43210002) throw new Error('Unsupported Wii stream blob.');
  const count = v.getUint32(4), fixups = new Map(); requireRange(8, count * 8);
  for (let i = 0; i < count; i++) {
    const field = v.getUint32(8 + i * 8), target = v.getUint32(12 + i * 8);
    requireRange(field, 4); requireRange(target, 1);
    if (fixups.has(field) || v.getUint32(field) !== 0xffbaabff) throw new Error('Invalid Wii stream pointer fixup.');
    fixups.set(field, target);
  }
  const pointer = field => { if (!fixups.has(field)) throw new Error(`Missing GX stream fixup at ${field}.`); return fixups.get(field); };
  const root = Math.ceil((8 + count * 8) / 32) * 32; requireRange(root, 4);
  const numSurfs = v.getUint32(root);
  if (!numSurfs || numSurfs > 30000) throw new Error('Invalid stream surface count.');
  requireRange(root, 4 + numSurfs * 12);
  if (model && numSurfs !== model.numSurfs) throw new Error('Stream surface count does not match the retail model.');
  const string = offset => { let end = offset; while (end < bytes.length && bytes[end]) end++; requireRange(offset, end - offset + 1); return new TextDecoder().decode(bytes.subarray(offset, end)); };
  const surfaces = [];
  for (let i = 0; i < numSurfs; i++) {
    const record = root + 4 + i * 12;
    const surfaceId = v.getUint32(record);
    if (model && surfaceId !== i) throw new Error('GX surface order mismatch.');
    const array = pointer(record + 4), display = pointer(record + 8); requireRange(display, 32);
    const attributeCount = v.getUint16(display);
    if (attributeCount < 2 || attributeCount > 8) throw new Error(`Unsupported GX attribute count ${attributeCount}.`);
    const bindings = pointer(display + 4); requireRange(bindings, attributeCount * 8);
    // GX Color0/Color1 may share one serialized array.
    const storedCount = new Set(Array.from({ length: attributeCount }, (_, j) => pointer(bindings + j * 8 + 4))).size;
    requireRange(array, storedCount * 32);
    const storedAttributes = Array.from({ length: storedCount }, (_, j) => {
      const a = array + j * 32, name = string(pointer(a + 24)), n = v.getUint16(a + 2), stride = bytes[a + 6], data = pointer(a + 28);
      requireRange(data, n * stride);
      if (!/^(Position|Normal|TexCoord|Texcoord(?:_[2-8])?|Lightmap|Color)$/.test(name) || ![3, 4, 6, 8, 12].includes(stride) || stride === 8 && !/^(TexCoord|Texcoord(?:_[2-8])?|Lightmap)$/.test(name) || !n) throw new Error(`Unsupported GX attribute ${name}/${stride}.`);
      // FAMAS/Galil retail descriptors use float32×2 texture coordinates;
      // unlike 4-byte quantized UVs these must not be divided by a fraction.
      return { name, count: n, data, stride, fraction: bytes[a + 8] & 31, float: stride === 8 || stride === 12, indexBytes: n >= 255 ? 2 : 1 };
    });
    // GX index order follows attribute IDs, not serialized descriptor order.
    const attributes = Array.from({ length: attributeCount }, (_, j) => {
      const b = bindings + j * 8, attr = storedAttributes.find(a => a.data === pointer(b + 4));
      if (!attr) throw new Error('GX binding has no matching attribute array.');
      if (attr.stride === 8 && (bytes[b] < 13 || bytes[b] > 20)) throw Error('Float32 UV array bound to a non-texture GX attribute.');
      return { ...attr, gxId: bytes[b] };
    }).sort((a, b) => a.gxId - b.gxId);
    const positionIndex = attributes.findIndex(a => a.name === 'Position');
    if (positionIndex < 0 || (!model && !attributes[positionIndex].float)) throw new Error('Not a world GX stream.');
    const cmd = pointer(display + 20), length = v.getUint32(display + 24); requireRange(cmd, length);
    const vertices = [], normals = [], uvs = [], lightmapUvs = [];
    let cursor = cmd, triangleCount = 0;
    const readVertex = () => attributes.map(a => { const index = a.indexBytes === 2 ? v.getUint16(cursor) : bytes[cursor]; cursor += a.indexBytes; if (index >= a.count) throw new Error(`GX surface ${surfaceId} ${a.name} index ${index} exceeds ${a.count} at ${cursor}.`); return index; });
    const emit = (a, b, c) => {
      if (a[positionIndex] === b[positionIndex] || b[positionIndex] === c[positionIndex] || a[positionIndex] === c[positionIndex]) return;
      triangleCount++;
      for (const indices of [a, b, c]) for (let j = 0; j < attributes.length; j++) {
        const attr = attributes[j], output = attr.gxId === 9 ? vertices : attr.gxId === 10 ? normals : attr.gxId === 13 ? uvs : attr.gxId === 14 ? lightmapUvs : null;
        if (!output) continue; // Keep Color indices in the command stream; color decoding is separate.
        for (let k = 0; k < (attr.gxId === 9 || attr.gxId === 10 ? 3 : 2); k++) {
          const offset = attr.data + indices[j] * attr.stride + k * (attr.float ? 4 : attr.stride === 3 ? 1 : 2);
          const value = attr.float ? v.getFloat32(offset) : (attr.stride === 3 ? v.getInt8(offset) : v.getInt16(offset)) / 2 ** attr.fraction;
          if (!Number.isFinite(value)) throw new Error('Non-finite GX attribute.');
          output.push(value);
        }
      }
    };
    while (cursor < cmd + length) {
      const op = bytes[cursor++]; if (op === 0) continue;
      if (op !== 0x90 && op !== 0x98) throw new Error(`Unsupported GX primitive 0x${op.toString(16)}.`);
      requireRange(cursor, 2); const n = v.getUint16(cursor); cursor += 2;
      const stride = attributes.reduce((sum, a) => sum + a.indexBytes, 0);
      if (cursor + n * stride > cmd + length || (op === 0x90 && n % 3)) throw new Error('Truncated GX primitive.');
      const list = Array.from({ length: n }, readVertex);
      if (op === 0x90) for (let j = 0; j < n; j += 3) emit(list[j], list[j + 1], list[j + 2]);
      else for (let j = 2; j < n; j++) emit(list[j & 1 ? j - 1 : j - 2], list[j & 1 ? j - 2 : j - 1], list[j]);
    }
    const expected = model ? model.surfaces[i].retailTriangleCount : v.getUint32(display + 28);
    if (triangleCount !== expected) throw new Error(`GX surface ${surfaceId} triangle count ${triangleCount} differs from retail ${expected}.`);
    surfaces.push({ surfaceId, ...(model ? { boneIndex: model.surfaces[i].boneIndex } : {}), triangleCount, positions: new Float32Array(vertices), normals: new Float32Array(normals), uvs: new Float32Array(uvs), lightmapUvs: new Float32Array(lightmapUvs), attributes: attributes.map(({ name, count, fraction }) => ({ name, count, fraction })) });
  }
  return { surfaces, relocations: count };
}

export function decodeWiiStreamWorld(pak, surfaceCount) {
  const surfaces = [], rejected = [], entries = [], streamIds = new Set();
  for (const entry of readWiiPak(pak)) {
    const bytes = pak.subarray(entry.offset, entry.offset + entry.size);
    if (bytes.length < 8 || new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) !== 0x43210002) continue;
    try {
      const decoded = decodeBlob(bytes);
      for (const surface of decoded.surfaces) {
        // This is a stream-local ID, NOT yet a resolved GfxWorld surface ID.
        // Kino reuses these across cells with different geometry. Do not drop
        // those records or bind materials by this number without the remap.
        const { surfaceId, ...geometry } = surface;
        streamIds.add(surfaceId);
        surfaces.push({ ...geometry, streamSurfaceId: surfaceId, pakEntry: entry.index });
      }
      entries.push(entry.index);
    } catch (error) { rejected.push({ entry: entry.index, reason: error.message }); }
  }
  return { surfaces, entries, rejected, distinctStreamIds: streamIds.size, expectedWorldSurfaces: surfaceCount, complete: false, worldSurfaceBindingReady: false, materialBindingReady: false };
}

export function decodeWiiStreamModel(pak, model) {
  // Verified against the original 0x808DDB58 hash and 0x808D6E58 packed-file
  // lookup in a fully loaded Kino database; model streams use the .xgm suffix.
  const key = wiiPakNameHash(model.name + '.xgm');
  const candidates = readWiiPak(pak).filter(entry => entry.key === key && entry.size === model.streamBytes), matches = [], rejected = [];
  for (const entry of candidates) {
    try { matches.push({ entry, ...decodeBlob(pak.subarray(entry.offset, entry.offset + entry.size), model) }); } catch (error) { rejected.push(`entry ${entry.index}: ${error.message}`); }
  }
  if (matches.length !== 1) throw new Error(`Expected one structurally matching ${model.name} stream; found ${matches.length}. ${rejected.join('; ')}`);
  return { ...matches[0], binding: 'native-name-hash-size-surface-order-and-all-triangle-counts', nameHashResolved: true };
}
