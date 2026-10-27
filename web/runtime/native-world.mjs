// Read the resolved retail Wii DB, not guessed serialized fastfile offsets.
// Layout corroborated by zombie REL loaders 808D48BC (DPVS + 76),
// 808C979C (64-byte surface), 808C8FCC (material), 808C8CB0 (texture).
import { decodeGXTexture, gxLevelBytes } from './gx-texture.mjs';

function reader(memory) {
  const bytes = (address, length) => {
    if (!address || !Number.isSafeInteger(length) || length < 0) throw new Error('Invalid native asset range.');
    return memory.view(address, length);
  };
  const view = (address, length) => { const b = bytes(address, length); return new DataView(b.buffer, b.byteOffset, b.length); };
  const string = address => {
    const result = [];
    for (let i = 0; i < 256; i++) {
      const value = bytes(address + i, 1)[0];
      if (!value) return new TextDecoder().decode(Uint8Array.from(result));
      result.push(value);
    }
    throw new Error('Unterminated native asset name.');
  };
  return { bytes, view, string };
}

// The display's CP register list (display+12, (0x08xx register, value) pairs)
// holds the authoritative VAT for vertex attribute group 0. Texcoord shifts
// come from TEXnSHFT (VAT_A TEX0, VAT_B TEX1-3 + TEX4 fmt, VAT_C TEX4-7);
// the array descriptor byte at +8 is 7 for every Kino world array and is NOT
// the fraction (measured shifts range 5..18 across Kino surfaces).
export function readDisplayVATTexShifts(memory, displayAddress) {
  const b = memory.view(displayAddress, 32), v = new DataView(b.buffer, b.byteOffset, 32), list = v.getUint32(12), bytes = v.getUint32(16);
  if (!list || bytes < 8 || bytes > 0x400) return null;
  const rb = memory.view(list, bytes), rv = new DataView(rb.buffer, rb.byteOffset, bytes), regs = new Map();
  for (let o = 0; o + 8 <= bytes; o += 4) { const r = rv.getUint32(o); if (r >= 0x0800 && r <= 0x08ff) { regs.set(r & 0xff, rv.getUint32(o + 4)); o += 4; } }
  const a = regs.get(0x70), vb = regs.get(0x80) ?? 0, vc = regs.get(0x90) ?? 0;
  if (a === undefined) return null;
  return [(a >>> 25) & 31, (vb >>> 4) & 31, (vb >>> 13) & 31, (vb >>> 22) & 31, vc & 31, (vc >>> 9) & 31, (vc >>> 18) & 31, (vc >>> 27) & 31];
}

