export const CAPE_COLORS = Object.freeze({ crimson: '#8c1f3f', midnight: '#1f2b4d', neon: '#00e5ff', money: '#2e7d32', gilded: '#d4af37', 'lava-lamp': '#ff2d95', ectoplasm: '#39ff14', 'black-budget': '#0d0d0d' });
export function capePoint(column, row, time = 0) {
  const edge = column * 2 - 1;
  return [-8 - row * 5 - Math.cos(edge * Math.PI) * row * 1.2 + Math.sin(time * 1.5 + row * 4 + edge) * row * .4, edge * (10 + row * 2), 56 - row * 35];
}
export function mountLoadoutCape(THREE, root, style) {
  if (!style || style === 'none') return null;
  if (!CAPE_COLORS[style]) throw Error('Equipped cape is not available for preview');
  const geometry = new THREE.PlaneGeometry(1, 1, 12, 18), position = geometry.attributes.position;
  const material = new THREE.MeshStandardMaterial({ color: CAPE_COLORS[style], side: THREE.DoubleSide, roughness: style === 'gilded' ? .35 : .9, metalness: style === 'gilded' ? .65 : 0 });
  if (['neon', 'ectoplasm', 'lava-lamp'].includes(style)) { material.emissive.set(CAPE_COLORS[style]); material.emissiveIntensity = .22; }
  const mesh = new THREE.Mesh(geometry, material); root.add(mesh);
  const update = seconds => {
    for (let i = 0; i < position.count; i++) position.setXYZ(i, ...capePoint(i % 13 / 12, Math.floor(i / 13) / 18, seconds));
    position.needsUpdate = true; geometry.computeVertexNormals();
  };
  update(0);
  return { update, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}
