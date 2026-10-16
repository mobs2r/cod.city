export const CAPE_COLORS = Object.freeze({ crimson: '#8c1f3f', midnight: '#1f2b4d', neon: '#00e5ff', money: '#2e7d32', gilded: '#d4af37', 'lava-lamp': '#ff2d95', ectoplasm: '#39ff14', 'black-budget': '#0d0d0d' });
export function capePoint(column, row, time = 0) {
  const edge = column * 2 - 1;
  const collar = Math.max(0, 1 - row / .18);
  return [-9 - row * 4 + collar * 4 - Math.cos(edge * Math.PI) * row * 1.2 + Math.sin(time * 1.5 + row * 4 + edge) * row * .4, edge * (8.5 + row * 3.5), 59.5 - 3 * Math.abs(edge) ** 1.5 * collar - row * 38.5];
}
export function fitCapePoint(point, surfaces) {
  let back = point[0];
  for (const surface of surfaces) for (let i = 0; i < surface.positions.length; i += 3) {
    if (Math.abs(surface.positions[i + 1] - point[1]) <= 2 && Math.abs(surface.positions[i + 2] - point[2]) <= 2.5) back = Math.min(back, surface.positions[i] - .8);
  }
  return [back, point[1], point[2]];
}
export function mountLoadoutCape(THREE, rig, style) {
  if (!style || style === 'none') return null;
  if (!CAPE_COLORS[style]) throw Error('Equipped cape is not available for preview');
  const geometry = new THREE.PlaneGeometry(1, 1, 12, 18), position = geometry.attributes.position;
  const material = new THREE.MeshStandardMaterial({ color: CAPE_COLORS[style], side: THREE.DoubleSide, roughness: style === 'gilded' ? .35 : .9, metalness: style === 'gilded' ? .65 : 0 });
  if (['neon', 'ectoplasm', 'lava-lamp'].includes(style)) { material.emissive.set(CAPE_COLORS[style]); material.emissiveIntensity = .22; }
  const mesh = new THREE.Mesh(geometry, material); mesh.frustumCulled = false; rig.root.add(mesh);
  const spine = new THREE.Matrix4(), neck = new THREE.Matrix4(), point = new THREE.Vector3(), collarPoint = new THREE.Vector3();
  const rest = Array.from({ length:position.count }, (_, i) => fitCapePoint(capePoint(i % 13 / 12, Math.floor(i / 13) / 18), rig.capeBody.surfaces));
  const update = seconds => {
    rig.attachmentMatrix('j_spine4', spine); rig.attachmentMatrix('j_neck', neck);
    for (let i = 0; i < position.count; i++) {
      const row = Math.floor(i / 13) / 18;
      point.fromArray(rest[i]); point.x += Math.sin(seconds * 1.5 + row * 4 + i % 13 / 6 - 1) * row * .25;
      collarPoint.copy(point).applyMatrix4(neck); point.applyMatrix4(spine).lerp(collarPoint, Math.max(0, 1 - row / .18));
      position.setXYZ(i, point.x, point.y, point.z);
    }
    position.needsUpdate = true; geometry.computeVertexNormals();
  };
  update(0);
  return { update, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}