// Preserve every texture-coordinate set and both color channels. Multi-layer
// Wii world shaders must not silently receive a guessed diffuse/UV binding.
// GX display block layouts: Black Ops world/model displays (default) and World
// at War's (attribute count +30, bindings +36, command +44/+48, triangles +60,
// no CP register list: texcoord/position shifts are the descriptor byte +9).
export const T5_GX_DISPLAY = Object.freeze({ bytes: 32, count: 0, bindings: 4, command: 20, length: 24, triangles: 28, regs: true, fraction: 8 });
export const T4_GX_DISPLAY = Object.freeze({ bytes: 64, count: 30, bindings: 36, command: 44, length: 48, triangles: 60, regs: false, fraction: 9 });
// Loose WaW .sgm descriptors retain the serialized packed format word.
// DB-loaded descriptors have its two bytes swapped: shift +9 resident,
// +8 streamed. Reading +9 in a stream uses the type (7), magnifying UVs
// by 128-256x instead of the authored TEX shifts (14/15).
export const T4_STREAM_GX_DISPLAY = Object.freeze({ ...T4_GX_DISPLAY, fraction: 8 });
export function readNativeGXGeometry(memory, arraysAddress, arrayCount, displayAddress, G = T5_GX_DISPLAY) {
  const { bytes, view, string } = reader(memory);
  if (!Number.isInteger(arrayCount) || arrayCount < 1 || arrayCount > 8) throw new Error('Unsupported native GX array count.');
  const arrays = view(arraysAddress, arrayCount * 32), display = view(displayAddress, G.bytes);
  const attributes = Array.from({ length: arrayCount }, (_, i) => {
    const offset = i * 32, name = string(arrays.getUint32(offset + 24)), count = arrays.getUint16(offset + 2);
    const stride = arrays.getUint8(offset + 6), data = arrays.getUint32(offset + 28), fraction = arrays.getUint8(offset + G.fraction) & 31;
    if (!/^(Position|Normal|TexCoord|Texcoord(?:_[2-8])?|Lightmap|Color)$/.test(name) || !count || ![3, 4, 6, 12].includes(stride)) throw new Error(`Unsupported native GX array ${name}/${stride}.`);
    return { name, count, stride, fraction, data, values: view(data, count * stride), indexBytes: count >= 255 ? 2 : 1 };
  });
  const count = display.getUint16(G.count);
  if (count < 2 || count > 8) throw new Error('Unsupported native GX binding count.');
  const bindings = view(display.getUint32(G.bindings), count * 8), ids = new Set();
  const ordered = Array.from({ length: count }, (_, i) => {
    const gxId = bindings.getUint8(i * 8), data = bindings.getUint32(i * 8 + 4);
    const attribute = attributes.find(a => a.data === data);
    if (!attribute || gxId < 9 || gxId > 20 || ids.has(gxId)) throw new Error('Invalid native GX attribute binding.');
    ids.add(gxId); return { ...attribute, gxId };
  }).sort((a, b) => a.gxId - b.gxId);
  const texShifts = G.regs ? readDisplayVATTexShifts(memory, displayAddress) : null;
  for (const a of ordered) if (a.gxId >= 13 && texShifts) a.fraction = texShifts[a.gxId - 13];
  const positionIndex = ordered.findIndex(a => a.gxId === 9 && a.name === 'Position');
  if (positionIndex < 0) throw new Error('Native GX surface has no position binding.');
  const commandLength = display.getUint32(G.length), expected = display.getUint32(G.triangles);
  if (!commandLength || commandLength > 16 * 1024 * 1024 || expected > 1000000) throw new Error('Invalid native GX primitive descriptor.');
  const command = bytes(display.getUint32(G.command), commandLength), cv = new DataView(command.buffer, command.byteOffset, command.length);
  const outputs = ordered.map(() => []), vertexBytes = ordered.reduce((n, a) => n + a.indexBytes, 0);
  let cursor = 0, triangleCount = 0;
  const readVertex = () => ordered.map(a => {
    const index = a.indexBytes === 2 ? cv.getUint16(cursor) : cv.getUint8(cursor); cursor += a.indexBytes;
    if (index >= a.count) throw new Error(`Native GX ${a.name} index is out of range.`);
    return index;
  });
  const emit = (a, b, c) => {
    if (a[positionIndex] === b[positionIndex] || b[positionIndex] === c[positionIndex] || a[positionIndex] === c[positionIndex]) return;
    triangleCount++;
    for (const indices of [a, b, c]) ordered.forEach((attribute, j) => {
      const color = attribute.gxId === 11 || attribute.gxId === 12;
      const components = color ? 4 : attribute.gxId <= 10 ? 3 : 2;
      if (color && attribute.stride !== 4) throw new Error('Unsupported native GX color packing.');
      const float = attribute.stride === 12, componentBytes = color || attribute.stride === 3 ? 1 : float ? 4 : 2;
      for (let k = 0; k < components; k++) {
        const offset = indices[j] * attribute.stride + k * componentBytes, v = attribute.values;
        // GX normals have fixed S8/6 or S16/14 scaling, independent of
        // position/TEX quantization (GX does not apply a normal shift).
        const fraction = attribute.gxId === 10 ? componentBytes === 1 ? 6 : 14 : attribute.fraction;
        const value = color ? v.getUint8(offset) / 255 : float ? v.getFloat32(offset) : (componentBytes === 1 ? v.getInt8(offset) : v.getInt16(offset)) / 2 ** fraction;
        if (!Number.isFinite(value)) throw new Error('Non-finite native GX vertex.');
        outputs[j].push(value);
      }
    });
  };
  while (cursor < commandLength) {
    const op = cv.getUint8(cursor++);
    if (!op) continue;
    if (op !== 0x90 && op !== 0x98) throw new Error(`Unsupported native GX primitive 0x${op.toString(16)}.`);
    if (cursor + 2 > commandLength) throw new Error('Truncated native GX primitive header.');
    const vertices = cv.getUint16(cursor); cursor += 2;
    if (cursor + vertices * vertexBytes > commandLength || (op === 0x90 && vertices % 3)) throw new Error('Truncated native GX primitive.');
    const list = Array.from({ length: vertices }, readVertex);
    if (op === 0x90) for (let j = 0; j < vertices; j += 3) emit(list[j], list[j + 1], list[j + 2]);
    else for (let j = 2; j < vertices; j++) emit(list[j & 1 ? j - 1 : j - 2], list[j & 1 ? j - 2 : j - 1], list[j]);
  }
  if (triangleCount !== expected) throw new Error(`Native GX triangle count ${triangleCount} differs from original ${expected}.`);
  const channels = ordered.map(({ gxId, name }) => ({ gxId, name, values: new Float32Array(outputs[ordered.findIndex(a => a.gxId === gxId)]) }));
  const channel = id => channels.find(a => a.gxId === id)?.values ?? new Float32Array();
  return { triangleCount, positions: channel(9), normals: channel(10), uvs: channel(13), channels };
}

