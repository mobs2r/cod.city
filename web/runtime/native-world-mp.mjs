// GfxWorld reader for maps loaded through the multiplayer REL. Same layout as
// native-world.mjs (which stays the verified Kino reader, unchanged); the one
// difference is the GX triangle check. Multiplayer surfaces count triangles
// whose corners share a position index (degenerate strip joins) in the
// original total, so the decoded count must lie in [kept, kept + degenerate],
// the rule already used for XModel strips (native-xmodel.mjs).
import { createNativeMaterialReader, readNativeWorldStreamDirectory, readNativeStaticModels, readNativeWorldLods, relocateNativeGXStream, readDisplayVATTexShifts, readT5SurfaceGfxFlags } from './native-world.mjs';

function reader(memory) {
  const bytes = (address, length) => { if (!address || !Number.isSafeInteger(length) || length < 0) throw new Error('Invalid native asset range.'); return memory.view(address, length); };
  const view = (address, length) => { const b = bytes(address, length); return new DataView(b.buffer, b.byteOffset, b.length); };
  const string = address => { const result = []; for (let i = 0; i < 256; i++) { const value = bytes(address + i, 1)[0]; if (!value) return new TextDecoder().decode(Uint8Array.from(result)); result.push(value); } throw new Error('Unterminated native asset name.'); };
  return { bytes, view, string };
}

