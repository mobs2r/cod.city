// Minimal reader for the static charm GLBs written by tools/build-cc0-cosmetics.mjs.
export function charmMesh(THREE, bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw Error('Not a charm mesh');
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + jsonLength)));
  const binAt = 20 + jsonLength;
  const binLength = view.getUint32(binAt, true);
  const bin = new DataView(data.buffer, data.byteOffset + binAt + 8, binLength);
  const primitive = json.meshes?.[0]?.primitives?.[0];
  if (!primitive?.attributes?.POSITION || primitive.indices == null) throw Error('Charm mesh is incomplete');
  const floats = index => {
    const accessor = json.accessors[index], bufferView = json.bufferViews[accessor.bufferView];
    const width = accessor.type === 'VEC3' ? 3 : accessor.type === 'VEC2' ? 2 : 0;
    if (accessor.componentType !== 5126 || !width) throw Error('Charm attribute is not float');
    const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const out = new Float32Array(accessor.count * width);
    for (let i = 0; i < out.length; i++) out[i] = bin.getFloat32(start + i * 4, true);
    return out;
  };
  const indexAccessor = json.accessors[primitive.indices];
  const indexView = json.bufferViews[indexAccessor.bufferView];
  if (indexAccessor.componentType !== 5123) throw Error('Charm indices are not uint16');
  const indexStart = (indexView.byteOffset ?? 0) + (indexAccessor.byteOffset ?? 0);
  const indices = new Uint16Array(indexAccessor.count);
  for (let i = 0; i < indices.length; i++) indices[i] = bin.getUint16(indexStart + i * 2, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(floats(primitive.attributes.POSITION), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(floats(primitive.attributes.NORMAL), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(floats(primitive.attributes.COLOR_0), 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .72, metalness: .08, side: THREE.DoubleSide });
  const object = new THREE.Mesh(geometry, material);
  object.frustumCulled = false;
  object.name = 'backpack-charm-mesh';
  return { object, dispose() { geometry.dispose(); material.dispose(); object.removeFromParent(); } };
}