// tolerant: unsupported/unresident images become imageId null + imageError
// (used for props; world images stay strict).
// Material field offsets: Black Ops Wii (T5) default; World at War Wii (T4)
// keeps the same 16-byte texture links and 84-byte GX images, with the
// counts and tables 22 bytes earlier (textureCount +76, technique +80,
// textures +84, constants +88, stateBits +92) and the sort key at +5.
export const T5_MATERIAL_LAYOUT = Object.freeze({ id: 't5', bytes: 120, sortKey: 9, textureCount: 98, stateCount: 100, stateFlags: 101, techniqueSet: 104, textureTable: 108, stateBits: 116 });
export const T4_MATERIAL_LAYOUT = Object.freeze({ id: 't4', bytes: 96, sortKey: 5, textureCount: 76, stateCount: 78, stateFlags: 79, techniqueSet: 80, textureTable: 84, stateBits: 92 });
export function createNativeMaterialReader(memory, { tolerant = false, layout: L = T5_MATERIAL_LAYOUT } = {}) {
  const { bytes, view, string } = reader(memory), materials = new Map(), images = new Map();
  function image(address) {
    if (images.has(address)) return images.get(address);
    const v = view(address, 84), format = v.getUint8(8), dataBytes = v.getUint32(56), textureType = v.getUint32(0);
    let width = v.getUint16(60), height = v.getUint16(62);
    // Wii placeholders keep the authored size at +60 but resident GX dims at +4
    // (e.g. 1x1 RGBA8 for unused specular maps on weapon world models).
    if (gxLevelBytes(width, height, format) > dataBytes / (textureType === 5 ? 6 : 1) && v.getUint16(4) && v.getUint16(6)) { width = v.getUint16(4); height = v.getUint16(6); }
    if (textureType !== 3 && textureType !== 5) throw new Error('Unsupported native GX texture type.');
    const faceCount = textureType === 5 ? 6 : 1, faceBytes = dataBytes / faceCount;
    const levelBytes = gxLevelBytes(width, height, format);
    if (!Number.isInteger(faceBytes) || faceBytes < levelBytes || dataBytes > 32 * 1024 * 1024) throw new Error('Invalid native GX image allocation.');
    let paletteOptions;
    if (format === 9) {
      const tlut = view(v.getUint32(16), 28), paletteFormat = tlut.getUint32(12), paletteBytes = tlut.getUint32(16);
      if (paletteBytes < 2 || paletteBytes > 512 || paletteBytes % 2 || ![0, 1, 2].includes(paletteFormat)) throw new Error('Invalid native CI8 palette allocation.');
      paletteOptions = { palette: bytes(tlut.getUint32(20), paletteBytes), paletteFormat };
    }
    const faces = Array.from({ length: faceCount }, (_, i) => decodeGXTexture(bytes(v.getUint32(68) + i * faceBytes, levelBytes), width, height, format, paletteOptions));
    const result = { id: address, name: string(v.getUint32(80)), width, height, format, textureType, faceCount, rgba: faces[0], ...(faceCount > 1 ? { faces } : {}) };
    images.set(address, result); return result;
  }
  function material(address) {
    if (materials.has(address)) return materials.get(address);
    const v = view(address, L.bytes), textureCount = v.getUint8(L.textureCount), textures = [];
    if (textureCount > 16) throw new Error('Unsupported native material texture count.');
    if (textureCount) {
      const t = view(v.getUint32(L.textureTable), textureCount * 16);
      for (let i = 0; i < textureCount; i++) {
        const o = i * 16, link = { nameHash: t.getUint32(o), nameStart: t.getUint8(o + 4), nameEnd: t.getUint8(o + 5), samplerState: t.getUint8(o + 6), semantic: t.getUint8(o + 7) };
        let img;
        try { img = image(t.getUint32(o + 12)); } catch (error) { if (!tolerant) throw error; textures.push({ ...link, imageId: null, imageError: error.message }); continue; }
        textures.push({ ...link, imageId: img.id });
      }
    }
    // Original draw state: sortKey (+9: 4 opaque world, 12 decals, 29/43
    // blends), stateFlags (+101) and the first GfxStateBits pair of the
    // stateBits table (+116, count +100): blend factors/op, alpha test, cull,
    // depth write/test and polygon offset, in the IW loadBits layout.
    const stateCount = v.getUint8(L.stateCount), table = v.getUint32(L.stateBits);
    let stateBits = null;
    if (stateCount && table) { try { const s = view(table, 8); stateBits = [s.getUint32(0), s.getUint32(4)]; } catch { stateBits = null; } }
    const result = { id: address, name: string(v.getUint32(0)), textures, techniqueSet: v.getUint32(L.techniqueSet), sortKey: v.getUint8(L.sortKey), stateFlags: v.getUint8(L.stateFlags), stateBits, shaderTranslated: false };
    materials.set(address, result); return result;
  }
  return { material, image, materials, images };
}

