// Pack CC0 clips from KayKit Character Animations (Kay Lousberg).
// The KayKit rig is shorter than the operator map, so chest carries the upper
// spine and synthetic clavicles/neck follow it. Wrist bones stay in the
// hierarchy because they sit between the forearm and the hand.
// Usage: node tools/build-kaykit-emotes.mjs KayKit_Character_Animations_1.1.zip
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const ZIP_SHA256 = '65882f31f905ad2e953819648a59287cdeab8f623908d5ef701971d3758be20f';

const RENAME = Object.freeze({
  hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', head: 'head', root: 'root',
  'upperarm.l': 'upperarm_l', 'lowerarm.l': 'lowerarm_l', 'hand.l': 'hand_l',
  'upperarm.r': 'upperarm_r', 'lowerarm.r': 'lowerarm_r', 'hand.r': 'hand_r',
  'upperleg.l': 'thigh_l', 'lowerleg.l': 'calf_l', 'foot.l': 'foot_l', 'toes.l': 'ball_l',
  'upperleg.r': 'thigh_r', 'lowerleg.r': 'calf_r', 'foot.r': 'foot_r', 'toes.r': 'ball_r',
});

// Left out after retarget checks: push-ups float the feet, lie/death/spawn and
// the skeleton set throw the body off the ground, weapon and tool clips grip
// props the operator is not holding, and cheering/kick/throw duplicate clips
// already packed from Mesh2Motion or Quaternius.
const SELECTIONS = [
  { id: 'wave', name: 'Wave', file: 'Animations/gltf/Rig_Medium/Rig_Medium_Simulation.glb', clip: 'Waving', play: 2 },
  { id: 'block', name: 'Block', file: 'Animations/gltf/Rig_Medium/Rig_Medium_CombatMelee.glb', clip: 'Melee_Block', play: 2 },
];

const round = (n, places) => {
  const v = Math.round(n * 10 ** places) / 10 ** places;
  return Object.is(v, -0) ? 0 : v;
};
const sizeOf = path => path === 'rotation' ? 4 : 3;

function quatAngle(a, b) {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, dot));
}

function slerp(a, b, u) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const end = b.slice();
  if (dot < 0) { dot = -dot; end.forEach((_, i) => { end[i] = -end[i]; }); }
  if (dot > 0.9995) {
    const mixed = a.map((n, i) => n + (end[i] - n) * u);
    const length = Math.hypot(...mixed) || 1;
    return mixed.map(n => n / length);
  }
  const theta = Math.acos(Math.min(1, dot));
  const scaleA = Math.sin((1 - u) * theta) / Math.sin(theta);
  const scaleB = Math.sin(u * theta) / Math.sin(theta);
  return a.map((n, i) => n * scaleA + end[i] * scaleB);
}

function sample(track, time) {
  const size = sizeOf(track.path);
  let a = 0;
  while (a < track.times.length - 2 && track.times[a + 1] < time) a++;
  const b = Math.min(a + 1, track.times.length - 1);
  const span = track.times[b] - track.times[a];
  const u = track.step || span <= 1e-8 ? 0 : Math.max(0, Math.min(1, (time - track.times[a]) / span));
  if (size === 4) return slerp(track.values.slice(a * 4, a * 4 + 4), track.values.slice(b * 4, b * 4 + 4), u);
  return Array.from({ length: 3 }, (_, k) => track.values[a * size + k] * (1 - u) + track.values[b * size + k] * u);
}

function simplify(track, tolerance) {
  const size = sizeOf(track.path);
  const keep = track.times.map((_, i) => i === 0 || i === track.times.length - 1);
  let changed = true;
  const errorAt = (left, index, right) => {
    const u = (track.times[index] - track.times[left]) / Math.max(1e-8, track.times[right] - track.times[left]);
    const a = track.values.slice(left * size, left * size + size);
    const b = track.values.slice(right * size, right * size + size);
    const value = track.values.slice(index * size, index * size + size);
    const mixed = size === 4 ? slerp(a, b, u) : a.map((n, k) => n * (1 - u) + b[k] * u);
    return size === 4 ? quatAngle(value, mixed) : Math.hypot(...value.map((n, k) => n - mixed[k]));
  };
  while (changed) {
    changed = false;
    for (let i = 1; i < track.times.length - 1; i++) {
      if (keep[i]) continue;
      let left = i - 1;
      while (left > 0 && !keep[left]) left--;
      let right = i + 1;
      while (right < track.times.length - 1 && !keep[right]) right++;
      if (errorAt(left, i, right) >= tolerance) { keep[i] = true; changed = true; }
    }
  }
  const times = [];
  const values = [];
  track.times.forEach((time, i) => {
    if (!keep[i]) return;
    times.push(time);
    values.push(...track.values.slice(i * size, i * size + size));
  });
  return { node: track.node, path: track.path, times, values };
}

