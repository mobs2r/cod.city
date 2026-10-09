// Character XModels from the resolved retail Wii DB (Kino zombies).
// Header: +0 name, +4 numBones, +5 numRootBones, +6 numSurfs, +8 bone name
// ids (u16, global script strings), +12 parent distances, +16 local quats,
// +20 local translations, +28 baseMat (32 bytes/bone: quat xyzw, trans xyz, w),
// +32 XSurface[84], +36 material handles.
// XSurface: +56 GX array count, +60 arrays OR skin block, +64 GX display.
// GX display +12 holds the original CP register list (VAT/VCD/array bases),
// which is authoritative for vertex formats (e.g. TEX0 S16 shift 14 or 15).
import { traceWiiSkinProgram, runWiiSkinProgram } from './wii-skinning.mjs';

// XModel/XSurface field offsets. Black Ops Wii (T5) is the default; World at
// War Wii (T4) uses a 76-byte XSurface (vertList +20, partBits +44 x16,
// GX count/arrays/display +60/+64/+68) and 24-byte lodInfo entries.
// vertListCount: rigid surfaces (byte +1 on T5, u32 +32 on T4). The GX
// display block differs too: T4 keeps the attribute count at +28, bindings
// +36, command +44/+48 and the triangle count at +60, with no CP register
// list (formats come from the array descriptors, fraction at +9).
export const T5_XMODEL_LAYOUT = Object.freeze({ id: 't5', skinWeightScale: 128, surfaceStride: 84, blendTable: 76, vertListCount: { offset: 1, bytes: 1 }, vertList: 32, partBits: 36, partBitsBytes: 20, arrayCount: 56, arrays: 60, display: 64, lodStride: 28,
  gx: Object.freeze({ count: 0, bindings: 4, batch: 8, regs: 12, command: 20, length: 24, triangles: 28, fraction: 8 }) });
export const T4_XMODEL_LAYOUT = Object.freeze({ id: 't4', skinWeightScale: 256, surfaceStride: 76, vertListCount: { offset: 32, bytes: 4 }, vertList: 36, partBits: 44, partBitsBytes: 16, arrayCount: 60, arrays: 64, display: 68, lodStride: 24,
  gx: Object.freeze({ count: 30, bindings: 36, batch: null, regs: null, command: 44, length: 48, triangles: 60, fraction: 9 }) });