// World streaming uses .sgm, not model .xgm. Callback 80BB0E24 indexes
// GfxWorld surfaces directly by .sgm record ID. Scanning every PAK GX blob
// mixes unrelated XModels into the map and produces false duplicate IDs.
export function readNativeWorldStreamDirectory(memory, worldAddress) {
  const { view, string } = reader(memory), world = view(worldAddress, 1064), count = world.getUint32(72);
  if (count > 512) throw new Error('Invalid native world stream count.');
  if (!count) return [];
  const records = view(world.getUint32(76), count * 36), names = new Set();
  return Array.from({ length: count }, (_, i) => {
    const name = string(records.getUint32(i * 36 + 24)), bytes = records.getUint32(i * 36 + 28);
    if (!/^[a-z0-9_]+$/.test(name) || names.has(name) || bytes < 32 || bytes > 16 * 1024 * 1024) throw new Error('Invalid native world stream descriptor.');
    names.add(name); return { name: name + '.sgm', bytes };
  });
}

// GfxWorld.dpvs static-model instances are separate from both the BSP
// surfaces and MapEnts script_model entities. They carry the authored XModel
// pointer and a packed origin/axis/scale placement. Omitting this table was
// why large pieces of both maps (Nuketown vehicles, Kino furniture/debris and
// other set dressing) never reached the browser renderer even though their
// models were resident in the retail zone.
//
// T5 Wii layout, checked against resolved retail instances: count at +688,
// draw instances at +772. Each 68-byte record stores axis, origin, scale,
// cull distance, XModel pointer, then lighting/flags.
export function readNativeStaticModels(memory, worldAddress) {
  const { view, string } = reader(memory), world = view(worldAddress, 1064);
  const count = world.getUint32(688), table = world.getUint32(772);
  if (count > 20000 || (count && !table)) throw new Error(`Invalid native static-model table (${count} entries at 0x${table.toString(16)}).`);
  if (!count) return [];
  const records = view(table, count * 68), out = [];
  for (let i = 0; i < count; i++) {
    const o = i * 68, modelAddress = records.getUint32(o + 56);
    if (!modelAddress) throw new Error(`Native static model ${i} has no XModel.`);
    const model = view(modelAddress, 4), name = string(model.getUint32(0));
    const origin = [0, 1, 2].map(k => records.getFloat32(o + 36 + k * 4));
    const axis = Array.from({ length: 3 }, (_, row) => [0, 1, 2].map(k => records.getFloat32(o + (row * 3 + k) * 4)));
    const scale = records.getFloat32(o + 48), cullDist = records.getFloat32(o + 52);
    if (!name || !origin.every(Number.isFinite) || !axis.flat().every(Number.isFinite) || !Number.isFinite(scale) || scale <= 0 || !Number.isFinite(cullDist)) throw new Error(`Invalid native static-model placement ${i}.`);
    out.push({ index: i, name, origin, axis, scale, cullDist });
  }
  return out;
}

