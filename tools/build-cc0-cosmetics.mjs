// Bake the attached CC0 packs into the files cod.city ships.
// Nothing is downloaded. Pass the uploads directory, or set CC0_UPLOADS.
// Records each source file and its sha256, writes a manifest beside the
// output, and keeps LICENSE-<Source>.txt with the pack.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateSync } from 'node:zlib';

const root = new URL('..', import.meta.url).pathname;
const uploads = process.argv[2] || process.env.CC0_UPLOADS || '/home/ubuntu/.cursor/projects/workspace/uploads';
const PROJECT = 'Illicit / cod.city';
const CC0 = `CC0 1.0 Universal

By marking the work with a CC0 public domain dedication, the creator is giving up their copyright and allowing reusers to distribute, remix, adapt, and build upon the material in any medium or format, even for commercial purposes.

Project: ${PROJECT}
`;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const findZip = prefix => {
  const name = readdirSync(uploads).find(entry => entry.startsWith(prefix) && entry.endsWith('.zip'));
  if (!name) throw Error('Missing upload ' + prefix);
  return join(uploads, name);
};
const unzip = (zip, entry) => execFileSync('unzip', ['-p', zip, entry], { maxBuffer: 64 * 1024 * 1024 });
const ensure = path => { mkdirSync(dirname(path), { recursive: true }); return path; };
const write = (path, bytes) => { ensure(path); writeFileSync(path, bytes); return bytes.length; };

function ffmpeg(args, input, maxBuffer = 16 * 1024 * 1024) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { input, maxBuffer });
  if (result.status !== 0) throw Error(result.stderr?.toString() || 'ffmpeg failed');
  return result.stdout;
}
const toWebp = png => ffmpeg(['-i', 'pipe:0', '-c:v', 'libwebp', '-quality', '80', '-f', 'webp', 'pipe:1'], png);
const raster = bytes => {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', 'pipe:0'], { input: bytes, maxBuffer: 8 * 1024 * 1024 });
  if (probe.status !== 0) throw Error('ffprobe failed');
  const [width, height] = probe.stdout.toString().trim().split('x').map(Number);
  const data = ffmpeg(['-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], bytes, width * height * 4 + 1024);
  if (data.length < width * height * 4) throw Error('Short raster');
  return { width, height, data };
};
const averageHex = bytes => {
  const { width, height, data } = raster(bytes);
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    const a = data[i + 3] / 255; if (a < .2) continue;
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  if (!n) n = 1;
  const hex = value => Math.max(0, Math.min(255, Math.round(value / n))).toString(16).padStart(2, '0');
  return '#' + hex(r) + hex(g) + hex(b);
};
const mixHex = (hex, toward, t) => {
  const parse = value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
  const a = parse(hex), b = parse(toward);
  return '#' + a.map((value, index) => Math.round(value + (b[index] - value) * t).toString(16).padStart(2, '0')).join('');
};

const mul = (a, b) => {
  const out = new Array(16).fill(0);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) out[column * 4 + row] = a[row] * b[column * 4] + a[4 + row] * b[column * 4 + 1] + a[8 + row] * b[column * 4 + 2] + a[12 + row] * b[column * 4 + 3];
  return out;
};
const compose = (t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) => {
  const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [(1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0, (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0, (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0, t[0], t[1], t[2], 1];
};
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const transformPoint = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
const transformDir = (m, p) => {
  const o = [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]];
  const length = Math.hypot(...o) || 1; return o.map(value => value / length);
};

function packGlb(jsonText, bin) {
  const json = Buffer.from(jsonText);
  const pad = length => (4 - length % 4) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(pad(json.length), 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc(pad(bin.length), 0)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonChunk.length, 12); out.writeUInt32LE(0x4e4f534a, 16); jsonChunk.copy(out, 20);
  const at = 20 + jsonChunk.length;
  out.writeUInt32LE(binChunk.length, at); out.writeUInt32LE(0x004e4942, at + 4); binChunk.copy(out, at + 8);
  return out;
}
function readGlb(data) {
  if (data.toString('ascii', 0, 4) !== 'glTF') throw Error('Not a GLB');
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString('utf8'));
  const binAt = 20 + jsonLength;
  const binLength = data.readUInt32LE(binAt);
  return { json, bin: data.subarray(binAt + 8, binAt + 8 + binLength) };
}
function readAccessor(json, bin, index) {
  const accessor = json.accessors[index];
  const view = json.bufferViews[accessor.bufferView];
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessor.type];
  const width = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType];
  if (!components || !width) throw Error('Unsupported accessor');
  const stride = view.byteStride || components * width;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const rows = [];
  for (let i = 0; i < accessor.count; i++) {
    const row = [];
    for (let component = 0; component < components; component++) {
      const offset = start + i * stride + component * width;
      if (accessor.componentType === 5126) row.push(bin.readFloatLE(offset));
      else if (accessor.componentType === 5123) row.push(bin.readUInt16LE(offset));
      else if (accessor.componentType === 5121) row.push(bin.readUInt8(offset));
      else if (accessor.componentType === 5125) row.push(bin.readUInt32LE(offset));
      else if (accessor.componentType === 5122) row.push(bin.readInt16LE(offset));
      else throw Error('Unsupported component');
    }
    rows.push(row);
  }
  return rows;
}
function nodeWorlds(json) {
  const nodes = json.nodes ?? [], parent = nodes.map(() => -1);
  nodes.forEach((node, index) => (node.children ?? []).forEach(child => { parent[child] = index; }));
  const world = nodes.map(() => null);
  const visit = (index, above) => {
    const local = nodes[index].matrix ?? compose(nodes[index].translation, nodes[index].rotation, nodes[index].scale);
    world[index] = mul(above, local);
    for (const child of nodes[index].children ?? []) visit(child, world[index]);
  };
  nodes.forEach((_, index) => { if (parent[index] < 0) visit(index, IDENTITY); });
  return world;
}
function imageOf(json, bin, images, index) {
  const image = json.images?.[index];
  if (!image) return null;
  if (image.bufferView != null) {
    const view = json.bufferViews[image.bufferView];
    const bytes = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    return raster(Buffer.from(bytes));
  }
  return images.get(image.uri) ?? null;
}
function sample(image, u, v) {
  const x = Math.max(0, Math.min(image.width - 1, Math.floor(((u % 1) + 1) % 1 * image.width)));
  const y = Math.max(0, Math.min(image.height - 1, Math.floor(((v % 1) + 1) % 1 * image.height)));
  const offset = (y * image.width + x) * 4;
  return [image.data[offset] / 255, image.data[offset + 1] / 255, image.data[offset + 2] / 255];
}

