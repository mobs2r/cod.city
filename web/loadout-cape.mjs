export const CAPE_COLORS = Object.freeze({ crimson: '#8c1f3f', midnight: '#1f2b4d', neon: '#00e5ff', money: '#2e7d32', gilded: '#d4af37', 'lava-lamp': '#ff2d95', ectoplasm: '#39ff14', 'black-budget': '#0d0d0d', 'developer-spectrum': '#ffffff' });
export const spectrumHue = (row, seconds = 0) => ((row * .8 + seconds / 18) % 1 + 1) % 1;
const COLUMNS = 24, ROWS = 32;
function capeShape(column, row) {
  const edge = column * 2 - 1;
  const collar = Math.max(0, 1 - row / .18);
  const hem = Math.max(0, (row - .65) / .35) ** 3, halfWidth = 11.5 + .8 * Math.sin(row * Math.PI * .72);
  return [-9 - row * 5 + collar * 4, edge * halfWidth, 59.5 - row * 38.5 + hem * (2 * Math.abs(edge) ** 4 + .32 * Math.cos(edge * Math.PI * 2.4))];
}
export function capeDeformation(column, row, time = 0) {
  if (row <= .22) return [0,0,0];
  const edge = column * 2 - 1, t = Math.min(1, (row - .22) / .3), free = t * t * (3 - 2 * t);
  const folds = (Math.cos(edge * Math.PI * 3.4 + row * .8) + 1) * .5;
  return [-free * ((.65 + row * 1.05) * folds + row * .65 * (1 + Math.sin(time * 1.05 - row * 3.1 + edge * .9)) * .5), free * row ** 2 * (.3 * Math.sin(time * .7 - row * 2.3) + .09 * Math.sin(time * 1.8 + edge * 3)), free * row ** 3 * .16 * Math.sin(time * 1.2 + edge * 2 - row * 3)];
}
export function capePoint(column, row, time = 0) {
  const point = capeShape(column, row), motion = capeDeformation(column, row, time);
  return point.map((value, axis) => value + motion[axis]);
}
export function clothWeaveData(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const warp = Math.cos(x * Math.PI / 2), weft = Math.cos(y * Math.PI / 2), grain = ((x * 73 + y * 151 + x * y * 13) % 17) - 8;
    const value = Math.round(229 + warp * 8 + weft * 6 + (Math.floor(x / 2) + Math.floor(y / 2)) % 2 * 4 + grain * .55), i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
  }
  return data;
}
export function fitCapePoint(point, surfaces) {
  let back = point[0];
  for (const surface of surfaces) for (let i = 0; i < surface.positions.length; i += 3) {
    if (Math.abs(surface.positions[i + 1] - point[1]) <= 2 && Math.abs(surface.positions[i + 2] - point[2]) <= 2.5) back = Math.min(back, surface.positions[i] - .8);
  }
  return [back, point[1], point[2]];
}
export function fitCapeGrid(surfaces, columns = COLUMNS, rows = ROWS) {
  let rest = Array.from({ length:(columns + 1) * (rows + 1) }, (_, i) => {
    const row = Math.floor(i / (columns + 1)) / rows;
    return fitCapePoint(capeShape(i % (columns + 1) / columns, row), surfaces);
  });
  // One smooth shoulder yoke, not a collection of individually displaced vertices.
  // Whole rows clear the outfit uniformly; the top edge stays straight across both shoulders.
  const shoulderRows = Math.ceil(rows * .22);
  for (let r = 0; r <= shoulderRows; r++) {
    const start = r * (columns + 1);
    const back = Math.min(...rest.slice(start, start + columns + 1).map(p => p[0])) - .45;
    for (let c = 0; c <= columns; c++) rest[start + c][0] = back;
  }
  // Broad clearance bends below the yoke retain belt clearance without sharp bumps.
  for (let pass = 0; pass < 8; pass++) rest = rest.map((point, i) => {
    const row = Math.floor(i / (columns + 1)), col = i % (columns + 1);
    if (row <= shoulderRows) return point;
    let back = point[0];
    for (const [r,c] of [[row-1,col],[row+1,col],[row,col-1],[row,col+1]]) if (r >= 0 && r <= rows && c >= 0 && c <= columns) back = Math.min(back, rest[r * (columns + 1) + c][0] + .24);
    return [back, point[1], point[2]];
  });
  return rest;
}
export function mountLoadoutCape(THREE, rig, style) {
  if (!style || style === 'none') return null;
  if (!CAPE_COLORS[style]) throw Error('Equipped cape is not available for preview');
  const geometry = new THREE.PlaneGeometry(1, 1, COLUMNS, ROWS), position = geometry.attributes.position;
  const weave = new THREE.DataTexture(clothWeaveData(), 64, 64); weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.repeat.set(6, 9); weave.magFilter = THREE.LinearFilter; weave.minFilter = THREE.LinearMipmapLinearFilter; weave.generateMipmaps = true; weave.needsUpdate = true;
  const material = new THREE.MeshPhysicalMaterial({ color: CAPE_COLORS[style], side: THREE.DoubleSide, roughness: style === 'gilded' ? .75 : 1, metalness: style === 'gilded' ? .15 : 0, map:weave, bumpMap:weave, bumpScale:.035, roughnessMap:weave, sheen:.5, sheenRoughness:1, sheenColor:new THREE.Color(CAPE_COLORS[style]).lerp(new THREE.Color('#ffffff'), .18) });
  if (['neon', 'ectoplasm', 'lava-lamp'].includes(style)) { material.emissive.set(CAPE_COLORS[style]); material.emissiveIntensity = .22; }
  const mesh = new THREE.Mesh(geometry, material); mesh.frustumCulled = false; rig.root.add(mesh);
  const spectrum = style === 'developer-spectrum' ? new Float32Array(position.count * 3) : null;
  const spectrumColor = spectrum ? new THREE.Color() : null;
  if (spectrum) { geometry.setAttribute('color', new THREE.BufferAttribute(spectrum, 3)); material.vertexColors = true; }
  const spine = new THREE.Matrix4(), point = new THREE.Vector3();
  const rest = fitCapeGrid(rig.capeBody.surfaces);
  const update = seconds => {
    rig.attachmentMatrix('j_spine4', spine);
    for (let i = 0; i < position.count; i++) {
      const row = Math.floor(i / (COLUMNS + 1)) / ROWS, column = i % (COLUMNS + 1) / COLUMNS, motion = capeDeformation(column,row,seconds);
      point.fromArray(rest[i]); point.x += motion[0]; point.y += motion[1]; point.z += motion[2];
      // A single upper-back attachment avoids neck/head motion rippling the seam.
      point.applyMatrix4(spine);
      position.setXYZ(i, point.x, point.y, point.z);
      if (spectrum) { spectrumColor.setHSL(spectrumHue(row, seconds), .8, .6); spectrumColor.toArray(spectrum, i * 3); }
    }
    position.needsUpdate = true; geometry.computeVertexNormals();
    if (spectrum) geometry.attributes.color.needsUpdate = true;
  };
  update(0);
  return { update, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); weave.dispose(); } };
}