// versions: Black Ops cells are 0x43210002; World at War's loose .sgm cells
// are 0x43210001 with the same fixup table, 32-byte-aligned root and
// {surfaceId, arrays, display} records (their displays use T4_GX_DISPLAY).
export function relocateNativeGXStream(payload, { versions = [2] } = {}) {
  if (!(payload instanceof Uint8Array) || payload.length < 32 || payload.length > 16 * 1024 * 1024) throw new Error('Invalid world stream payload.');
  // A bounded, separate address view: no guest writes and no arbitrary PCs.
  // Uint8Array.from is deliberate: Node Buffer.slice() aliases its PAK and
  // retains a nonzero byteOffset, unlike Uint8Array.slice() in the browser.
  const copy = Uint8Array.from(payload), v = new DataView(copy.buffer), base = 0x10000000, fields = new Set();
  const requireRange = (offset, bytes) => { if (!Number.isSafeInteger(offset) || offset < 0 || offset + bytes > copy.length) throw new Error('World stream pointer is outside its cell.'); };
  if ((v.getUint32(0) & 0xffffff00) !== 0x43210000 || !versions.includes(v.getUint32(0) & 0xff)) throw new Error('Unsupported world GX stream.');
  const count = v.getUint32(4); requireRange(8, count * 8);
  const pairs = Array.from({ length: count }, (_, i) => {
    const field = v.getUint32(8 + i * 8), target = v.getUint32(12 + i * 8);
    requireRange(field, 4); requireRange(target, 1);
    if (fields.has(field) || v.getUint32(field) !== 0xffbaabff) throw new Error('Invalid world GX pointer fixup.');
    fields.add(field); return [field, target];
  });
  for (const [field, target] of pairs) v.setUint32(field, base + target);
  const root = Math.ceil((8 + count * 8) / 32) * 32; requireRange(root, 4);
  const surfaceCount = v.getUint32(root);
  if (!surfaceCount || surfaceCount > 30000) throw new Error('Invalid world stream surface count.');
  requireRange(root + 4, surfaceCount * 12);
  const memory = { view(address, length) { const offset = address - base; requireRange(offset, length); return copy.subarray(offset, offset + length); } };
  const records = Array.from({ length: surfaceCount }, (_, i) => {
    const o = root + 4 + i * 12;
    if (!fields.has(o + 4) || !fields.has(o + 8)) throw new Error('Missing world surface pointer fixup.');
    return { surfaceId: v.getUint32(o), arrays: v.getUint32(o + 4), display: v.getUint32(o + 8) };
  });
  return { memory, records };
}