function bakeMesh(data, { images = new Map(), targetHeight = 10, targetVertices = 700 } = {}) {
  const { json, bin } = readGlb(data);
  const world = nodeWorlds(json);
  const positions = [], normals = [], colors = [], indices = [];
  const pushVertex = (position, normal, color) => { positions.push(...position); normals.push(...normal); colors.push(...color); return positions.length / 3 - 1; };
  for (const [nodeIndex, node] of (json.nodes ?? []).entries()) {
    if (node.mesh == null) continue;
    const mesh = json.meshes[node.mesh];
    let jointMatrices = null;
    if (node.skin != null) {
      const skin = json.skins[node.skin];
      const inverse = skin.inverseBindMatrices != null ? readAccessor(json, bin, skin.inverseBindMatrices) : skin.joints.map(() => IDENTITY);
      jointMatrices = skin.joints.map((joint, index) => mul(world[joint], inverse[index]));
    }
    for (const primitive of mesh.primitives ?? []) {
      if ((primitive.mode ?? 4) !== 4) continue;
      const position = readAccessor(json, bin, primitive.attributes.POSITION);
      const normal = primitive.attributes.NORMAL != null ? readAccessor(json, bin, primitive.attributes.NORMAL) : position.map(() => [0, 1, 0]);
      const texcoord = primitive.attributes.TEXCOORD_0 != null ? readAccessor(json, bin, primitive.attributes.TEXCOORD_0) : null;
      const material = json.materials?.[primitive.material ?? 0]?.pbrMetallicRoughness ?? {};
      const factor = material.baseColorFactor ?? [1, 1, 1, 1];
      const texture = material.baseColorTexture ? imageOf(json, bin, images, json.textures[material.baseColorTexture.index].source) : null;
      const joints = primitive.attributes.JOINTS_0 != null ? readAccessor(json, bin, primitive.attributes.JOINTS_0) : null;
      const weights = primitive.attributes.WEIGHTS_0 != null ? readAccessor(json, bin, primitive.attributes.WEIGHTS_0) : null;
      const sourceIndices = primitive.indices != null ? readAccessor(json, bin, primitive.indices).map(row => row[0]) : position.map((_, index) => index);
      const map = new Map();
      const place = index => {
        if (map.has(index)) return map.get(index);
        let point = position[index], direction = normal[index];
        if (jointMatrices && joints && weights) {
          const next = [0, 0, 0], turned = [0, 0, 0];
          let sum = 0;
          for (let influence = 0; influence < joints[index].length; influence++) {
            const weight = weights[index][influence]; if (weight <= 0) continue;
            const matrix = jointMatrices[joints[index][influence]] ?? IDENTITY;
            const moved = transformPoint(matrix, point), spun = transformDir(matrix, direction);
            for (let axis = 0; axis < 3; axis++) { next[axis] += moved[axis] * weight; turned[axis] += spun[axis] * weight; }
            sum += weight;
          }
          if (sum > 0) { point = next.map(value => value / sum); direction = turned; }
        } else { point = transformPoint(world[nodeIndex], point); direction = transformDir(world[nodeIndex], direction); }
        const uv = texcoord?.[index] ?? [0, 0];
        const sampled = texture ? sample(texture, uv[0], uv[1]) : [1, 1, 1];
        const color = sampled.map((value, channel) => value * factor[channel]);
        const id = pushVertex(point, direction, color);
        map.set(index, id); return id;
      };
      for (let triangle = 0; triangle < sourceIndices.length; triangle += 3) indices.push(place(sourceIndices[triangle]), place(sourceIndices[triangle + 1]), place(sourceIndices[triangle + 2]));
    }
  }
  if (!indices.length) throw Error('Mesh has no triangles');
  orientUp(positions, normals);
  fitHeight(positions, targetHeight);
  const reduced = decimate(positions, colors, indices, targetVertices);
  const faced = faceNormals(reduced.positions, reduced.indices);
  return writeCharmGlb(reduced.positions, faced, reduced.colors, reduced.indices);
}

