// Pack CC0 clips from the CMU Graphics Lab Motion Capture Database
// (BVH conversion distributed as cgspeed mb2). The 31-joint CMU_Skeleton is
// renamed onto the same source map createEmoteRetargeter already binds to the
// operator (pelvis -> j_mainroot, head -> j_head, ...). Hip height is the
// standing mocap height so the retarget scale matches Mesh2Motion. Horizontal
// slide is locked. Clips whose retargeted feet float or pass through the
// floor are left out.
// Usage: node tools/build-cmu-emotes.mjs /path/to/animations/cmu
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as THREE from '../web/vendor/three/three.module.js';
import { createEmoteRetargeter } from '../web/operator-emotes.mjs';

// CMU name -> retarget name. hipjoint_* and neck_02 stay in the hierarchy
// because they carry a bind rotation between mapped bones. They are not
// pairs in the operator map.
const BONE_MAP = Object.freeze({
  Hips: 'pelvis',
  LHipJoint: 'hipjoint_l',
  LeftUpLeg: 'thigh_l',
  LeftLeg: 'calf_l',
  LeftFoot: 'foot_l',
  LeftToeBase: 'ball_l',
  RHipJoint: 'hipjoint_r',
  RightUpLeg: 'thigh_r',
  RightLeg: 'calf_r',
  RightFoot: 'foot_r',
  RightToeBase: 'ball_r',
  LowerBack: 'spine_01',
  Spine: 'spine_02',
  Spine1: 'spine_03',
  Neck: 'neck_01',
  Neck1: 'neck_02',
  Head: 'head',
  LeftShoulder: 'clavicle_l',
  LeftArm: 'upperarm_l',
  LeftForeArm: 'lowerarm_l',
  LeftHand: 'hand_l',
  LeftFingerBase: 'index_01_l',
  LeftHandIndex1: 'index_02_l',
  LThumb: 'thumb_01_l',
  RightShoulder: 'clavicle_r',
  RightArm: 'upperarm_r',
  RightForeArm: 'lowerarm_r',
  RightHand: 'hand_r',
  RightFingerBase: 'index_01_r',
  RightHandIndex1: 'index_02_r',
  RThumb: 'thumb_01_r',
});

// Standing hip height in the CMU clips (metres, Y up). The node rest is
// otherwise at the origin, which would make the retarget scale infinite.
const STANDING_HIP_Y = 0.97;

