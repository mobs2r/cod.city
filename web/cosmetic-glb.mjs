// Static and bind-pose GLB reader for CC0 cosmetics. glTF is Y-up; the player
// rig is Z-up. Head pieces, charms and optional skins are fitted here.
// Project: Illicit / cod.city.

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function chunk(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw Error('Not a cosmetic GLB');
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + jsonLength)));
  const binAt = 20 + jsonLength;
  const binLength = view.getUint32(binAt, true);
  return { json, bin: data.subarray(binAt + 8, binAt + 8 + binLength) };
}

function accessor(json, bin, index) {
  const acc = json.accessors[index];
  const view = json.bufferViews[acc.bufferView ?? 0];
  const width = COMPONENTS[acc.type];
  if (!width || acc.sparse || view?.byteStride) throw Error('Unsupported cosmetic accessor');
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const count = acc.count * width;
  const dv = new DataView(bin.buffer, bin.byteOffset + start, Math.max(0, bin.byteLength - start));
  const out = new Float32Array(count);
  const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535, 5125: 4294967295 }[acc.componentType];
  for (let i = 0; i < count; i++) {
    let value;
    if (acc.componentType === 5126) value = dv.getFloat32(i * 4, true);
    else if (acc.componentType === 5123) value = dv.getUint16(i * 2, true);
    else if (acc.componentType === 5121) value = dv.getUint8(i);
    else if (acc.componentType === 5125) value = dv.getUint32(i * 4, true);
    else if (acc.componentType === 5122) value = dv.getInt16(i * 2, true);
    else throw Error('Unsupported cosmetic component');
    out[i] = acc.normalized && max ? value / max : value;
  }
  return { values: out, width, count: acc.count };
}

function mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return out;
}

function compose(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return Float32Array.of(
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  );
}

function localMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return Float32Array.from(node.matrix);
  return compose(node.translation, node.rotation, node.scale);
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function transformDirection(m, x, y, z) {
  const o = [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
  const length = Math.hypot(...o) || 1;
  return o.map(n => n / length);
}

function worldMatrices(json) {
  const parents = json.nodes.map(() => -1);
  json.nodes.forEach((node, index) => (node.children ?? []).forEach(child => { parents[child] = index; }));
  const worlds = json.nodes.map(() => null);
  const visit = index => {
    if (worlds[index]) return worlds[index];
    const local = localMatrix(json.nodes[index]);
    const parent = parents[index];
    worlds[index] = parent < 0 ? local : mul(visit(parent), local);
    return worlds[index];
  };
  json.nodes.forEach((_, index) => visit(index));
  return worlds;
}

function textureImageIndex(json, textureIndex) {
  const texture = json.textures?.[textureIndex];
  if (!texture) return null;
  if (Number.isInteger(texture.source)) return texture.source;
  const webp = texture.extensions?.EXT_texture_webp?.source;
  return Number.isInteger(webp) ? webp : null;
}

function imageBytes(json, bin, index) {
  const image = json.images?.[index];
  if (!image?.bufferView && image?.bufferView !== 0) return null;
  const view = json.bufferViews[image.bufferView];
  const start = view.byteOffset ?? 0;
  return { mime: image.mimeType || 'image/png', bytes: bin.slice(start, start + view.byteLength) };
}

function bakePrimitive(json, bin, worlds, primitive, nodeIndex) {
  const position = accessor(json, bin, primitive.attributes.POSITION);
  const normal = primitive.attributes.NORMAL != null ? accessor(json, bin, primitive.attributes.NORMAL) : null;
  const uv = primitive.attributes.TEXCOORD_0 != null ? accessor(json, bin, primitive.attributes.TEXCOORD_0) : null;
  const index = primitive.indices != null ? accessor(json, bin, primitive.indices) : null;
  const positions = new Float32Array(position.values);
  const normals = normal ? new Float32Array(normal.values) : new Float32Array(position.count * 3);
  const skin = json.skins?.[json.nodes[nodeIndex].skin];
  if (skin && primitive.attributes.JOINTS_0 != null && primitive.attributes.WEIGHTS_0 != null) {
    const joints = accessor(json, bin, primitive.attributes.JOINTS_0);
    const weights = accessor(json, bin, primitive.attributes.WEIGHTS_0);
    const ibm = accessor(json, bin, skin.inverseBindMatrices);
    const jointMatrices = skin.joints.map((joint, jointIndex) => mul(worlds[joint], ibm.values.subarray(jointIndex * 16, jointIndex * 16 + 16)));
    for (let v = 0; v < position.count; v++) {
      const p = [0, 0, 0], n = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const weight = weights.values[v * 4 + k];
        if (weight <= 0) continue;
        const matrix = jointMatrices[joints.values[v * 4 + k]];
        const point = transformPoint(matrix, position.values[v * 3], position.values[v * 3 + 1], position.values[v * 3 + 2]);
        const dir = normal ? transformDirection(matrix, normal.values[v * 3], normal.values[v * 3 + 1], normal.values[v * 3 + 2]) : [0, 1, 0];
        for (let a = 0; a < 3; a++) { p[a] += point[a] * weight; n[a] += dir[a] * weight; }
      }
      positions.set(p, v * 3);
      const length = Math.hypot(...n) || 1;
      normals.set(n.map(value => value / length), v * 3);
    }
  } else {
    const matrix = worlds[nodeIndex];
    for (let v = 0; v < position.count; v++) {
      positions.set(transformPoint(matrix, position.values[v * 3], position.values[v * 3 + 1], position.values[v * 3 + 2]), v * 3);
      if (normal) normals.set(transformDirection(matrix, normal.values[v * 3], normal.values[v * 3 + 1], normal.values[v * 3 + 2]), v * 3);
    }
  }
  const material = json.materials?.[primitive.material] ?? {};
  const pbr = material.pbrMetallicRoughness ?? {};
  const textureIndex = pbr.baseColorTexture ? textureImageIndex(json, pbr.baseColorTexture.index) : null;
  const texture = textureIndex === null ? null : imageBytes(json, bin, textureIndex);
  return {
    positions, normals, uvs: uv ? uv.values : null,
    indices: index ? Uint32Array.from(index.values) : null,
    color: pbr.baseColorFactor ?? [1, 1, 1, 1],
    roughness: pbr.roughnessFactor ?? 0.7,
    metalness: pbr.metallicFactor ?? 0,
    texture,
  };
}