function compress(clip) {
  const rate = clip.duration < 1.2 ? 20 : 12;
  const tracks = [];
  for (const track of clip.tracks) {
    if (track.path === 'scale') continue;
    const node = clip.nodes[track.node];
    if (track.path === 'translation' && node.name !== 'pelvis' && node.name !== 'root') continue;
    const rest = track.path === 'rotation' ? node.rotation : node.position;
    const size = sizeOf(track.path);
    let peak = 0;
    for (let i = 0; i < track.values.length; i += size) {
      const value = track.values.slice(i, i + size);
      peak = Math.max(peak, size === 4 ? quatAngle(value, rest) : Math.hypot(...value.map((n, k) => n - rest[k])));
    }
    if (size === 4 ? peak < 0.02 : peak < 0.0015) continue;
    const times = [];
    for (let time = 0; time < clip.duration - 1e-4; time += 1 / rate) times.push(round(time, 4));
    times.push(round(clip.duration, 4));
    const unique = [];
    for (const time of times) if (!unique.length || time > unique.at(-1)) unique.push(time);
    const values = unique.flatMap(time => sample(track, Math.min(time, clip.duration)));
    const packed = simplify({ node: track.node, path: track.path, times: unique, values, step: false }, size === 4 ? 0.035 : 0.004);
    packed.times = packed.times.map(time => round(time, 4));
    packed.values = packed.values.map((n, i) => round(n, size === 4 ? 4 : 5));
    for (let i = 1; i < packed.times.length; i++) if (packed.times[i] <= packed.times[i - 1]) packed.times[i] = round(packed.times[i - 1] + 0.0001, 4);
    tracks.push(packed);
  }
  return { ...clip, duration: round(clip.duration, 4), tracks };
}

function unzip(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i > Math.max(0, bytes.length - 22 - 65536); i--) if (bytes.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Error('Zip directory missing');
  const count = bytes.readUInt16LE(eocd + 10);
  let cursor = bytes.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw Error('Bad zip directory');
    const method = bytes.readUInt16LE(cursor + 10);
    const compressed = bytes.readUInt32LE(cursor + 20);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const local = bytes.readUInt32LE(cursor + 42);
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString();
    cursor += 46 + nameLength + extraLength + commentLength;
    if (bytes.readUInt32LE(local) !== 0x04034b50) throw Error('Bad zip entry ' + name);
    const localName = bytes.readUInt16LE(local + 26);
    const localExtra = bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(local + 30 + localName + localExtra, local + 30 + localName + localExtra + compressed);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, inflateRawSync(data));
    else throw Error('Unsupported zip method ' + method);
  }
  return files;
}

function parseGlb(bytes) {
  if (bytes.readUInt32LE(0) !== 0x46546c67) throw Error('Invalid animation GLB');
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString());
  const bin = bytes.subarray(28 + jsonLength);
  const access = id => {
    const accessor = json.accessors[id];
    const view = json.bufferViews[accessor.bufferView];
    const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type];
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    if (accessor.componentType !== 5126 || !size || accessor.sparse || view.byteStride) throw Error('Unsupported animation accessor');
    return Array.from({ length: accessor.count * size }, (_, i) => bin.readFloatLE(offset + i * 4));
  };
  const parents = json.nodes.map(() => -1);
  json.nodes.forEach((node, index) => (node.children ?? []).forEach(child => { parents[child] = index; }));
  return { json, access, parents };
}

function identityNode(node) {
  const t = node.translation ?? [0, 0, 0];
  const r = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  return t.every(v => Math.abs(v) < 1e-4) && Math.abs(Math.abs(r[3]) - 1) < 1e-3 && r.slice(0, 3).every(v => Math.abs(v) < 1e-3) && s.every(v => Math.abs(v - 1) < 1e-3);
}

function keptName(name) {
  if (RENAME[name]) return RENAME[name];
  if (name === 'wrist.l' || name === 'wrist.r') return name.replace('.', '_');
  return null;
}