function orientUp(positions, normals) {
  const size = bounds(positions).size;
  if (size[1] <= size[2] * 1.15) return;
  for (let index = 0; index < positions.length; index += 3) {
    const y = positions[index + 1], z = positions[index + 2];
    positions[index + 1] = -z; positions[index + 2] = y;
    const ny = normals[index + 1], nz = normals[index + 2];
    normals[index + 1] = -nz; normals[index + 2] = ny;
  }
}
function bounds(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) for (let axis = 0; axis < 3; axis++) {
    min[axis] = Math.min(min[axis], positions[index + axis]); max[axis] = Math.max(max[axis], positions[index + axis]);
  }
  return { min, max, size: min.map((value, axis) => max[axis] - value) };
}
function fitHeight(positions, height) {
  const box = bounds(positions);
  const scale = height / Math.max(box.size[2], 1e-4);
  const center = box.min.map((value, axis) => (value + box.max[axis]) / 2);
  for (let index = 0; index < positions.length; index += 3) for (let axis = 0; axis < 3; axis++) positions[index + axis] = (positions[index + axis] - center[axis]) * scale;
}
function faceNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const [a, b, c] = [indices[triangle], indices[triangle + 1], indices[triangle + 2]];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const ux = positions[b * 3] - ax, uy = positions[b * 3 + 1] - ay, uz = positions[b * 3 + 2] - az;
    const vx = positions[c * 3] - ax, vy = positions[c * 3 + 1] - ay, vz = positions[c * 3 + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const vertex of [a, b, c]) { normals[vertex * 3] += nx; normals[vertex * 3 + 1] += ny; normals[vertex * 3 + 2] += nz; }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const length = Math.hypot(normals[index], normals[index + 1], normals[index + 2]) || 1;
    normals[index] /= length; normals[index + 1] /= length; normals[index + 2] /= length;
  }
  return normals;
}
function decimate(positions, colors, indices, targetVertices) {
  const count = positions.length / 3;
  if (count <= targetVertices) return { positions: Float32Array.from(positions), colors: Float32Array.from(colors), indices: Uint32Array.from(indices) };
  const box = bounds(positions);
  const cells = Math.max(10, Math.round(Math.cbrt(targetVertices * 2.4)));
  const step = Math.max(...box.size, 1e-4) / cells;
  const buckets = new Map(), remap = new Int32Array(count);
  const acc = [];
  for (let vertex = 0; vertex < count; vertex++) {
    const key = [0, 1, 2].map(axis => Math.round((positions[vertex * 3 + axis] - box.min[axis]) / step)).join(',');
    let id = buckets.get(key);
    if (id == null) { id = acc.length; buckets.set(key, id); acc.push([0, 0, 0, 0, 0, 0, 0]); }
    remap[vertex] = id;
    const row = acc[id];
    for (let axis = 0; axis < 3; axis++) { row[axis] += positions[vertex * 3 + axis]; row[3 + axis] += colors[vertex * 3 + axis]; }
    row[6]++;
  }
  const nextPositions = new Float32Array(acc.length * 3), nextColors = new Float32Array(acc.length * 3);
  acc.forEach((row, id) => { for (let axis = 0; axis < 3; axis++) { nextPositions[id * 3 + axis] = row[axis] / row[6]; nextColors[id * 3 + axis] = row[3 + axis] / row[6]; } });
  const nextIndices = [];
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = remap[indices[triangle]], b = remap[indices[triangle + 1]], c = remap[indices[triangle + 2]];
    if (a !== b && b !== c && c !== a) nextIndices.push(a, b, c);
  }
  return { positions: nextPositions, colors: nextColors, indices: Uint32Array.from(nextIndices) };
}
function writeCharmGlb(positions, normals, colors, indices) {
  const used = new Uint8Array(positions.length / 3);
  for (const index of indices) used[index] = 1;
  const map = new Int32Array(used.length); let count = 0;
  for (let vertex = 0; vertex < used.length; vertex++) if (used[vertex]) map[vertex] = count++;
  const compact = (source, width) => { const out = new Float32Array(count * width); for (let vertex = 0; vertex < used.length; vertex++) if (used[vertex]) out.set(source.subarray(vertex * width, vertex * width + width), map[vertex] * width); return out; };
  const position = compact(positions, 3), normal = compact(normals, 3), color = compact(colors, 3);
  const index = Uint16Array.from(indices, value => map[value]);
  if (count > 65535) throw Error('Charm still too dense');
  const chunks = [position, normal, color, index];
  let bytes = 0; const views = chunks.map(array => { const offset = bytes; bytes += array.byteLength + (4 - array.byteLength % 4) % 4; return { offset, length: array.byteLength }; });
  const bin = Buffer.alloc(bytes);
  chunks.forEach((array, view) => Buffer.from(array.buffer, array.byteOffset, array.byteLength).copy(bin, views[view].offset));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let vertex = 0; vertex < count; vertex++) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], position[vertex * 3 + axis]); max[axis] = Math.max(max[axis], position[vertex * 3 + axis]); }
  const json = {
    asset: { version: '2.0', generator: PROJECT },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'charm' }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: .08, roughnessFactor: .72 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 3, componentType: 5123, count: index.length, type: 'SCALAR' },
    ],
    bufferViews: views.map(view => ({ buffer: 0, byteOffset: view.offset, byteLength: view.length })),
    buffers: [{ byteLength: bytes }],
  };
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonPad = Buffer.alloc((4 - jsonBytes.length % 4) % 4, 0x20);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  const chunk = (type, payload) => { const head = Buffer.alloc(8); head.writeUInt32LE(payload.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, payload]); };
  const body = Buffer.concat([chunk(0x4e4f534a, Buffer.concat([jsonBytes, jsonPad])), chunk(0x004e4942, bin)]);
  header.writeUInt32LE(12 + body.length, 8);
  return { glb: Buffer.concat([header, body]), vertices: count, triangles: index.length / 3 };
}

function decodePng(bytes) {
  let offset = 8, width = 0, height = 0, depth = 0, color = 0, inflate = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8), data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; color = data[9]; }
    else if (type === 'IDAT') inflate.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (depth !== 8 || ![0, 2, 4, 6].includes(color)) throw Error('Unsupported PNG');
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[color];
  const raw = inflateSync(Buffer.concat(inflate));
  const stride = width * channels, out = Buffer.alloc(width * height * 4);
  let source = 0, previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[source++], row = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0, up = previous[x], both = x >= channels ? previous[x - channels] : 0, value = raw[source++];
      if (filter === 1) row[x] = value + left;
      else if (filter === 2) row[x] = value + up;
      else if (filter === 3) row[x] = value + ((left + up) >> 1);
      else if (filter === 4) {
        const estimate = left + up - both, pa = Math.abs(estimate - left), pb = Math.abs(estimate - up), pc = Math.abs(estimate - both);
        row[x] = value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : both);
      } else row[x] = value;
    }
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x, at = x * channels;
      const r = color === 0 || color === 4 ? row[at] : row[at];
      const g = color === 0 || color === 4 ? row[at] : row[at + 1];
      const b = color === 0 || color === 4 ? row[at] : row[at + 2];
      const a = color === 4 ? row[at + 1] : color === 6 ? row[at + 3] : 255;
      out[pixel * 4] = r; out[pixel * 4 + 1] = g; out[pixel * 4 + 2] = b; out[pixel * 4 + 3] = a;
    }
    previous = row;
  }
  return { width, height, data: out };
}

