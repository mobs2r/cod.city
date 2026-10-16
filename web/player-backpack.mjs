const STRIDES = { positions:3, normals:3, uvs:2, skinIndex:4, skinWeight:4 };
const MATERIAL = /^(sc\/mtl_mp_usa_cia_camo|sc\/mtl_mp_cia_std|s\/mtl_mp_spetznaz_std)$/;
// These decoded outfits have disconnected upper-back bag/radio components.
// Remove complete components, never clip through the torso or hide all gear.
export function withoutPlayerBackpack(bundle) {
  let removedTriangles = 0;
  const surfaces = bundle.surfaces.map(surface => {
    if (!MATERIAL.test(surface.material || '')) return surface;
    const count = surface.positions.length / 9, parents = Array.from({ length:count }, (_, i) => i), vertices = new Map();
    const root = i => parents[i] === i ? i : (parents[i] = root(parents[i]));
    for (let t = 0; t < count; t++) for (let v = 0; v < 3; v++) {
      const key = surface.positions.slice(t * 9 + v * 3, t * 9 + v * 3 + 3).map(n => n.toFixed(3)).join(',');
      if (vertices.has(key)) parents[root(t)] = root(vertices.get(key)); else vertices.set(key, t);
    }
    const components = new Map();
    for (let t = 0; t < count; t++) { const key = root(t); if (!components.has(key)) components.set(key, []); components.get(key).push(t); }
    const removed = new Set();
    for (const triangles of components.values()) {
      let maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, spine = 0, waist = 0;
      for (const t of triangles) for (let v = 0; v < 3; v++) {
        const vertex = t * 3 + v; maxX = Math.max(maxX, surface.positions[vertex * 3]); minZ = Math.min(minZ, surface.positions[vertex * 3 + 2]);
        maxZ = Math.max(maxZ, surface.positions[vertex * 3 + 2]);
        for (let k = 0; k < 4; k++) {
          const bone = bundle.bones[surface.skinIndex[vertex * 4 + k]], weight = surface.skinWeight[vertex * 4 + k];
          if (/^j_(spine4|spineupper)$/.test(bone)) spine += weight;
          if (/^j_(mainroot|spinelower|spineupper)$/.test(bone)) waist += weight;
        }
      }
      const upperBag = maxX < -5 && minZ >= 39 && spine / (triangles.length * 3) > .95;
      // CIA camo's rope, carabiner and rear belt pouches are separate islands.
      // Bounds + waist weighting exclude the connected torso, legs and hood.
      const rearBelt = surface.material === 'sc/mtl_mp_usa_cia_camo' && maxX < -5 && minZ >= 35 && maxZ <= 44 && waist / (triangles.length * 3) > .95;
      if (upperBag || rearBelt) for (const t of triangles) removed.add(t);
    }
    if (!removed.size) return surface;
    removedTriangles += removed.size;
    const result = { ...surface, ...Object.fromEntries(Object.keys(STRIDES).map(key => [key, []])) };
    for (let t = 0; t < count; t++) if (!removed.has(t)) for (const [key, stride] of Object.entries(STRIDES)) result[key].push(...surface[key].slice(t * 3 * stride, (t + 1) * 3 * stride));
    return result;
  }).filter(s => s.positions.length);
  return { bundle:{ ...bundle, surfaces }, removedTriangles };
}