export function readNativeGXGeometryTolerant(memory, arraysAddress, arrayCount, displayAddress) {
  const { bytes, view, string } = reader(memory);
  if (!Number.isInteger(arrayCount) || arrayCount < 1 || arrayCount > 8) throw new Error('Unsupported native GX array count.');
  const arrays = view(arraysAddress, arrayCount * 32), display = view(displayAddress, 32);
  const attributes = Array.from({ length: arrayCount }, (_, i) => {
    const offset = i * 32, name = string(arrays.getUint32(offset + 24)), count = arrays.getUint16(offset + 2);
    const stride = arrays.getUint8(offset + 6), data = arrays.getUint32(offset + 28), fraction = arrays.getUint8(offset + 8) & 31;
    if (!/^(Position|Normal|TexCoord|Texcoord(?:_[2-8])?|Lightmap|Color)$/.test(name) || !count || ![3, 4, 6, 12].includes(stride)) throw new Error(`Unsupported native GX array ${name}/${stride}.`);
    return { name, count, stride, fraction, data, values: view(data, count * stride), indexBytes: count >= 255 ? 2 : 1 };
  });
  const count = display.getUint16(0);
  if (count < 2 || count > 8) throw new Error('Unsupported native GX binding count.');
  const bindings = view(display.getUint32(4), count * 8), ids = new Set();
  const ordered = Array.from({ length: count }, (_, i) => {
    const gxId = bindings.getUint8(i * 8), data = bindings.getUint32(i * 8 + 4);
    const attribute = attributes.find(a => a.data === data);
    if (!attribute || gxId < 9 || gxId > 20 || ids.has(gxId)) throw new Error('Invalid native GX attribute binding.');
    ids.add(gxId); return { ...attribute, gxId };
  }).sort((a, b) => a.gxId - b.gxId);
  const texShifts = readDisplayVATTexShifts(memory, displayAddress);
  for (const a of ordered) if (a.gxId >= 13 && texShifts) a.fraction = texShifts[a.gxId - 13];
  const positionIndex = ordered.findIndex(a => a.gxId === 9 && a.name === 'Position');
  if (positionIndex < 0) throw new Error('Native GX surface has no position binding.');
  const commandLength = display.getUint32(24), expected = display.getUint32(28);
  if (!commandLength || commandLength > 16 * 1024 * 1024 || expected > 1000000) throw new Error('Invalid native GX primitive descriptor.');
  const command = bytes(display.getUint32(20), commandLength), cv = new DataView(command.buffer, command.byteOffset, command.length);
  const outputs = ordered.map(() => []), vertexBytes = ordered.reduce((n, a) => n + a.indexBytes, 0);
  let cursor = 0, triangleCount = 0, degenerate = 0;
  const readVertex = () => ordered.map(a => {
    const index = a.indexBytes === 2 ? cv.getUint16(cursor) : cv.getUint8(cursor); cursor += a.indexBytes;
    if (index >= a.count) throw new Error(`Native GX ${a.name} index is out of range.`);
    return index;
  });
  const emit = (a, b, c) => {
    if (a[positionIndex] === b[positionIndex] || b[positionIndex] === c[positionIndex] || a[positionIndex] === c[positionIndex]) { degenerate++; return; }
    triangleCount++;
    for (const indices of [a, b, c]) ordered.forEach((attribute, j) => {
      const color = attribute.gxId === 11 || attribute.gxId === 12;
      const components = color ? 4 : attribute.gxId <= 10 ? 3 : 2;
      if (color && attribute.stride !== 4) throw new Error('Unsupported native GX color packing.');
      const float = attribute.stride === 12, componentBytes = color || attribute.stride === 3 ? 1 : float ? 4 : 2;
      for (let k = 0; k < components; k++) {
        const offset = indices[j] * attribute.stride + k * componentBytes, v = attribute.values;
        const value = color ? v.getUint8(offset) / 255 : float ? v.getFloat32(offset) : (componentBytes === 1 ? v.getInt8(offset) : v.getInt16(offset)) / 2 ** attribute.fraction;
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
  if (expected < triangleCount || expected > triangleCount + degenerate) throw new Error(`Native GX triangle count ${triangleCount} (+${degenerate} degenerate) differs from original ${expected}.`);
  const channels = ordered.map(({ gxId, name }) => ({ gxId, name, values: new Float32Array(outputs[ordered.findIndex(a => a.gxId === gxId)]) }));
  const channel = id => channels.find(a => a.gxId === id)?.values ?? new Float32Array();
  return { triangleCount, degenerate, positions: channel(9), normals: channel(10), uvs: channel(13), channels };
}

export function readNativeWorldMp(memory, worldAddress, { streamCells = [] } = {}) {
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
      streamed.set(record.surfaceId, { cell: name, ...readNativeGXGeometryTolerant(decoded.memory, record.arrays, surfaces.getUint32(o + 52), record.display) });
    }
  }
  for (let i = 0; i < surfaceCount; i++) {
    const o = i * 64, arrays = surfaces.getUint32(o + 56), display = surfaces.getUint32(o + 60);
    if (!arrays && !display && !streamed.has(i)) { pendingStreamIds.push(i); continue; }
    if (Boolean(arrays) !== Boolean(display)) throw new Error(`Partially bound native world surface ${i}.`);
    const material = resources.material(surfaces.getUint32(o + 20));
    const bounds = Array.from({ length: 6 }, (_, k) => surfaces.getFloat32(o + 28 + k * 4));
    if (bounds.some(x => !Number.isFinite(x))) throw new Error('Invalid native world surface bounds.');
    const gx = streamed.get(i) ?? readNativeGXGeometryTolerant(memory, arrays, surfaces.getUint32(o + 52), display);
    for (let p = 0; p < gx.positions.length; p++) if (gx.positions[p] < bounds[p % 3] - 1 || gx.positions[p] > bounds[p % 3 + 3] + 1) throw new Error(`World surface ${i} geometry differs from its original bounds.`);
    geometry.push({ surfaceId: i, materialId: material.id, bounds, gfxFlags: readT5SurfaceGfxFlags(surfaces, o), ...gx });
  }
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
  // Complete = every stream cell in the original directory is loaded. Surfaces
  // still without geometry then have none in the retail data at all (e.g. four
  // "*118_118" placeholder surfaces on Firing Range); they are reported, not hidden.
  const allCells = seenCells.size === directory.length;
  const staticModels = readNativeStaticModels(memory, worldAddress);
  return { name: string(world.getUint32(0)), surfaceCount, surfaces: geometry, brushModels, staticModels, lodChains: readNativeWorldLods(memory, worldAddress, surfaceCount), pendingStreamIds, streamCells: seenCells.size, materials: [...resources.materials.values()], images: [...resources.images.values()], complete: allCells, surfacesWithoutRetailGeometry: allCells ? pendingStreamIds.length : null, degenerateTriangles: geometry.reduce((n, s) => n + (s.degenerate ?? 0), 0), shaderTranslationReady: false, gameplayReady: false };
}