function iconPaths(bytes) {
  const { width, height, data } = decodePng(bytes);
  const on = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] > 24;
  const outgoing = new Map();
  const add = (ax, ay, bx, by) => { const key = ax + ',' + ay; if (!outgoing.has(key)) outgoing.set(key, []); outgoing.get(key).push(bx + ',' + by); };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (on(x, y)) {
    if (!on(x, y - 1)) add(x + 1, y, x, y);
    if (!on(x, y + 1)) add(x, y + 1, x + 1, y + 1);
    if (!on(x - 1, y)) add(x, y, x, y + 1);
    if (!on(x + 1, y)) add(x + 1, y + 1, x + 1, y);
  }
  const used = new Set(), loops = [];
  for (const start of outgoing.keys()) {
    let cursor = start, guard = 0;
    const loop = [];
    while (cursor && outgoing.get(cursor)?.length && guard++ < outgoing.size + 4) {
      const edge = cursor + '>' + outgoing.get(cursor)[0];
      if (used.has(edge)) break;
      used.add(edge);
      const [x, y] = cursor.split(',').map(Number);
      loop.push([x, y]);
      cursor = outgoing.get(cursor).shift();
      if (cursor === start) break;
    }
    if (loop.length >= 4) loops.push(rdp(loop, .85));
  }
  const format = value => (Math.round(value * 1000) / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return loops.map(loop => 'M' + loop.map(([x, y]) => format(x / width - .5) + ' ' + format(y / height - .5)).join('L') + 'Z').join('');
}
function rdp(points, epsilon) {
  if (points.length < 4) return points;
  let far = 0, index = 0;
  const [ax, ay] = points[0], [bx, by] = points[points.length - 1];
  const length = Math.hypot(bx - ax, by - ay) || 1;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = Math.abs((by - ay) * points[i][0] - (bx - ax) * points[i][1] + bx * ay - by * ax) / length;
    if (distance > far) { far = distance; index = i; }
  }
  if (far <= epsilon) return [points[0], points[points.length - 1]];
  return [...rdp(points.slice(0, index + 1), epsilon).slice(0, -1), ...rdp(points.slice(index), epsilon)];
}
const labelOf = name => name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2').replace(/^./, char => char.toUpperCase());