// Wii T5 world LOD tables. The retail selector indexes sortedSurfIndex, not
// the surface table directly within the sorted static range. References after
// that range stay direct (brush surfaces are not sorted). Wii LodInfo records
// are 16 bytes in T5; WaW T4 retains the 12-byte layout.
export const T5_WORLD_LOD = Object.freeze({ bytes: 908, count: 884, chains: 888, infoCount: 892, infos: 896, indexCount: 900, indices: 904, staticCount: 692, sorted: 756, infoStride: 16 });
// WaW's resolved Makin tables: 131 chains (24 bytes), 259 LodInfo records
// (12 bytes, not T5's 16), and 1857 indices through sortedSurfIndex at +716.
export const T4_WORLD_LOD = Object.freeze({ bytes: 860, count: 836, chains: 840, infoCount: 844, infos: 848, indexCount: 852, indices: 856, staticCount: 652, sorted: 716, infoStride: 12 });
export function readNativeWorldLods(memory, worldAddress, surfaceCount, L = T5_WORLD_LOD) {
  const { view } = reader(memory), w = view(worldAddress, L.bytes);
  const count = w.getUint32(L.count), infoCount = w.getUint32(L.infoCount), indexCount = w.getUint32(L.indexCount);
  if (!count) return [];
  if (count > 4096 || !infoCount || infoCount > 16384 || !indexCount || indexCount > 1000000) throw new Error('Invalid native world LOD table counts.');
  const staticCount = w.getUint32(L.staticCount);
  if (staticCount > surfaceCount) throw new Error('Invalid native world LOD static surface count.');
  const chains = view(w.getUint32(L.chains), count * 24), infos = view(w.getUint32(L.infos), infoCount * L.infoStride), indices = view(w.getUint32(L.indices), indexCount * 4), sorted = staticCount ? view(w.getUint32(L.sorted), staticCount * 2) : null;
  return Array.from({ length: count }, (_, k) => {
    const o = k * 24, origin = [0, 4, 8].map(n => chains.getFloat32(o + n)), first = chains.getUint32(o + 16), length = chains.getUint16(o + 20);
    if (origin.some(n => !Number.isFinite(n)) || !length || first + length > infoCount) throw new Error('Invalid native world LOD chain.');
    const levels = Array.from({ length }, (_, j) => {
      const p = (first + j) * L.infoStride, distance = infos.getFloat32(p), start = infos.getUint32(p + 4), n = infos.getUint16(p + 8);
      if (!Number.isFinite(distance) || distance < 0 || start + n > indexCount) throw new Error('Invalid native world LOD level.');
      const surfaceIds = Array.from({ length: n }, (_, i) => {
        const index = indices.getUint32((start + i) * 4);
        if (index >= surfaceCount) throw new Error('Native world LOD sorted index is out of range.');
        const id = index < staticCount ? sorted.getUint16(index * 2) : index;
        if (id >= surfaceCount) throw new Error('Native world LOD surface is out of range.');
        return id;
      });
      return { distance, surfaceIds };
    });
    if (levels.some((l, i) => i && l.distance < levels[i - 1].distance)) throw new Error('Unsorted native world LOD levels.');
    return { origin, levels };
  });
}

// Byte +27 of a 64-byte Wii T5 GfxSurface (bounds begin at +28).
export const T5_GFX_SURFACE_FLAGS = 27;
export function readT5SurfaceGfxFlags(view, recordOffset) {
  return view.getUint8(recordOffset + T5_GFX_SURFACE_FLAGS) & 0xff;
}