const SELECTIONS = [
  { id: 'cmu-charleston', name: 'Soft shoe', file: 'dance_charleston.glb' },
  { id: 'cmu-charleston-fancy', name: 'Fancy Charleston', file: 'dance_charleston_fancy.glb' },
  { id: 'cmu-macarena', name: 'Macarena', file: 'dance_macarena.glb' },
  { id: 'cmu-chicken', name: 'Chicken', file: 'dance_chicken.glb' },
  { id: 'cmu-twist', name: 'Twist', file: 'dance_twist.glb' },
  { id: 'cmu-breakdance', name: 'Breakdance', file: 'dance_breakdance.glb' },
  { id: 'cmu-russian', name: 'Kazatsky', file: 'dance_russian.glb' },
  { id: 'cmu-salsa', name: 'Salsa', file: 'dance_salsa.glb' },
  { id: 'cmu-wave', name: 'Hello', file: 'wave_hello.glb' },
  { id: 'cmu-wave-big', name: 'Big wave', file: 'wave_big.glb' },
  { id: 'cmu-happy', name: 'Happy', file: 'emote_happy.glb' },
  { id: 'cmu-joy', name: 'Joy', file: 'emote_joy.glb' },
  { id: 'cmu-shrug', name: 'Shrug', file: 'emote_shrug.glb' },
  { id: 'cmu-revolve', name: 'Revolve', file: 'signal_hand_revolve.glb' },
  { id: 'cmu-angry', name: 'Fume', file: 'gesture_angry.glb' },
  { id: 'cmu-explain', name: 'Explain', file: 'gesture_explain.glb' },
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
    if (track.path === 'translation' && node.name !== 'pelvis') continue;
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

function extractClip(glb, animationName) {
  const { json, access, parents } = glb;
  const animation = json.animations.find(item => item.name === animationName) ?? json.animations[0];
  if (!animation) throw Error('Missing animation ' + animationName);
  const selected = [];
  json.nodes.forEach((node, index) => { if (BONE_MAP[node.name]) selected.push(index); });
  const remap = new Map(selected.map((index, order) => [index, order]));
  const nodes = selected.map(index => {
    let parent = parents[index];
    while (parent >= 0 && !remap.has(parent)) {
      if (!identityNode(json.nodes[parent])) throw Error('Dropped bone ' + json.nodes[parent].name + ' carries a transform');
      parent = parents[parent];
    }
    const source = json.nodes[index];
    const name = BONE_MAP[source.name];
    const position = (source.translation ?? [0, 0, 0]).slice();
    if (name === 'pelvis') position[1] = STANDING_HIP_Y;
    return {
      name,
      parent: parent < 0 ? -1 : remap.get(parent),
      position: position.map(n => round(n, 6)),
      rotation: (source.rotation ?? [0, 0, 0, 1]).map(n => round(n, 6)),
      scale: (source.scale ?? [1, 1, 1]).map(n => round(n, 6)),
    };
  });
  const tracks = [];
  for (const channel of animation.channels) {
    if (!remap.has(channel.target.node)) continue;
    const sampler = animation.samplers[channel.sampler];
    if (!['LINEAR', 'STEP', undefined].includes(sampler.interpolation) || !['rotation', 'translation', 'scale'].includes(channel.target.path)) throw Error('Unsupported animation track');
    const values = access(sampler.output);
    const node = remap.get(channel.target.node);
    if (channel.target.path === 'translation' && nodes[node].name === 'pelvis') {
      for (let i = 0; i < values.length; i += 3) { values[i] = 0; values[i + 2] = 0; }
    }
    tracks.push({ node, path: channel.target.path, times: access(sampler.input), values, step: sampler.interpolation === 'STEP' });
  }
  const duration = Math.max(...tracks.flatMap(track => track.times));
  return { duration, nodes, tracks };
}

// Operator-sized probe rig. Ankle bind is z=4, ball bind is z=1. The same
// retargeter the game uses places these bones.
function probeTarget() {
  const bones = ['j_mainroot', 'j_spinelower', 'j_spineupper', 'j_spine4', 'j_neck', 'j_head', 'j_clavicle_le', 'j_shoulder_le', 'j_elbow_le', 'j_wrist_le', 'j_clavicle_ri', 'j_shoulder_ri', 'j_elbow_ri', 'j_wrist_ri', 'j_hip_le', 'j_knee_le', 'j_ankle_le', 'j_ball_le', 'j_hip_ri', 'j_knee_ri', 'j_ankle_ri', 'j_ball_ri'];
  const at = (x, y, z) => [0, 0, 0, 1, x, y, z];
  const bind = [
    at(0, 0, 37), at(0, 0, 41), at(0, 0, 47), at(0, 0, 53), at(0, 0, 58), at(0, 0, 63),
    at(3, 0, 55), at(8, 0, 56), at(16, 0, 48), at(19, 3, 44),
    at(-3, 0, 55), at(-8, 0, 56), at(-16, 0, 48), at(-19, -3, 44),
    at(4, 0, 36), at(4, 1, 20), at(4, 2, 4), at(4, 5, 1),
    at(-4, 0, 36), at(-4, -1, 20), at(-4, -2, 4), at(-4, -5, 1),
  ];
  return { bones, bind };
}

function footReport(retarget, id, duration) {
  const target = probeTarget();
  const ankleL = target.bones.indexOf('j_ankle_le');
  const ankleR = target.bones.indexOf('j_ankle_ri');
  const ballL = target.bones.indexOf('j_ball_le');
  const ballR = target.bones.indexOf('j_ball_ri');
  const head = target.bones.indexOf('j_head');
  const root = target.bones.indexOf('j_mainroot');
  let minAnkle = Infinity, maxAnkle = -Infinity, minBall = Infinity, minHead = Infinity, minRoot = Infinity, maxRoot = -Infinity;
  const samples = Math.max(2, Math.ceil(duration / 0.1));
  for (let i = 0; i <= samples; i++) {
    const pose = retarget.sample(id, (duration * i) / samples);
    const z = index => new THREE.Vector3().setFromMatrixPosition(pose[index]).z;
    const ankle = Math.min(z(ankleL), z(ankleR));
    const ball = Math.min(z(ballL), z(ballR));
    minAnkle = Math.min(minAnkle, ankle);
    maxAnkle = Math.max(maxAnkle, ankle);
    minBall = Math.min(minBall, ball);
    minHead = Math.min(minHead, z(head));
    minRoot = Math.min(minRoot, z(root));
    maxRoot = Math.max(maxRoot, z(root));
  }
  // Bind soles sit near z=1. A foot that never comes within 12 units of that
  // is airborne for the whole clip. A sole below z=-4 is through the floor.
  let drop = null;
  if (minBall < -4 || minAnkle < -2) drop = 'clips through the floor';
  else if (minAnkle > 16 && minBall > 12) drop = 'floats above the floor';
  else if (minHead < 8) drop = 'head clips through the floor';
  return { minAnkle, maxAnkle, minBall, minHead, minRoot, maxRoot, drop };
}

const directory = process.argv[2];
if (!directory) throw Error('Usage: node tools/build-cmu-emotes.mjs animations/cmu');
const files = new Map(readdirSync(directory).filter(name => name.endsWith('.glb')).map(name => [name, readFileSync(join(directory, name))]));
const libraries = new Map();
const sources = [];
for (const selection of SELECTIONS) {
  const bytes = files.get(selection.file);
  if (!bytes) throw Error('Missing ' + selection.file);
  libraries.set(selection.file, parseGlb(bytes));
  sources.push({ file: selection.file, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
}

const packed = SELECTIONS.map(selection => {
  const extracted = extractClip(libraries.get(selection.file), selection.file.replace(/\.glb$/, ''));
  const clip = compress(extracted);
  if (clip.tracks.length > 400) throw Error(selection.id + ' has ' + clip.tracks.length + ' tracks');
  const playback = round(clip.duration, 4);
  return { id: selection.id, name: selection.name, duration: clip.duration, playback, sourceFile: selection.file, nodes: clip.nodes, tracks: clip.tracks };
});

const library = { schema: 1, license: 'CC0-1.0', clips: packed };
const retarget = createEmoteRetargeter(THREE, library, probeTarget());
const report = packed.map(clip => ({ id: clip.id, name: clip.name, file: clip.sourceFile, tracks: clip.tracks.length, nodes: clip.nodes.length, ...footReport(retarget, clip.id, clip.duration) }));
const kept = packed.filter(clip => !report.find(item => item.id === clip.id).drop);
const dropped = report.filter(item => item.drop);

const out = new URL('../web/motion/', import.meta.url);
const manifest = {
  schema: 1,
  license: 'CMU-mocap',
  credit: 'CMU Graphics Lab Motion Capture Database',
  project: 'Illicit / cod.city',
  acknowledgement: 'The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.',
  source: 'https://mocap.cs.cmu.edu/',
  standingHipY: STANDING_HIP_Y,
  sources,
  dropped: dropped.map(item => ({ id: item.id, file: item.file, reason: item.drop, minAnkle: round(item.minAnkle, 2), minBall: round(item.minBall, 2), minHead: round(item.minHead, 2) })),
  clips: kept,
};
const json = JSON.stringify(manifest) + '\n';
await mkdir(out, { recursive: true });
await writeFile(new URL('cmu-emotes.json', out), json);
const license = `CMU Graphics Lab Motion Capture Database
http://mocap.cs.cmu.edu

The data used in this project was obtained from mocap.cs.cmu.edu.
The database was created with funding from NSF EIA-0196217.

These clips are a BVH conversion of that database, packed in place onto the
operator retarget skeleton. Project: Illicit / cod.city.
`;
await writeFile(new URL('LICENSE-CMU.txt', out), license);
await writeFile(new URL('CMU-ACKNOWLEDGEMENT.txt', out), 'The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.\n');
console.log(JSON.stringify({
  bytes: Buffer.byteLength(json),
  kept: kept.map(clip => clip.id),
  dropped: manifest.dropped,
  report: report.map(item => ({ id: item.id, drop: item.drop, minAnkle: round(item.minAnkle, 2), minBall: round(item.minBall, 2), minHead: round(item.minHead, 2), minRoot: round(item.minRoot, 2), maxRoot: round(item.maxRoot, 2), tracks: item.tracks })),
}, null, 2));