export function cosmeticPrimitives(bytes) {
  const { json, bin } = chunk(bytes);
  const worlds = worldMatrices(json);
  const primitives = [];
  json.nodes.forEach((node, index) => {
    const mesh = json.meshes?.[node.mesh];
    if (!mesh) return;
    for (const primitive of mesh.primitives) primitives.push(bakePrimitive(json, bin, worlds, primitive, index));
  });
  if (!primitives.length) throw Error('Cosmetic GLB has no mesh');
  return primitives;
}

function boundsOf(primitives) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const primitive of primitives) for (let i = 0; i < primitive.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], primitive.positions[i + k]);
      max[k] = Math.max(max[k], primitive.positions[i + k]);
    }
  }
  return { min, max };
}

// Y-up source metres (or centimetres, when the mesh is huge) to the Z-up player.
export function fitCosmeticPrimitives(primitives, { place = 'crown' } = {}) {
  const source = boundsOf(primitives);
  const span = source.max.map((value, index) => value - source.min[index]);
  const maxDim = Math.max(...span);
  const unit = maxDim > 5 ? 0.39 : 39;
  const mapped = primitives.map(primitive => {
    const positions = new Float32Array(primitive.positions.length);
    const normals = new Float32Array(primitive.normals.length);
    for (let i = 0; i < primitive.positions.length; i += 3) {
      const x = primitive.positions[i] * unit;
      const y = primitive.positions[i + 1] * unit;
      const z = primitive.positions[i + 2] * unit;
      positions[i] = x;
      positions[i + 1] = -z;
      positions[i + 2] = y;
      const nx = primitive.normals[i], ny = primitive.normals[i + 1], nz = primitive.normals[i + 2];
      normals[i] = nx; normals[i + 1] = -nz; normals[i + 2] = ny;
    }
    return { ...primitive, positions, normals };
  });
  const box = boundsOf(mapped);
  const center = box.min.map((value, index) => (value + box.max[index]) / 2);
  const height = box.max[2] - box.min[2] || 1;
  let scale = 1, ox = -center[0], oy = -center[1], oz = 0;
  if (place === 'charm') { scale = 10 / height; ox *= scale; oy *= scale; oz = -center[2] * scale; }
  else if (place === 'skin') { scale = 68 / height; ox *= scale; oy *= scale; oz = -box.min[2] * scale; }
  else if (place === 'crown') oz = 8 - box.min[2];
  else if (place === 'scalp') oz = 6 - center[2];
  else if (place === 'ears') oz = 3 - center[2];
  else if (place === 'chin') { oz = -2 - center[2]; oy += -3; }
  else oz = -center[2];
  return mapped.map(primitive => {
    const positions = new Float32Array(primitive.positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = primitive.positions[i] * scale + ox;
      positions[i + 1] = primitive.positions[i + 1] * scale + oy;
      positions[i + 2] = primitive.positions[i + 2] * scale + oz;
    }
    return { ...primitive, positions };
  });
}

export function fittedCosmeticBox(primitives) {
  return boundsOf(primitives);
}

export async function cosmeticObject(THREE, bytes, { place = 'crown', tint = false } = {}, bitmapFrom = globalThis.createImageBitmap) {
  const primitives = fitCosmeticPrimitives(cosmeticPrimitives(bytes), { place });
  const group = new THREE.Group();
  group.name = 'cc0-cosmetic';
  const materials = [], textures = [];
  for (const primitive of primitives) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(primitive.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(primitive.normals, 3));
    if (primitive.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(primitive.uvs, 2));
    if (primitive.indices) geometry.setIndex(new THREE.BufferAttribute(primitive.indices, 1));
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color().fromArray(primitive.color),
      roughness: primitive.roughness, metalness: primitive.metalness, side: THREE.DoubleSide,
    });
    if (primitive.texture && bitmapFrom) {
      try {
        const bitmap = await bitmapFrom(new Blob([primitive.texture.bytes], { type: primitive.texture.mime }));
        const texture = new THREE.Texture(bitmap);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.flipY = false;
        texture.needsUpdate = true;
        material.map = texture;
        textures.push(texture);
      } catch { /* A missing bitmap still leaves the solid colour. */ }
    }
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  const setTint = hex => {
    if (!tint) return;
    const color = new THREE.Color(hex || '#b8b8b8');
    for (const material of materials) material.color.copy(color);
  };
  if (tint) setTint('#b8b8b8');
  return {
    object: group, setTint,
    dispose() {
      for (const mesh of group.children) mesh.geometry.dispose();
      materials.forEach(material => material.dispose());
      textures.forEach(texture => { texture.image?.close?.(); texture.dispose(); });
      group.removeFromParent();
    },
  };
}