export function readNativeWorld(memory, worldAddress, { streamCells = [] } = {}) {
  const { view, string } = reader(memory), world = view(worldAddress, 1064), surfaceCount = world.getUint32(24);
  if (!surfaceCount || surfaceCount > 100000) throw new Error('Invalid native GfxWorld surface count.');
  const surfaces = view(world.getUint32(764), surfaceCount * 64), resources = createNativeMaterialReader(memory);
  const geometry = [], pendingStreamIds = [], streamed = new Map(), directory = readNativeWorldStreamDirectory(memory, worldAddress);
  const allowed = new Map(directory.map(entry => [entry.name, entry])), seenCells = new Set();
  for (const { name, payload } of streamCells) {
    if (!allowed.has(name) || seenCells.has(name) || payload?.length !== allowed.get(name).bytes) throw new Error('Unrecognised or mismatched world stream cell.');
    seenCells.add(name);
    const decoded = relocateNativeGXStream(payload);
    for (const record of decoded.records) {
      if (record.surfaceId >= surfaceCount || streamed.has(record.surfaceId)) throw new Error('Duplicate or out-of-range world surface ID.');
      const o = record.surfaceId * 64;
      if (surfaces.getUint32(o + 56) || surfaces.getUint32(o + 60)) throw new Error('Stream cell overlaps original inline geometry.');
      streamed.set(record.surfaceId, { cell: name, ...readNativeGXGeometry(decoded.memory, record.arrays, surfaces.getUint32(o + 52), record.display) });
    }
  }
  for (let i = 0; i < surfaceCount; i++) {
    const o = i * 64, arrays = surfaces.getUint32(o + 56), display = surfaces.getUint32(o + 60);
    if (!arrays && !display && !streamed.has(i)) { pendingStreamIds.push(i); continue; }
    if (Boolean(arrays) !== Boolean(display)) throw new Error(`Partially bound native world surface ${i}.`);
    const material = resources.material(surfaces.getUint32(o + 20));
    const bounds = Array.from({ length: 6 }, (_, k) => surfaces.getFloat32(o + 28 + k * 4));
    if (bounds.some(x => !Number.isFinite(x))) throw new Error('Invalid native world surface bounds.');
    const gx = streamed.get(i) ?? readNativeGXGeometry(memory, arrays, surfaces.getUint32(o + 52), display);
    for (let p = 0; p < gx.positions.length; p++) if (gx.positions[p] < bounds[p % 3] - 1 || gx.positions[p] > bounds[p % 3 + 3] + 1) throw new Error(`World surface ${i} geometry differs from its original bounds.`);
    // GfxSurface bytes before the bounds: +24 lightmap (31 = none; vertex lit),
    // +25 reflection probe, +26 primary light, +27 flags. The flags byte is
    // the OpenAssetTools GfxSurface tail (NO_DRAW, IS_SKY, NO_COLOR). Shadow
    // bits stay drawable. The renderer uses this with the material name so a
    // colour-mapped tool brush is not drawn.
    geometry.push({ surfaceId: i, materialId: material.id, bounds, lightmapIndex: surfaces.getUint8(o + 24), gfxFlags: readT5SurfaceGfxFlags(surfaces, o), ...gx });
  }
  // Baked lightmaps: count +448, primary images +452, secondary +456 (512x512
  // "*lightmapN_pri" / "_sec" on Kino), indexed by GfxSurface +24.
  const lightmapCount = world.getUint32(448);
  if (lightmapCount > 64) throw new Error('Invalid native GfxWorld lightmap count.');
  const lightmapImage = (table, k) => { if (!table) return null; const a = view(table, lightmapCount * 4).getUint32(k * 4); return a ? resources.image(a) : null; };
  const lightmaps = Array.from({ length: lightmapCount }, (_, k) => ({ index: k, primary: lightmapImage(world.getUint32(452), k), secondary: lightmapImage(world.getUint32(456), k) }));
  // GfxBrushModel table (count world+464, array world+468, 56 bytes: 24
  // writable, local bounds at +24, u32 surfaceCount +48, u32 startSurfIndex
  // +52). Model 0 is the static world; submodel surfaces (boards, doors,
  // debris) are authored in entity-local space and placed by their
  // script_brushmodel entity ("*N"), so they must not be drawn as world.
  const modelCount = world.getUint32(464);
  if (!modelCount || modelCount > 4096) throw new Error('Invalid native GfxWorld brush model count.');
  const mv = view(world.getUint32(468), modelCount * 56), claimed = new Uint8Array(surfaceCount);
  const brushModels = Array.from({ length: modelCount }, (_, k) => {
    const o = k * 56, count = mv.getUint32(o + 48), start = count ? mv.getUint32(o + 52) : 0;
    if (count && (start + count > surfaceCount)) throw new Error(`Brush model ${k} surfaces are out of range.`);
    for (let s = start; s < start + count; s++) { if (claimed[s]) throw new Error('Overlapping native brush model surfaces.'); claimed[s] = 1; }
    return { index: k, mins: [0, 1, 2].map(i => mv.getFloat32(o + 24 + i * 4)), maxs: [0, 1, 2].map(i => mv.getFloat32(o + 36 + i * 4)), surfaceStart: start, surfaceCount: count };
  });
  if (brushModels[0].surfaceStart !== 0) throw new Error('Native world brush model 0 does not start the surface table.');
  const staticModels = readNativeStaticModels(memory, worldAddress);
  return { name: string(world.getUint32(0)), surfaceCount, surfaces: geometry, brushModels, staticModels, lodChains: readNativeWorldLods(memory, worldAddress, surfaceCount), lightmaps, pendingStreamIds, streamCells: seenCells.size, materials: [...resources.materials.values()], images: [...resources.images.values()], complete: pendingStreamIds.length === 0 && seenCells.size === directory.length, shaderTranslationReady: false, gameplayReady: false };
}
