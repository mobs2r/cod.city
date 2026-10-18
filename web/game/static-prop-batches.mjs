// Small spatial batches retain useful frustum culling instead of submitting an
// entire map's repeated props whenever any one of them is visible.
export function clusterStaticPlacements(placements) {
  const cellSize = 512, maxInstances = 64;
  const groups = new Map(), singles = [];
  for (const p of placements) {
    const [a, b, c] = p.axis ?? [];
    const finite3 = v => v?.length === 3 && v.every(Number.isFinite);
    const determinant = finite3(a) && finite3(b) && finite3(c)
      ? a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]) : 0;
    // Three's InstancedMesh does not support negatively scaled transforms.
    if (!finite3(p.origin) || !Number.isFinite(determinant) || determinant <= 1e-8) { singles.push(p); continue; }
    const key = p.origin.map(n => Math.floor(n / cellSize)).join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const batches = [];
  for (const group of groups.values()) for (let i = 0; i < group.length; i += maxInstances) {
    const chunk = group.slice(i, i + maxInstances);
    if (chunk.length < 2) singles.push(...chunk); else batches.push(chunk);
  }
  return { batches, singles };
}

export function createStaticPropBatch(THREE, parts, placements, matrixOf) {
  // Blended surfaces need per-object depth sorting. Alpha-tested opaque leaves
  // are safe, but glass, additive effects and depth-write exceptions stay ordinary.
  if (!parts.length || placements.length < 2 || parts.some(({ m }) => m.transparent || !m.depthWrite || m.blending !== THREE.NormalBlending)) return null;
  const group = new THREE.Group(), matrix = new THREE.Matrix4();
  for (const { g, m } of parts) {
    const mesh = new THREE.InstancedMesh(g, m, placements.length);
    placements.forEach((p, i) => { matrix.set(...matrixOf(p.origin, p.axis)); mesh.setMatrixAt(i, matrix); });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
    group.add(mesh);
  }
  group.updateMatrixWorld(true);
  // Geometry/materials remain shared with ordinary props and owned by renderer.
  return { group, count: placements.length, dispose() { group.children.forEach(mesh => mesh.dispose()); } };
}