const FINISHES = [
  ['city-rust-belt', 'Rust Belt', 'Rust004', 'ambientCG', 'https://ambientcg.com/view?id=Rust004', 3.4],
  ['city-plate-steel', 'Plate Steel', 'MetalPlates006', 'ambientCG', 'https://ambientcg.com/view?id=MetalPlates006', 4],
  ['city-mill-metal', 'Mill Metal', 'Metal032', 'ambientCG', 'https://ambientcg.com/view?id=Metal032', 5],
  ['city-old-leather', 'Old Leather', 'Leather037', 'ambientCG', 'https://ambientcg.com/view?id=Leather037', 4],
  ['city-canvas', 'Canvas', 'Fabric026', 'ambientCG', 'https://ambientcg.com/view?id=Fabric026', 4.6],
  ['city-barn-floor', 'Barn Floor', 'WoodFloor041', 'ambientCG', 'https://ambientcg.com/view?id=WoodFloor041', 3.2],
  ['city-battered', 'Battered', 'battered-metal-01', 'cgbookcase', 'https://www.cgbookcase.com/textures/battered-metal-01', 3.6],
  ['city-scrap-panel', 'Scrap Panel', 'rusty-metal-panel-01', 'cgbookcase', 'https://www.cgbookcase.com/textures/rusty-metal-panel-01', 3.2],
  ['city-harbor-rust', 'Harbor Rust', 'rusty_metal_02', 'polyhaven', 'https://polyhaven.com/a/rusty_metal_02', 3.2],
];
const METAL = { Leather037: .04, Fabric026: 0, WoodFloor041: .02, rusty_metal_02: .55 };
const ICONS = ['star', 'trophy', 'medal1', 'medal2', 'target', 'cross', 'gear', 'home', 'locked', 'unlocked', 'warning', 'wrench', 'checkmark', 'power', 'exclamation', 'question', 'information', 'gamepad', 'joystick', 'musicOn', 'audioOn', 'video', 'film', 'leaderboardsSimple', 'leaderboardsComplex', 'multiplayer', 'singleplayer', 'massiveMultiplayer', 'share1', 'share2', 'cart', 'basket', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight', 'plus', 'minus', 'up', 'down', 'signal3', 'pause', 'stop', 'mouse', 'phone', 'door', 'open', 'save', 'joystickUp', 'joystickLeft', 'joystickRight', 'larger', 'smaller', 'trashcan', 'return', 'next', 'previous', 'contrast', 'zoomIn', 'menuGrid'];
const POLY = [
  ['grave-wisp', 'Grave Wisp', 'ghost-TX8r9WBXpe.glb', 'd1e2268fe9621583ff879d6e6e3ace80b0a6a2373ec0139a8139c88fe6e4d942', 'https://poly.pizza/m/TX8r9WBXpe', 12, 520],
  ['plot-stone', 'Plot Stone', 'gravestone-znGrV0V80y.glb', '6eb0be0e71d3823796e1c5da3a21c90dc6dcf2af3a0df4a75f283313e6cb08dd', 'https://poly.pizza/m/znGrV0V80y', 10, 400],
  ['pine-box', 'Pine Box', 'coffin-ySERERWPgE.glb', 'c41600115ead356f5e303f1d9111c56f069324a66081f4fdff569762fd3db59d', 'https://poly.pizza/m/ySERERWPgE', 8, 480],
  ['night-lantern', 'Night Lantern', 'lantern-CtHBJ1ufeW.glb', '24ee9e4b9e280023cbbaf9ff6284e7ba51a07753f8d5ec8690ecc61dd156981d', 'https://poly.pizza/m/CtHBJ1ufeW', 9, 400],
  ['bag-of-bones', 'Bag of Bones', 'skeleton-wODZYCgX5Z.glb', 'ccdc14bb5ebe996fff407081af7f13466e874c14498a6281a775382c5e55cc59', 'https://poly.pizza/m/wODZYCgX5Z', 13, 560],
];
const GRAVE = [
  ['carved-pumpkin', 'Carved Pumpkin', 'pumpkin-carved.glb', 9, 500],
  ['cross-stone', 'Cross Stone', 'gravestone-cross.glb', 11, 400],
  ['candle-lantern', 'Candle Lantern', 'lantern-candle.glb', 9, 400],
  ['vigil-candle', 'Vigil Candle', 'candle.glb', 7, 200],
  ['wayside-cross', 'Wayside Cross', 'cross.glb', 11, 300],
  ['gravedigger', 'Gravedigger', 'shovel.glb', 12, 300],
];
const GLYPHS = [
  ['xbox', 'a', 'Xbox Series/Default/xbox_button_color_a.png'],
  ['xbox', 'b', 'Xbox Series/Default/xbox_button_color_b.png'],
  ['xbox', 'plus', 'Xbox Series/Default/xbox_button_menu.png'],
  ['xbox', 'minus', 'Xbox Series/Default/xbox_button_view.png'],
  ['playstation', 'a', 'PlayStation Series/Default/playstation_button_color_cross.png'],
  ['playstation', 'b', 'PlayStation Series/Default/playstation_button_color_circle.png'],
  ['playstation', 'plus', 'PlayStation Series/Default/playstation5_button_options.png'],
  ['playstation', 'minus', 'PlayStation Series/Default/playstation5_button_create.png'],
  ['playstation4', 'plus', 'PlayStation Series/Default/playstation4_button_options.png'],
  ['playstation4', 'minus', 'PlayStation Series/Default/playstation4_button_share.png'],
  ['switch', 'a', 'Nintendo Switch/Default/switch_button_b.png'],
  ['switch', 'b', 'Nintendo Switch/Default/switch_button_a.png'],
  ['switch', 'plus', 'Nintendo Switch/Default/switch_button_plus.png'],
  ['switch', 'minus', 'Nintendo Switch/Default/switch_button_minus.png'],
  ['keyboard', 'a', 'Keyboard & Mouse/Default/keyboard_enter.png'],
  ['keyboard', 'b', 'Keyboard & Mouse/Default/keyboard_escape.png'],
  ['keyboard', 'plus', 'Keyboard & Mouse/Default/keyboard_plus.png'],
  ['keyboard', 'minus', 'Keyboard & Mouse/Default/keyboard_minus.png'],
];

const textureZip = findZip('textures-512'), promptZip = findZip('kenney_input-prompts'), iconZip = findZip('kenney_game-icons'), crossZip = findZip('kenney_crosshair-pack'), graveZip = findZip('kenney_graveyard-kit'), polyZip = findZip('polypizza-halloween');
const staging = JSON.parse(unzip(textureZip, 'textures-staging.json').toString('utf8'));
const textureFiles = [];
const finishes = [];
for (const [id, name, set, library, source, tiling] of FINISHES) {
  const maps = {};
  for (const role of ['color', 'normal', 'roughness', 'metalness']) {
    const listed = staging.files.find(file => file.file === `${set}_${role}.webp`);
    if (!listed) continue;
    const bytes = unzip(textureZip, 'textures/' + listed.file);
    const route = '/web/finishes/maps/' + listed.file;
    write(join(root, 'web/finishes/maps', listed.file), bytes);
    const record = { role, file: listed.file, route, sha256: sha256(bytes), bytes: bytes.length, from: listed.from };
    maps[role] = record; textureFiles.push({ ...record, license: 'CC0-1.0', source, library, set });
  }
  const color = maps.color; if (!color) throw Error('Missing color map ' + set);
  const fallback = averageHex(unzip(textureZip, 'textures/' + color.file));
  finishes.push({ id, name, set, library, source, tiling, fallback, palette: [mixHex(fallback, '#000000', .45), fallback, mixHex(fallback, '#ffffff', .45)], metalness: METAL[set] ?? null, maps });
}
const textureManifest = { schema: 1, license: 'CC0-1.0', project: PROJECT, generator: 'tools/build-cc0-cosmetics.mjs', archive: { file: textureZip.split('/').pop(), sha256: sha256(readFileSync(textureZip)) }, stagingSources: staging.sources, files: textureFiles };
write(join(root, 'web/finishes/manifest.json'), Buffer.from(JSON.stringify(textureManifest, null, 2) + '\n'));
write(join(root, 'web/finishes/catalog.mjs'), Buffer.from(`// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: ${PROJECT}.\nexport const TEXTURE_FINISHES = ${JSON.stringify(finishes, null, 2)};\n`));
write(join(root, 'web/finishes/LICENSE-ambientCG.txt'), Buffer.from(CC0 + 'Source: https://ambientcg.com\nCredit: ambientCG, CC0.\nSets: Rust004, Metal032, MetalPlates006, Leather037, Fabric026, WoodFloor041.\n'));
write(join(root, 'web/finishes/LICENSE-cgbookcase.txt'), Buffer.from(CC0 + 'Source: https://www.cgbookcase.com\nCredit: cgbookcase, CC0.\nSets: battered-metal-01, rusty-metal-panel-01.\n'));
write(join(root, 'web/finishes/LICENSE-PolyHaven.txt'), Buffer.from(CC0 + 'Source: https://polyhaven.com/a/rusty_metal_02\nCredit: Poly Haven, CC0. Set: rusty_metal_02.\n'));

const kenneyLicense = (zip, source) => {
  let text = '';
  for (const entry of ['License.txt', 'license.txt']) { try { text = unzip(zip, entry).toString('utf8'); break; } catch {} }
  if (!text) throw Error('Kenney license missing in ' + source);
  return CC0 + 'Credit: Kenney (https://kenney.nl), CC0.\nSource pack: ' + source + '\n\n' + text + '\n';
};
const zipEntry = (zip, pattern) => {
  const list = execFileSync('unzip', ['-Z1', zip], { maxBuffer: 8 * 1024 * 1024 }).toString('utf8').split('\n').map(line => line.trim()).filter(Boolean);
  const entry = list.find(line => pattern.test(line));
  if (!entry) throw Error('Missing ' + pattern + ' in ' + zip);
  return entry;
};
const charmFiles = [], charms = [];
const colormap = raster(unzip(graveZip, 'Models/GLB format/Textures/colormap.png'));
const graveImages = new Map([['Textures/colormap.png', colormap]]);
for (const [id, name, file, height, verts] of GRAVE) {
  const sourceBytes = unzip(graveZip, 'Models/GLB format/' + file);
  const baked = bakeMesh(sourceBytes, { images: graveImages, targetHeight: height, targetVertices: verts });
  const shipped = id + '.glb';
  write(join(root, 'web/cosmetics/halloween', shipped), baked.glb);
  const record = { id, name, file: shipped, route: '/web/cosmetics/halloween/' + shipped, sha256: sha256(baked.glb), bytes: baked.glb.length, vertices: baked.vertices, triangles: baked.triangles, source: 'https://kenney.nl/assets/graveyard-kit', sourceFile: file, sourceSha256: sha256(sourceBytes), license: 'CC0-1.0', credit: 'Kenney' };
  charms.push(record); charmFiles.push(record);
}
const polySources = [];
for (const [id, name, file, expect, url, height, verts] of POLY) {
  const sourceBytes = unzip(polyZip, file);
  const digest = sha256(sourceBytes);
  if (digest !== expect) throw Error('Poly Pizza hash mismatch ' + file);
  const baked = bakeMesh(sourceBytes, { targetHeight: height, targetVertices: verts });
  const shipped = id + '.glb';
  write(join(root, 'web/cosmetics/halloween', shipped), baked.glb);
  const record = { id, name, file: shipped, route: '/web/cosmetics/halloween/' + shipped, sha256: sha256(baked.glb), bytes: baked.glb.length, vertices: baked.vertices, triangles: baked.triangles, source: url, sourceFile: file, sourceSha256: digest, license: 'CC0-1.0', credit: 'Poly Pizza' };
  charms.push(record); charmFiles.push(record); polySources.push({ file, sha256: digest, url });
}
const KAY_EXPECT = {
  KayKit_HalloweenBits: 'a55598dab64af822c5819aa71b326fcba7448e52a6c2bcc13667168b69be1aa4',
  KayKit_Skeletons: '21fbad59ee6cc1d7bed12d0e425acab8ebe564b8620bbc1d017aedb29dd8a3d2',
};
const bitsZip = findZip('KayKit_HalloweenBits'), skelZip = findZip('KayKit_Skeletons');
for (const [prefix, expect] of Object.entries(KAY_EXPECT)) {
  const file = (prefix === 'KayKit_HalloweenBits' ? bitsZip : skelZip);
  const digest = sha256(readFileSync(file));
  if (digest !== expect) throw Error(prefix + ' hash mismatch');
}
const bitsLicense = unzip(bitsZip, zipEntry(bitsZip, /(^|\/)License\.txt$/i)).toString('utf8');
const skelLicense = unzip(skelZip, zipEntry(skelZip, /(^|\/)License\.txt$/i)).toString('utf8');
if (!/creative commons zero, cc0/i.test(bitsLicense) || !/creativecommons\.org\/publicdomain\/zero\/1\.0/i.test(bitsLicense)) throw Error('Halloween Bits licence is not CC0');
if (!/creative commons zero, cc0/i.test(skelLicense) || !/creativecommons\.org\/publicdomain\/zero\/1\.0/i.test(skelLicense)) throw Error('Skeletons licence is not CC0');
const bitsTextureName = 'halloweenbits_texture.png';
const bitsTexture = raster(unzip(bitsZip, zipEntry(bitsZip, new RegExp('Assets/gltf/' + bitsTextureName + '$'))));
const bitsImages = new Map([[bitsTextureName, bitsTexture]]);
const skelTextureName = 'skeleton_texture.png';
const skelTexture = raster(unzip(skelZip, zipEntry(skelZip, new RegExp('assets/gltf/' + skelTextureName + '$'))));
const KAY_BITS = [
  ['kay-bone', 'Bone', 'bone_A', 7, 180],
  ['kay-candle', 'Stub Candle', 'candle', 6, 140],
  ['kay-candles', 'Candle Cluster', 'candle_triple', 8, 260],
  ['kay-jack', "Jack-o'-Lantern", 'pumpkin_orange_jackolantern', 8, 260],
  ['kay-pumpkin', 'Little Pumpkin', 'pumpkin_orange_small', 6, 200],
  ['kay-skull', 'Skull', 'skull', 8, 280],
  ['kay-skull-candle', 'Skull Candle', 'skull_candle', 9, 340],
  ['kay-ribs', 'Ribcage', 'ribcage', 8, 380],
];
const kaySources = [];
for (const [id, name, stem, height, verts] of KAY_BITS) {
  const gltfEntry = zipEntry(bitsZip, new RegExp('Assets/gltf/' + stem + '\\.gltf$'));
  const binEntry = zipEntry(bitsZip, new RegExp('Assets/gltf/' + stem + '\\.bin$'));
  const gltf = unzip(bitsZip, gltfEntry), bin = unzip(bitsZip, binEntry);
  const baked = bakeMesh(packGlb(gltf, bin), { images: bitsImages, targetHeight: height, targetVertices: verts });
  const shipped = id + '.glb';
  write(join(root, 'web/cosmetics/halloween', shipped), baked.glb);
  const record = { id, name, file: shipped, route: '/web/cosmetics/halloween/' + shipped, sha256: sha256(baked.glb), bytes: baked.glb.length, vertices: baked.vertices, triangles: baked.triangles, source: 'https://www.kaylousberg.com', sourceFile: gltfEntry, sourceSha256: sha256(gltf), sourceBin: binEntry, sourceBinSha256: sha256(bin), license: 'CC0-1.0', credit: 'KayKit' };
  charms.push(record); charmFiles.push(record); kaySources.push(record);
}
const arrowGltf = unzip(skelZip, zipEntry(skelZip, /assets\/gltf\/Skeleton_Arrow\.gltf$/));
const arrowBin = unzip(skelZip, zipEntry(skelZip, /assets\/gltf\/Skeleton_Arrow\.bin$/));
const arrowBaked = bakeMesh(packGlb(arrowGltf, arrowBin), { images: new Map([[skelTextureName, skelTexture]]), targetHeight: 8, targetVertices: 160 });
write(join(root, 'web/cosmetics/halloween/kay-arrow.glb'), arrowBaked.glb);
const arrowRecord = { id: 'kay-arrow', name: 'Bone Arrow', file: 'kay-arrow.glb', route: '/web/cosmetics/halloween/kay-arrow.glb', sha256: sha256(arrowBaked.glb), bytes: arrowBaked.glb.length, vertices: arrowBaked.vertices, triangles: arrowBaked.triangles, source: 'https://www.kaylousberg.com', sourceFile: zipEntry(skelZip, /assets\/gltf\/Skeleton_Arrow\.gltf$/), sourceSha256: sha256(arrowGltf), sourceBinSha256: sha256(arrowBin), license: 'CC0-1.0', credit: 'KayKit' };
charms.push(arrowRecord); charmFiles.push(arrowRecord); kaySources.push(arrowRecord);
const minionEntry = zipEntry(skelZip, /characters\/gltf\/Skeleton_Minion\.glb$/);
const minionBytes = unzip(skelZip, minionEntry);
const minionBaked = bakeMesh(minionBytes, { targetHeight: 12, targetVertices: 420 });
write(join(root, 'web/cosmetics/halloween/kay-minion.glb'), minionBaked.glb);
const minionRecord = { id: 'kay-minion', name: 'Pocket Minion', file: 'kay-minion.glb', route: '/web/cosmetics/halloween/kay-minion.glb', sha256: sha256(minionBaked.glb), bytes: minionBaked.glb.length, vertices: minionBaked.vertices, triangles: minionBaked.triangles, source: 'https://www.kaylousberg.com', sourceFile: minionEntry, sourceSha256: sha256(minionBytes), license: 'CC0-1.0', credit: 'KayKit' };
charms.push(minionRecord); charmFiles.push(minionRecord); kaySources.push(minionRecord);
const pumpkin = toWebp(unzip(graveZip, 'Previews/pumpkin-carved.png'));
write(join(root, 'web/cosmetics/halloween/pumpkin-mark.webp'), pumpkin);
const pumpkinRecord = { file: 'pumpkin-mark.webp', route: '/web/cosmetics/halloween/pumpkin-mark.webp', sha256: sha256(pumpkin), bytes: pumpkin.length, source: 'https://kenney.nl/assets/graveyard-kit', sourceFile: 'Previews/pumpkin-carved.png', license: 'CC0-1.0', credit: 'Kenney', role: 'channel-mark' };
charmFiles.push(pumpkinRecord);
const charmManifest = { schema: 1, license: 'CC0-1.0', project: PROJECT, archives: [{ file: graveZip.split('/').pop(), sha256: sha256(readFileSync(graveZip)) }, { file: polyZip.split('/').pop(), sha256: sha256(readFileSync(polyZip)) }, { file: bitsZip.split('/').pop(), sha256: KAY_EXPECT.KayKit_HalloweenBits, pack: 'KayKit Halloween Bits 1.0', credit: 'KayKit' }, { file: skelZip.split('/').pop(), sha256: KAY_EXPECT.KayKit_Skeletons, pack: 'KayKit Skeletons 1.1', credit: 'KayKit' }], polyPizza: polySources, kaykit: kaySources.map(item => ({ id: item.id, sourceFile: item.sourceFile, sourceSha256: item.sourceSha256 })), files: charmFiles };
write(join(root, 'web/cosmetics/halloween/manifest.json'), Buffer.from(JSON.stringify(charmManifest, null, 2) + '\n'));
write(join(root, 'web/cosmetics/halloween/catalog.mjs'), Buffer.from(`// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: ${PROJECT}.\nexport const HALLOWEEN_CHARMS = ${JSON.stringify(charms, null, 2)};\nexport const HALLOWEEN_MARK = ${JSON.stringify(pumpkinRecord, null, 2)};\n`));
write(join(root, 'web/cosmetics/halloween/LICENSE-Kenney.txt'), Buffer.from(kenneyLicense(graveZip, 'https://kenney.nl/assets/graveyard-kit')));
write(join(root, 'web/cosmetics/halloween/LICENSE-PolyPizza.txt'), Buffer.from(CC0 + 'Credit: Poly Pizza, CC0 1.0.\n' + polySources.map(item => item.file + ' ' + item.sha256 + ' ' + item.url).join('\n') + '\n'));
write(join(root, 'web/cosmetics/halloween/LICENSE-KayKit.txt'), Buffer.from(CC0 + 'Credit: KayKit (Kay Lousberg, https://www.kaylousberg.com), CC0.\nPacks: KayKit Halloween Bits 1.0, KayKit Skeletons 1.1.\n\n' + bitsLicense.trim() + '\n\n' + skelLicense.trim() + '\n'));

const shapes = {}, iconFiles = [];
for (const name of ICONS) {
  const entry = 'PNG/Black/1x/' + name + '.png';
  const bytes = unzip(iconZip, entry);
  const path = iconPaths(bytes);
  if (!path || path.length < 8) throw Error('Icon trace failed ' + name);
  shapes['icon-' + name.replace(/[A-Z]/g, char => '-' + char.toLowerCase())] = { group: 'icons', name: labelOf(name), d: path, evenodd: true };
  iconFiles.push({ file: entry, sha256: sha256(bytes), id: 'icon-' + name.replace(/[A-Z]/g, char => '-' + char.toLowerCase()) });
}
write(join(root, 'web/emblem/kenney-icons.mjs'), Buffer.from(`// Generated by tools/build-cc0-cosmetics.mjs from Kenney Game Icons. License CC0-1.0. Project: ${PROJECT}.\nexport const KENNEY_ICON_SHAPES = ${JSON.stringify(shapes, null, 2)};\n`));
write(join(root, 'web/emblem/kenney-icons.json'), Buffer.from(JSON.stringify({ schema: 1, license: 'CC0-1.0', project: PROJECT, source: 'https://kenney.nl/assets/game-icons', archive: { file: iconZip.split('/').pop(), sha256: sha256(readFileSync(iconZip)) }, files: iconFiles }, null, 2) + '\n'));
write(join(root, 'web/emblem/LICENSE-Kenney.txt'), Buffer.from(kenneyLicense(iconZip, 'https://kenney.nl/assets/game-icons')));

const glyphFiles = [], glyphs = {};
for (const [family, slot, entry] of GLYPHS) {
  const bytes = toWebp(unzip(promptZip, entry));
  const file = family + '-' + slot + '.webp';
  write(join(root, 'web/ui/prompts', file), bytes);
  const route = '/web/ui/prompts/' + file;
  (glyphs[family] ??= {})[slot] = route;
  glyphFiles.push({ file, route, sha256: sha256(bytes), bytes: bytes.length, sourceFile: entry, license: 'CC0-1.0' });
}
glyphs.playstation4 = { ...glyphs.playstation4, a: glyphs.playstation.a, b: glyphs.playstation.b };
const promptManifest = { schema: 1, license: 'CC0-1.0', project: PROJECT, source: 'https://kenney.nl/assets/input-prompts', archive: { file: promptZip.split('/').pop(), sha256: sha256(readFileSync(promptZip)) }, files: glyphFiles };
write(join(root, 'web/ui/prompts/manifest.json'), Buffer.from(JSON.stringify(promptManifest, null, 2) + '\n'));
write(join(root, 'web/ui/prompts/catalog.mjs'), Buffer.from(`// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: ${PROJECT}.\nexport const PAD_GLYPHS = ${JSON.stringify(glyphs, null, 2)};\n`));
write(join(root, 'web/ui/prompts/LICENSE-Kenney.txt'), Buffer.from(kenneyLicense(promptZip, 'https://kenney.nl/assets/input-prompts')));

const crossFiles = [], crosses = [];
const wanted = [1, 6, 8, 13, 17, 20, 26, 29, 34, 40, 46, 52, 58, 64, 70, 76, 82, 88, 94, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 198];
for (const index of wanted) {
  const sourceFile = 'PNG/Light/crosshair-' + String(index).padStart(3, '0') + '.png';
  const bytes = toWebp(unzip(crossZip, sourceFile));
  const file = 'crosshair-' + String(index).padStart(3, '0') + '.webp';
  write(join(root, 'web/ui/crosshairs', file), bytes);
  const item = { id: 'kenney-' + String(index).padStart(3, '0'), name: 'Crosshair ' + String(index).padStart(3, '0'), file, route: '/web/ui/crosshairs/' + file, sha256: sha256(bytes), bytes: bytes.length, sourceFile, license: 'CC0-1.0' };
  crosses.push(item); crossFiles.push(item);
}
write(join(root, 'web/ui/crosshairs/manifest.json'), Buffer.from(JSON.stringify({ schema: 1, license: 'CC0-1.0', project: PROJECT, source: 'https://kenney.nl/assets/crosshair-pack', archive: { file: crossZip.split('/').pop(), sha256: sha256(readFileSync(crossZip)) }, files: crossFiles }, null, 2) + '\n'));
write(join(root, 'web/ui/crosshairs/catalog.mjs'), Buffer.from(`// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: ${PROJECT}.\nexport const KENNEY_CROSSHAIRS = ${JSON.stringify(crosses, null, 2)};\n`));
write(join(root, 'web/ui/crosshairs/LICENSE-Kenney.txt'), Buffer.from(kenneyLicense(crossZip, 'https://kenney.nl/assets/crosshair-pack')));

const groups = [['finishes', textureFiles], ['charms', charmFiles], ['prompts', glyphFiles], ['crosshairs', crossFiles]];
const summary = Object.fromEntries(groups.map(([name, files]) => [name, { count: files.length, bytes: files.reduce((sum, file) => sum + (file.bytes ?? 0), 0) }]));
summary.icons = { count: iconFiles.length, bytes: readFileSync(join(root, 'web/emblem/kenney-icons.mjs')).length };
summary.total = Object.values(summary).reduce((sum, item) => sum + item.bytes, 0);
console.log(JSON.stringify(summary, null, 2));