const dv = (memory, a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
const u32 = (memory, a) => dv(memory, a, 4).getUint32(0);
const u16 = (memory, a) => dv(memory, a, 2).getUint16(0);
const cString = (memory, a) => { const b = memory.view(a, 256), e = b.indexOf(0); if (e < 0) throw new Error('Unterminated native string.'); return new TextDecoder().decode(b.subarray(0, e)); };

// Decode the GX CP register list at display+12: pairs of (0x08xx register, value).
export function readGXRegisterList(memory, address, bytes = 0x80) {
  const v = dv(memory, address, bytes), regs = new Map();
  for (let o = 0; o + 8 <= bytes; o += 4) {
    const r = v.getUint32(o);
    if (r >= 0x0800 && r <= 0x08ff && o + 8 <= bytes) { regs.set(r & 0xff, v.getUint32(o + 4)); o += 4; }
  }
  const vatA = regs.get(0x70);
  if (vatA === undefined) throw new Error('GX display has no VAT_A register.');
  return { regs, position: { count: vatA & 1 ? 3 : 2, format: (vatA >>> 1) & 7, shift: (vatA >>> 4) & 31 }, normal: { format: (vatA >>> 10) & 7 }, tex0: { count: (vatA >>> 21) & 1 ? 2 : 1, format: (vatA >>> 22) & 7, shift: (vatA >>> 25) & 31 } };
}

function readDisplay(memory, display, G = T5_XMODEL_LAYOUT.gx) {
  const count = u16(memory, display + G.count), bindings = u32(memory, display + G.bindings);
  const attrs = Array.from({ length: count }, (_, i) => ({ gxId: memory.view(bindings + i * 8, 1)[0], stride: u16(memory, bindings + i * 8 + 2), data: u32(memory, bindings + i * 8 + 4) }));
  let command = u32(memory, display + G.command), length = u32(memory, display + G.length); const triangles = u32(memory, display + G.triangles);
  // Multi-bone rigid displays keep their command in the batch at +8 (cmd, len).
  if (G.batch !== null && !command && u32(memory, display + G.batch)) { const batch = u32(memory, display + G.batch); command = u32(memory, batch); length = u32(memory, batch + 4); }
  // Zone-resident displays carry the CP register list; PAK-streamed ones do not
  // (their descriptors carry the fraction at +8 instead, see wii-stream-model).
  let vat = null; const regs = G.regs === null ? 0 : u32(memory, display + G.regs);
  if (regs) try { vat = readGXRegisterList(memory, regs); } catch { vat = null; }
  // VCD_LO bit 0: each vertex leads with a direct PNMTXIDX byte.
  const matrixIndex = !!vat && ((vat.regs.get(0x50) ?? 0) & 1) === 1;
  return { attrs, command: memory.view(command, length).slice(), triangles, vat, matrixIndex };
}

// Index stream -> triangle corner list of per-attribute indices, in gxId order.
function decodeIndexStream(command, attrCount, indexBytes, expectedTriangles, matrixIndex = false) {
  const v = new DataView(command.buffer, command.byteOffset, command.byteLength), corners = [];
  let cursor = 0, triangles = 0, degenerate = 0;
  const matrices = [];
  const vertex = () => { const out = []; if (matrixIndex) out.matrix = command[cursor++]; for (let k = 0; k < attrCount; k++) { out.push(indexBytes[k] === 2 ? v.getUint16(cursor) : command[cursor]); cursor += indexBytes[k]; } return out; };
  while (cursor < command.length) {
    const op = command[cursor++]; if (!op) continue;
    if (op !== 0x90 && op !== 0x98) throw new Error(`Unsupported GX primitive 0x${op.toString(16)}.`);
    const n = v.getUint16(cursor); cursor += 2;
    const list = Array.from({ length: n }, vertex);
    // Degenerate triangles draw nothing on GX and are dropped. The original count
    // may include zero-area source triangles the stripifier encoded exactly like
    // stitches, so it is accepted anywhere up to the dropped total.
    const emit = (a, b, c) => { if (a[0] === b[0] || b[0] === c[0] || a[0] === c[0]) { degenerate++; return; } triangles++; corners.push(a, b, c); if (matrixIndex) matrices.push(a.matrix / 3); };
    if (op === 0x90) for (let j = 0; j + 2 < n; j += 3) emit(list[j], list[j + 1], list[j + 2]);
    else for (let j = 2; j < n; j++) emit(list[j & 1 ? j - 1 : j - 2], list[j & 1 ? j - 2 : j - 1], list[j]);
  }
  if (expectedTriangles !== null && (expectedTriangles < triangles || expectedTriangles > triangles + degenerate)) throw new Error(`GX triangle count ${triangles} (+${degenerate} degenerate) differs from original ${expectedTriangles}.`);
  corners.degenerate = degenerate;
  if (matrixIndex) corners.matrices = matrices;
  return corners;
}

// VCD attribute types from the CP register list: VCD_LO (0x50) POS bits 9-10,
// NRM 11-12, CLR0 13-14, CLR1 15-16; VCD_HI (0x60) TEX0 bits 0-1. 2 = INDEX8,
// 3 = INDEX16 (bytes per index); anything else is not an indexed attribute.
function vcdIndexBytes(vat, gxIds) {
  const lo = vat?.regs.get(0x50), hi = vat?.regs.get(0x60);
  if (lo === undefined || hi === undefined) return null;
  const field = { 9: (lo >>> 9) & 3, 10: (lo >>> 11) & 3, 11: (lo >>> 13) & 3, 12: (lo >>> 15) & 3, 13: hi & 3 };
  const sizes = gxIds.map(id => field[id] === 2 ? 1 : field[id] === 3 ? 2 : 0);
  return sizes.every(Boolean) ? sizes : null;
}

const texCoord = (view, offset, format, shift) => {
  const scale = 2 ** -shift;
  if (format === 3) return [view.getInt16(offset) * scale, view.getInt16(offset + 2) * scale];
  if (format === 2) return [view.getUint16(offset) * scale, view.getUint16(offset + 2) * scale];
  if (format === 4) return [view.getFloat32(offset), view.getFloat32(offset + 4)];
  throw new Error(`Unsupported GX TEX0 format ${format}.`);
};

// Skinned surface (skin block mode 4, fast-path GQR): positions/normals and
// influences come from the original skin program; UVs from TEX0 per VAT.
function readSkinnedSurface(memory, surface, L = T5_XMODEL_LAYOUT) {
  const block = u32(memory, surface + L.arrays), mode = u16(memory, block), outputCount = u16(memory, block + 2), gqr = u32(memory, block + 16);
  if (mode !== 4 || (gqr & 7) !== 6) throw new Error(`Unsupported skin block mode ${mode}/${gqr & 7} (only dispatcher fast path 0x80CDE6F4 is ported).`);
  const inputAddress = u32(memory, block + 4), weightsAddress = u32(memory, block + 8), programAddress = u32(memory, block + 12);
  const inputCount = u16(memory, block + 30);
  const input = memory.view(inputAddress, inputCount * 16).slice(), weights = memory.view(weightsAddress, programAddress - weightsAddress).slice();
  const program = memory.view(programAddress, 8192).slice();
  const weightScale = L.skinWeightScale ?? 128, influences = traceWiiSkinProgram({ program, outputCount, inputCount, weights, weightScale });
  const display = readDisplay(memory, u32(memory, surface + L.display), L.gx);
  const ids = display.attrs.map(a => a.gxId), order = ids.join(',');
  if (order !== '9,10,13' && order !== '9,10,11,13') throw new Error(`Unexpected skinned GX bindings ${order}.`);
  const uvAt = ids.indexOf(13), uv = display.attrs[uvAt];
  // No CP register list (T4): positions/normals are the skin program's own
  // output; TEX0 is S16 (or F32 for 8-byte strides) with the shift from the
  // descriptor that follows the skin block in the arrays table.
  const vat = display.vat ?? (() => {
    const count = u32(memory, surface + L.arrayCount);
    for (let k = 1; k < count; k++) { const d = block + k * 32; if (u32(memory, d + 28) === uv.data) return { regs: new Map(), position: { format: 4 }, normal: { format: 1 }, tex0: { format: uv.stride === 8 ? 4 : 3, shift: memory.view(d + L.gx.fraction, 1)[0] & 31 } }; }
    throw new Error('Skinned surface TEX0 has no array descriptor.');
  })();
  if (vat.position.format !== 4 || vat.normal.format !== 1) throw new Error('Skinned surface VAT is not F32 positions / S8 normals.');
  // Index widths: the original VCD registers when present, else the
  // verified body layout (skin outputs >= 255 use 16-bit, TEX0 16-bit).
  const sizes = vcdIndexBytes(vat, ids) ?? [outputCount >= 255 ? 2 : 1, outputCount >= 255 ? 2 : 1, 2];
  if (sizes.length !== ids.length) throw new Error('Skinned surface VCD does not describe its bindings.');
  const raw = decodeIndexStream(display.command, ids.length, sizes, display.triangles);
  // Keep the [position, normal, uv] corner layout used by flattenCharacterModel.
  const corners = ids.length === 3 ? raw : raw.map(c => [c[0], c[1], c[uvAt]]);
  const uvCount = Math.max(...corners.map(c => c[2])) + 1, uvView = dv(memory, uv.data, uvCount * uv.stride);
  for (const c of corners) if (influences[c[0]].some(e => e.raw)) throw new Error('A triangle references an untransformed skin record.');
  return { kind: 'skinned', outputCount, input, weights, weightScale, program, influences, corners, uvs: Array.from({ length: uvCount }, (_, i) => texCoord(uvView, i * uv.stride, vat.tex0.format, vat.tex0.shift)) };
}

// VAT-driven attribute decode (positions F32 or S16>>shift, normals S8/64 or
// S16/2^14, texcoords per TEX0 format/shift).
function attributeReader(memory, attr, vat) {
  const v = dv(memory, attr.data, attr.count * attr.stride);
  if (attr.gxId === 9) {
    const f = vat.position.format, scale = 2 ** -vat.position.shift;
    if (f === 4) return i => [v.getFloat32(i * attr.stride), v.getFloat32(i * attr.stride + 4), v.getFloat32(i * attr.stride + 8)];
    if (f === 3) return i => [v.getInt16(i * attr.stride) * scale, v.getInt16(i * attr.stride + 2) * scale, v.getInt16(i * attr.stride + 4) * scale];
    if (f === 1) return i => [v.getInt8(i * attr.stride) * scale, v.getInt8(i * attr.stride + 1) * scale, v.getInt8(i * attr.stride + 2) * scale];
    throw new Error(`Unsupported GX position format ${f}.`);
  }
  if (attr.gxId === 10) {
    const f = vat.normal.format;
    if (f === 1) return i => [v.getInt8(i * attr.stride) / 64, v.getInt8(i * attr.stride + 1) / 64, v.getInt8(i * attr.stride + 2) / 64];
    if (f === 3) return i => [v.getInt16(i * attr.stride) / 16384, v.getInt16(i * attr.stride + 2) / 16384, v.getInt16(i * attr.stride + 4) / 16384];
    if (f === 4) return i => [v.getFloat32(i * attr.stride), v.getFloat32(i * attr.stride + 4), v.getFloat32(i * attr.stride + 8)];
    throw new Error(`Unsupported GX normal format ${f}.`);
  }
  if (attr.gxId === 13) return i => texCoord(v, i * attr.stride, vat.tex0.format, vat.tex0.shift);
  if (attr.gxId === 11) return i => [v.getUint8(i * attr.stride) / 255, v.getUint8(i * attr.stride + 1) / 255, v.getUint8(i * attr.stride + 2) / 255, v.getUint8(i * attr.stride + 3) / 255];
  return () => null;
}

// Rigid-list surface (XSurface byte 1 = vertList count): every vertList entry
// binds a vertex range (and its triangles) to one bone, boneOffset/64.
const vertListCount = (memory, surface, L) => L.vertListCount.bytes === 1 ? memory.view(surface + L.vertListCount.offset, 1)[0] : u32(memory, surface + L.vertListCount.offset);
function readRigidSurface(memory, surface, L = T5_XMODEL_LAYOUT) {
  const listCount = vertListCount(memory, surface, L), list = u32(memory, surface + L.vertList), arrays = u32(memory, surface + L.arrays), count = u32(memory, surface + L.arrayCount);
  const display = readDisplay(memory, u32(memory, surface + L.display), L.gx);
  const descriptors = Array.from({ length: count }, (_, i) => { const d = arrays + i * 32; return { count: u16(memory, d + 2), stride: memory.view(d + 6, 1)[0], fraction: memory.view(d + L.gx.fraction, 1)[0] & 31, data: u32(memory, d + 28) }; });
  const byData = new Map(descriptors.map(d => [d.data, d]));
  const attrs = display.attrs.map(a => ({ ...a, ...byData.get(a.data) }));
  if (attrs.some(a => !a.count)) throw new Error('Rigid surface binding has no descriptor.');
  const pick = id => attrs.find(a => a.gxId === id);
  const vat = display.vat ?? { position: { format: pick(9)?.stride === 12 ? 4 : 3, shift: pick(9)?.fraction ?? 0 }, normal: { format: pick(10)?.stride === 3 ? 1 : pick(10)?.stride === 12 ? 4 : 3 }, tex0: { format: pick(13)?.stride === 8 ? 4 : 3, shift: pick(13)?.fraction ?? 0 } };
  const corners = decodeIndexStream(display.command, attrs.length, attrs.map(a => a.count >= 255 ? 2 : 1), display.triangles, display.matrixIndex);
  const readers = attrs.map(a => attributeReader(memory, a, vat)), order = attrs.map(a => a.gxId);
  const entries = Array.from({ length: listCount }, (_, i) => ({ bone: u16(memory, list + i * 12) / 64, vertCount: u16(memory, list + i * 12 + 2), triOffset: u16(memory, list + i * 12 + 4), triCount: u16(memory, list + i * 12 + 6) }));
  if (entries.some(e => !Number.isInteger(e.bone))) throw new Error('Rigid vertList bone offset is not a multiple of 64.');
  // Triangle -> bone by the original triangle ranges.
  const triBone = new Array(corners.length / 3).fill(entries[0]?.bone ?? 0);
  if (corners.matrices) corners.matrices.forEach((m, t) => { if (!entries[m]) throw new Error('Rigid matrix index outside the vertList.'); triBone[t] = entries[m].bone; });
  else for (const e of entries) for (let t = e.triOffset; t < e.triOffset + e.triCount && t < triBone.length; t++) triBone[t] = e.bone;
  return { kind: 'rigid', entries, corners, order, readers, triBone };
}

// GX hardware matrix skinning (Black Ops winter/Cuban MP bodies: no skin
// program; the arrays slot holds plain descriptors). Each vertex leads with
// its PNMTXIDX byte (VCD_LO bit 0); the display's batch table (+8, u16 count
// at +2) holds per batch {command, length, palette count, palette} where each
// palette entry is 4 bytes: u16 table entry, u16 matrix row (slot*3). Each entry indexes the surface's blend
// table (+76 count, +80 table, 20 bytes each: u8 bone count 1-3, u8 bones[3],
// float32 weights[3]; a single bone carries no weight). Positions are model
// space; each vertex blends the bones of table[palette[matrixIndex]].
export function isMatrixSkinnedSurface(memory, surface, L = T5_XMODEL_LAYOUT) {
  if (L.gx.batch === null || vertListCount(memory, surface, L) > 0 || (memory.view(surface, 1)[0] & 1)) return false;
  const display = u32(memory, surface + L.display), arrays = u32(memory, surface + L.arrays);
  if (!display || !arrays || !u32(memory, display + L.gx.batch) || !u16(memory, display + 2)) return false;
  if (u16(memory, arrays) === 4 && (u32(memory, arrays + 16) & 7) === 6) return false; // a mode-4 skin block, not descriptors
  let vat; try { vat = readGXRegisterList(memory, u32(memory, display + L.gx.regs)); } catch { return false; }
  return ((vat.regs.get(0x50) ?? 0) & 1) === 1;
}
function readMatrixSkinnedSurface(memory, surface, L = T5_XMODEL_LAYOUT) {
  const arrays = u32(memory, surface + L.arrays), count = u32(memory, surface + L.arrayCount), displayAddress = u32(memory, surface + L.display);
  const display = readDisplay(memory, displayAddress, L.gx), vat = display.vat;
  const descriptors = Array.from({ length: count }, (_, i) => { const d = arrays + i * 32; return { count: u16(memory, d + 2), stride: memory.view(d + 6, 1)[0], data: u32(memory, d + 28) }; });
  const byData = new Map(descriptors.map(d => [d.data, d]));
  const attrs = display.attrs.map(a => ({ ...a, ...byData.get(a.data) }));
  if (attrs.some(a => !a.count)) throw new Error('Matrix-skinned binding has no descriptor.');
  const readers = attrs.map(a => attributeReader(memory, a, vat)), order = attrs.map(a => a.gxId), indexBytes = attrs.map(a => a.count >= 255 ? 2 : 1);
  // GX matrix memory persists between batches: a palette only (re)loads the
  // slots it lists, later batches keep using earlier slots.
  const tableCount = L.blendTable ? u32(memory, surface + L.blendTable) : 0, table = tableCount ? u32(memory, surface + L.blendTable + 4) : 0;
  const blend = Array.from({ length: tableCount }, (_, e) => {
    const a = table + e * 20, b = memory.view(a, 4), n = b[0], w = dv(memory, a + 4, 12);
    if (n < 1 || n > 3) throw new Error('Invalid matrix blend entry.');
    return n === 1 ? [{ bone: b[1], weight: 1 }] : Array.from({ length: n }, (_, k) => ({ bone: b[1 + k], weight: w.getFloat32(k * 4) }));
  });
  const batches = u32(memory, displayAddress + L.gx.batch), batchCount = u16(memory, displayAddress + 2), corners = [], cornerBone = [], cornerInfluences = [], slots = new Map();
  let degenerate = 0;
  for (let b = 0; b < batchCount; b++) {
    const e = batches + b * 16, command = memory.view(u32(memory, e), u32(memory, e + 4)).slice(), paletteCount = u32(memory, e + 8), palette = u32(memory, e + 12);
    for (let k = 0; k < paletteCount; k++) slots.set(u16(memory, palette + k * 4 + 2), u16(memory, palette + k * 4));
    const list = decodeIndexStream(command, attrs.length, indexBytes, null, true);
    degenerate += list.degenerate;
    for (const corner of list) {
      const entry = slots.get(corner.matrix); if (entry === undefined) throw new Error('Matrix index outside its batch palette.');
      if (tableCount && !blend[entry]) throw new Error('Matrix palette entry outside the blend table.');
      const influences = tableCount ? blend[entry] : [{ bone: entry, weight: 1 }];
      corners.push(corner); cornerInfluences.push(influences); cornerBone.push(influences.reduce((m, e) => e.weight > m.weight ? e : m).bone);
    }
  }
  if (display.triangles < corners.length / 3 || display.triangles > corners.length / 3 + degenerate) throw new Error(`Matrix-skinned triangle count ${corners.length / 3} differs from original ${display.triangles}.`);
  const triBone = Array.from({ length: corners.length / 3 }, (_, t) => cornerBone[t * 3]);
  return { kind: 'rigid', entries: [], corners, order, readers, triBone, cornerBone, cornerInfluences, matrixSkinned: true };
}

// Plain GX surface without a skin program (the body's third surface): model
// space positions. Its bone binding is resolved by the caller from partBits.
function readPlainSurface(memory, surface, L = T5_XMODEL_LAYOUT) {
  const arrays = u32(memory, surface + L.arrays), count = u32(memory, surface + L.arrayCount), display = readDisplay(memory, u32(memory, surface + L.display), L.gx), vat = display.vat;
  const descriptors = Array.from({ length: count }, (_, i) => { const d = arrays + i * 32; return { count: u16(memory, d + 2), stride: memory.view(d + 6, 1)[0], data: u32(memory, d + 28), name: cString(memory, u32(memory, d + 24)) }; });
  const byData = new Map(descriptors.map(d => [d.data, d]));
  const attrs = display.attrs.map(a => ({ ...a, ...byData.get(a.data) }));
  if (attrs.map(a => a.gxId).join(',') !== '9,10,13' || vat.position.format !== 4) throw new Error('Unexpected plain model GX layout.');
  const corners = decodeIndexStream(display.command, 3, attrs.map(a => a.count >= 255 ? 2 : 1), display.triangles);
  const pv = dv(memory, attrs[0].data, attrs[0].count * 12), nv = dv(memory, attrs[1].data, attrs[1].count * 3), tv = dv(memory, attrs[2].data, attrs[2].count * attrs[2].stride);
  return { kind: 'plain', corners,
    positions: Array.from({ length: attrs[0].count }, (_, i) => [pv.getFloat32(i * 12), pv.getFloat32(i * 12 + 4), pv.getFloat32(i * 12 + 8)]),
    normals: Array.from({ length: attrs[1].count }, (_, i) => [nv.getInt8(i * 3) / 64, nv.getInt8(i * 3 + 1) / 64, nv.getInt8(i * 3 + 2) / 64]),
    uvs: Array.from({ length: attrs[2].count }, (_, i) => texCoord(tv, i * attrs[2].stride, vat.tex0.format, vat.tex0.shift)) };
}

// Header bounds (+180 mins, +192 maxs; +176 radius) and the .xgm stream size
// at +212 (0 = geometry resident in the zone).
export function readNativeModelBounds(memory, address) {
  const v = dv(memory, address, 216), f = o => v.getFloat32(o);
  return { radius: f(176), mins: [f(180), f(184), f(188)], maxs: [f(192), f(196), f(200)], streamBytes: v.getUint32(212) };
}

export function readNativeCharacterModel(memory, address, { boneName = id => null, material = () => null, lod = 0, layout: L = T5_XMODEL_LAYOUT } = {}) {
  const name = cString(memory, u32(memory, address)), numBones = memory.view(address + 4, 1)[0], numRootBones = memory.view(address + 5, 1)[0], numSurfs = memory.view(address + 6, 1)[0];
  if (!numBones || numRootBones < 1 || numRootBones > numBones || !numSurfs || numSurfs > 32) throw new Error(`Invalid native character model ${name}.`);
  const ids = Array.from({ length: numBones }, (_, i) => u16(memory, u32(memory, address + 8) + i * 2));
  const parents = numBones > numRootBones ? [...memory.view(u32(memory, address + 12), numBones - numRootBones)] : [];
  const baseMat = dv(memory, u32(memory, address + 28), numBones * 32);
  const bindPose = Array.from({ length: numBones }, (_, i) => Array.from({ length: 8 }, (_, k) => baseMat.getFloat32(i * 32 + k * 4)));
  // lodInfo at +40 (28 bytes each: float dist, u16 numsurfs, u16 surfIndex).
  // Models without LOD entries draw every surface.
  const lodCount = u16(memory, address + 44 + lod * L.lodStride), first = lodCount ? u16(memory, address + 46 + lod * L.lodStride) : 0, last = lodCount ? first + lodCount : numSurfs;
  if (last > numSurfs) throw new Error(`Invalid native model LOD for ${name}.`);
  const surfaces = [], handles = u32(memory, address + 36);
  for (let i = first; i < last; i++) {
    const s = u32(memory, address + 32) + i * L.surfaceStride, partBits = [...memory.view(s + L.partBits, L.partBitsBytes)];
    const bones = []; for (let b = 0; b < numBones; b++) if (partBits[b >> 3] & (0x80 >> (b & 7))) bones.push(b);
    if (!u32(memory, s + L.arrays) || !u32(memory, s + L.display)) throw new Error(`${name} surface ${i} geometry is streamed and not bound (bind its .xgm stream first).`);
    const geometry = vertListCount(memory, s, L) > 0 ? readRigidSurface(memory, s, L) : memory.view(s, 1)[0] & 1 ? readPlainSurface(memory, s, L) : isMatrixSkinnedSurface(memory, s, L) ? readMatrixSkinnedSurface(memory, s, L) : readSkinnedSurface(memory, s, L);
    surfaces.push({ index: i, flags: memory.view(s, 1)[0], partBones: bones, material: handles ? material(u32(memory, handles + i * 4)) : null, ...geometry });
  }
  return { name, numBones, numRootBones, boneIds: ids, boneNames: ids.map(boneName), parents, bindPose, surfaces };
}

// Bind-pose triangle soup per surface for static rendering. Skinned surfaces
// use the original skin program with identity matrices (exactly the bind
// positions, as validated in tests); rigid and plain surfaces are authored in
// model space.
export function flattenCharacterModel(model) {
  const surfaces = model.surfaces.map(s => {
    const tris = s.corners.length / 3, positions = new Float32Array(tris * 9), normals = new Float32Array(tris * 9), uvs = new Float32Array(tris * 6);
    let get;
    if (s.kind === 'skinned') {
      const identity = new Float32Array(model.numBones * 16); for (let b = 0; b < model.numBones; b++) for (let k = 0; k < 4; k++) identity[b * 16 + k * 5] = 1;
      const out = runWiiSkinProgram({ input: s.input, weights: s.weights, program: s.program, outputCount: s.outputCount, matrices: identity, weightScale: s.weightScale ?? 128 }).vertices;
      get = c => ({ p: Array.from(out.subarray(c[0] * 6, c[0] * 6 + 3)), n: Array.from(out.subarray(c[0] * 6 + 3, c[0] * 6 + 6)), t: s.uvs[c[2]] });
    } else if (s.kind === 'rigid') {
      const at = id => s.order.indexOf(id);
      get = c => ({ p: s.readers[at(9)](c[at(9)]), n: at(10) >= 0 ? s.readers[at(10)](c[at(10)]) : [0, 0, 1], t: at(13) >= 0 ? s.readers[at(13)](c[at(13)]) : [0, 0] });
    } else get = c => ({ p: s.positions[c[0]], n: s.normals[c[1]], t: s.uvs[c[2]] });
    for (let i = 0; i < s.corners.length; i++) { const v = get(s.corners[i]); positions.set(v.p, i * 3); normals.set(v.n, i * 3); uvs.set(v.t, i * 2); }
    return { index: s.index, kind: s.kind, triangles: tris, positions, normals, uvs, material: s.material };
  });
  return { name: model.name, surfaces };
}

export { runWiiSkinProgram };
