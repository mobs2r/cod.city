// World at War Wii (T4) GfxWorld reader. Same output as readNativeWorld
// (Kino) so the Kino renderer draws it unchanged. Layout read off the
// resolved mak GfxWorld:
//   header +24 surfaceCount, +724 surfaces (96-byte records: +44 material,
//   +52 bounds mins/maxs, +76 GX array count, +80 arrays, +84 display; 0/0 =
//   streamed), +424/+428 brush models (56-byte entries like Black Ops:
//   bounds +24/+36, surfaceCount +48, startSurfIndex +52).
// Streamed surfaces live in the level folder's loose .sgm cells (stream
// version 1, records keyed by surface id); mak: 442 resident + 1861 streamed
// from 158 cells, every vertex inside its surface bounds.
import { readNativeGXGeometry, relocateNativeGXStream, createNativeMaterialReader, readNativeWorldLods, T4_WORLD_LOD, T4_GX_DISPLAY, T4_STREAM_GX_DISPLAY, T4_MATERIAL_LAYOUT } from './native-world.mjs';

// Route id of a level's loose .sgm cell (server sliceFiles + the verified manifest).
export const t4StreamRouteId = (level, file) => `waw-${level}-sgm-${file.replace(/\.sgm$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
export const T4_WORLD_LAYOUT = Object.freeze({ surfaceCount: 24, surfaces: 724, surfaceStride: 96, material: 44, bounds: 52, arrayCount: 76, arrays: 80, display: 84, brushModelCount: 424, brushModels: 428, brushModelStride: 56 });

export function readNativeWorldT4(memory, worldAddress, { streamCells = [], tolerant = false } = {}) {
  const L = T4_WORLD_LAYOUT, dv = (a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const header = dv(worldAddress, 1064), surfaceCount = header.getUint32(L.surfaceCount);
  if (!surfaceCount || surfaceCount > 100000) throw new Error('Invalid WaW GfxWorld surface count.');
  const surfaces = dv(header.getUint32(L.surfaces), surfaceCount * L.surfaceStride), resources = createNativeMaterialReader(memory, { tolerant, layout: T4_MATERIAL_LAYOUT });
  const streamed = new Map(), seen = new Set();
  for (const { name, payload } of streamCells) {
    if (seen.has(name)) throw new Error('Duplicate WaW stream cell.');
    seen.add(name);
    const decoded = relocateNativeGXStream(payload, { versions: [1] });
    for (const record of decoded.records) {
      const o = record.surfaceId * L.surfaceStride;
      if (record.surfaceId >= surfaceCount || streamed.has(record.surfaceId)) throw new Error('Duplicate or out-of-range WaW world surface ID.');
      if (surfaces.getUint32(o + L.arrays) || surfaces.getUint32(o + L.display)) throw new Error('WaW stream cell overlaps resident geometry.');
      streamed.set(record.surfaceId, { cell: name, ...readNativeGXGeometry(decoded.memory, record.arrays, surfaces.getUint32(o + L.arrayCount), record.display, T4_STREAM_GX_DISPLAY) });
    }
  }
  const geometry = [], pendingStreamIds = [], emptySurfaceIds = [];
  for (let i = 0; i < surfaceCount; i++) {
    const o = i * L.surfaceStride, arrays = surfaces.getUint32(o + L.arrays), display = surfaces.getUint32(o + L.display);
    // The original surface table can contain a deliberately empty GX record
    // (Asylum 1281): no arrays, no display list and zero array count. It has no
    // drawable geometry to stream. Nonempty missing records still fail closed.
    if (!arrays && !display && surfaces.getUint32(o + L.arrayCount) === 0 && !streamed.has(i)) { emptySurfaceIds.push(i); continue; }
    if ((!arrays || !display) && !streamed.has(i)) { pendingStreamIds.push(i); continue; }
    const material = resources.material(surfaces.getUint32(o + L.material));
    const bounds = Array.from({ length: 6 }, (_, k) => surfaces.getFloat32(o + L.bounds + k * 4));
    if (!bounds.every(Number.isFinite)) throw new Error('Invalid WaW world surface bounds.');
    const gx = streamed.get(i) ?? readNativeGXGeometry(memory, arrays, surfaces.getUint32(o + L.arrayCount), display, T4_GX_DISPLAY);
    for (let p = 0; p < gx.positions.length; p++) if (gx.positions[p] < bounds[p % 3] - 1 || gx.positions[p] > bounds[p % 3 + 3] + 1) throw new Error(`WaW world surface ${i} geometry differs from its original bounds.`);
    geometry.push({ surfaceId: i, materialId: material.id, bounds, ...gx });
  }
  const modelCount = header.getUint32(L.brushModelCount);
  if (!modelCount || modelCount > 4096) throw new Error('Invalid WaW brush model count.');
  const mv = dv(header.getUint32(L.brushModels), modelCount * L.brushModelStride), claimed = new Uint8Array(surfaceCount);
  const brushModels = Array.from({ length: modelCount }, (_, k) => {
    const o = k * L.brushModelStride, count = mv.getUint32(o + 48), start = count ? mv.getUint32(o + 52) : 0;
    if (count && start + count > surfaceCount) throw new Error(`WaW brush model ${k} surfaces are out of range.`);
    for (let s = start; s < start + count; s++) { if (claimed[s]) throw new Error('Overlapping WaW brush model surfaces.'); claimed[s] = 1; }
    return { index: k, mins: [0, 1, 2].map(i => mv.getFloat32(o + 24 + i * 4)), maxs: [0, 1, 2].map(i => mv.getFloat32(o + 36 + i * 4)), surfaceStart: start, surfaceCount: count };
  });
  if (brushModels[0].surfaceStart !== 0) throw new Error('WaW brush model 0 does not start the surface table.');
  const name = (() => { const b = memory.view(header.getUint32(0), 64), e = b.indexOf(0); return new TextDecoder().decode(b.subarray(0, e)); })();
  const lodChains = readNativeWorldLods(memory, worldAddress, surfaceCount, T4_WORLD_LOD);
  return { name, surfaceCount, surfaces: geometry, brushModels, lodChains, pendingStreamIds, emptySurfaceIds, streamCells: seen.size, materials: [...resources.materials.values()], images: [...resources.images.values()],
    complete: pendingStreamIds.length === 0, shaderTranslationReady: false, gameplayReady: false };
}