function extractClip(glb, animationName) {
  const { json, access, parents } = glb;
  const animation = json.animations.find(item => item.name === animationName);
  if (!animation) throw Error('Missing animation ' + animationName);
  const selected = [];
  json.nodes.forEach((node, index) => { if (keptName(node.name)) selected.push(index); });
  const remap = new Map(selected.map((index, order) => [index, order]));
  const nodes = selected.map(index => {
    let parent = parents[index];
    while (parent >= 0 && !remap.has(parent)) {
      if (!identityNode(json.nodes[parent])) throw Error('Dropped bone ' + json.nodes[parent].name + ' carries a transform');
      parent = parents[parent];
    }
    const source = json.nodes[index];
    return {
      name: keptName(source.name),
      parent: parent < 0 ? -1 : remap.get(parent),
      position: (source.translation ?? [0, 0, 0]).map(n => round(n, 6)),
      rotation: (source.rotation ?? [0, 0, 0, 1]).map(n => round(n, 6)),
      scale: (source.scale ?? [1, 1, 1]).map(n => round(n, 6)),
    };
  });
  const chest = nodes.findIndex(node => node.name === 'spine_02');
  if (chest < 0) throw Error('KayKit chest bone missing');
  for (const name of ['spine_03', 'neck_01', 'clavicle_l', 'clavicle_r']) nodes.push({ name, parent: chest, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  const tracks = [];
  for (const channel of animation.channels) {
    if (!remap.has(channel.target.node)) continue;
    const sampler = animation.samplers[channel.sampler];
    if (!['LINEAR', 'STEP', undefined].includes(sampler.interpolation) || !['rotation', 'translation', 'scale'].includes(channel.target.path)) throw Error('Unsupported animation track');
    const values = access(sampler.output);
    const node = remap.get(channel.target.node);
    if (channel.target.path === 'translation' && nodes[node].name === 'pelvis') {
      const rest = nodes[node].position;
      for (let i = 0; i < values.length; i += 3) { values[i] = rest[0]; values[i + 2] = rest[2]; }
    }
    tracks.push({ node, path: channel.target.path, times: access(sampler.input), values, step: sampler.interpolation === 'STEP' });
  }
  const root = nodes.find(node => node.name === 'root');
  if (root && quatAngle(root.rotation, [0, 0, 0, 1]) > 0.02) throw Error('Unexpected KayKit root orientation');
  const duration = Math.max(...tracks.flatMap(track => track.times));
  return { duration, nodes, tracks };
}

const zipPath = process.argv[2];
if (!zipPath) throw Error('Usage: node tools/build-kaykit-emotes.mjs KayKit_Character_Animations_1.1.zip');
const zipBytes = readFileSync(zipPath);
const sha256 = createHash('sha256').update(zipBytes).digest('hex');
if (sha256 !== ZIP_SHA256) throw Error('Zip sha256 does not match ' + ZIP_SHA256);
const files = unzip(zipBytes);
const licenseName = [...files.keys()].find(name => name.endsWith('License.txt'));
const licenseText = files.get(licenseName).toString('utf8');
if (!/Creative Commons Zero, CC0/i.test(licenseText) || !licenseText.includes('http://creativecommons.org/publicdomain/zero/1.0/')) throw Error('Unexpected KayKit license');

const libraries = new Map();
const sources = [{ zip: 'KayKit_Character_Animations_1.1.zip', sha256 }];
for (const selection of SELECTIONS) {
  if (libraries.has(selection.file)) continue;
  const name = [...files.keys()].find(item => item.endsWith(selection.file));
  if (!name) throw Error('Missing ' + selection.file);
  const bytes = files.get(name);
  libraries.set(selection.file, parseGlb(bytes));
  sources.push({ zip: 'KayKit_Character_Animations_1.1.zip', file: name, sha256: createHash('sha256').update(bytes).digest('hex') });
}

const clips = SELECTIONS.map(selection => {
  const extracted = extractClip(libraries.get(selection.file), selection.clip);
  const packed = compress(extracted);
  const playback = round(Math.min(12, extracted.duration * selection.play), 4);
  return { id: selection.id, name: selection.name, duration: packed.duration, playback, sourceClip: selection.clip, nodes: packed.nodes, tracks: packed.tracks };
});

const out = new URL('../web/motion/', import.meta.url);
const license = `KayKit : Character Animations (1.1)
Created/distributed by Kay Lousberg (www.kaylousberg.com)

License: (Creative Commons Zero, CC0)
http://creativecommons.org/publicdomain/zero/1.0/

This content is free to use in personal, educational and commercial projects.
Credit, when given, is "Kay Lousberg, www.kaylousberg.com".

Source zip: KayKit_Character_Animations_1.1.zip
sha256 ${sha256}

Project: Illicit / cod.city
`;
await mkdir(out, { recursive: true });
const manifest = { schema: 1, license: 'CC0-1.0', credit: 'Kay Lousberg', project: 'Illicit / cod.city', source: 'KayKit Character Animations 1.1', sources, clips };
const json = JSON.stringify(manifest) + '\n';
await writeFile(new URL('kaykit-emotes.json', out), json);
await writeFile(new URL('LICENSE-KayKit.txt', out), license);
console.log(JSON.stringify({ bytes: Buffer.byteLength(json), clips: clips.map(clip => ({ id: clip.id, duration: clip.duration, playback: clip.playback, tracks: clip.tracks.length, nodes: clip.nodes.length, sourceClip: clip.sourceClip })) }, null, 2));
