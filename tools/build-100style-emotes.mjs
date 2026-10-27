// Pack 100STYLE walk loops onto the same source map createEmoteRetargeter
// already binds to the operator (pelvis -> j_mainroot, head -> j_head, ...).
// Style100_Skeleton is Y-up and faces +Z. Hip height is the standing mocap
// height so the retarget scale matches the CMU and Mesh2Motion clips.
// Horizontal slide is locked. Chest4 stays in the hierarchy because it
// carries the rotation between the spine and the neck.
// Usage: node tools/build-100style-emotes.mjs /path/to/codcity-100style-staged
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as THREE from '../web/vendor/three/three.module.js';
import { createEmoteRetargeter } from '../web/operator-emotes.mjs';

const CREDIT = 'The 100STYLE Dataset - Ian Mason (CC-BY 4.0), modified';
const PROJECT = 'Illicit / cod.city';
const SOURCE = 'https://zenodo.org/records/8127870';
const CHANGES = 'Trimmed to a short in-place loop, resampled to 30 fps, root X/Z translation removed, facing +Z.';

// Dataset name -> retarget name. chest_04 is not an operator pair.
const BONE_MAP = Object.freeze({
  Hips: 'pelvis',
  Chest: 'spine_01',
  Chest2: 'spine_02',
  Chest3: 'spine_03',
  Chest4: 'chest_04',
  Neck: 'neck_01',
  Head: 'head',
  LeftCollar: 'clavicle_l',
  LeftShoulder: 'upperarm_l',
  LeftElbow: 'lowerarm_l',
  LeftWrist: 'hand_l',
  RightCollar: 'clavicle_r',
  RightShoulder: 'upperarm_r',
  RightElbow: 'lowerarm_r',
  RightWrist: 'hand_r',
  LeftHip: 'thigh_l',
  LeftKnee: 'calf_l',
  LeftAnkle: 'foot_l',
  LeftToe: 'ball_l',
  RightHip: 'thigh_r',
  RightKnee: 'calf_r',
  RightAnkle: 'foot_r',
  RightToe: 'ball_r',
});

// Standing hip height in the clips (metres, Y up). The node rest is at the
// origin, which would make the retarget scale infinite.
const STANDING_HIP_Y = 0.97;

const SELECTIONS = [
  { id: 'style-proud', name: 'Proud', file: 'walk_proud.glb' },
  { id: 'style-swagger', name: 'Swagger', file: 'walk_strutting.glb' },
  { id: 'style-zombie', name: 'Zombie', file: 'walk_zombie.glb' },
  { id: 'style-drunk', name: 'Drunk', file: 'walk_drunk.glb' },
  { id: 'style-robot', name: 'Robot', file: 'walk_robot.glb' },
  { id: 'style-goose', name: 'Goose Step', file: 'walk_march.glb' },
  { id: 'style-chicken', name: 'Chicken', file: 'walk_chicken.glb' },
  { id: 'style-old', name: 'Old', file: 'walk_old.glb' },
  { id: 'style-cat', name: 'Cat', file: 'walk_cat.glb' },
  { id: 'style-sneaky', name: 'Sneaky', file: 'walk_tiptoe.glb' },
  { id: 'style-victory', name: 'Victory Strut', file: 'walk_elated.glb' },
  { id: 'style-waddle', name: 'Waddle', file: 'walk_penguin.glb' },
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

function extractClip(glb, duration) {
  const { json, access, parents } = glb;
  const animation = json.animations[0];
  if (!animation) throw Error('Missing animation');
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
  const sampled = Math.max(...tracks.flatMap(track => track.times));
  return { duration: duration ?? sampled, nodes, tracks };
}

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
  let minAnkle = Infinity, maxAnkle = -Infinity, minBall = Infinity, minHead = Infinity, minRoot = Infinity, maxRoot = -Infinity, forward = 0;
  let minStepX = Infinity, maxStepX = -Infinity, minStepY = Infinity, maxStepY = -Infinity;
  const samples = Math.max(2, Math.ceil(duration / 0.1));
  for (let i = 0; i <= samples; i++) {
    const pose = retarget.sample(id, (duration * i) / samples);
    const point = index => new THREE.Vector3().setFromMatrixPosition(pose[index]);
    const left = point(ankleL), right = point(ankleR), headPoint = point(head), rootPoint = point(root);
    const ankle = Math.min(left.z, right.z);
    const ball = Math.min(point(ballL).z, point(ballR).z);
    minAnkle = Math.min(minAnkle, ankle);
    maxAnkle = Math.max(maxAnkle, ankle);
    minBall = Math.min(minBall, ball);
    minHead = Math.min(minHead, headPoint.z);
    minRoot = Math.min(minRoot, rootPoint.z);
    maxRoot = Math.max(maxRoot, rootPoint.z);
    forward += headPoint.x - rootPoint.x;
    for (const foot of [left, right]) {
      minStepX = Math.min(minStepX, foot.x); maxStepX = Math.max(maxStepX, foot.x);
      minStepY = Math.min(minStepY, foot.y); maxStepY = Math.max(maxStepY, foot.y);
    }
  }
  let drop = null;
  if (minBall < -4 || minAnkle < -2) drop = 'clips through the floor';
  else if (minAnkle > 16 && minBall > 12) drop = 'floats above the floor';
  else if (minHead < 8) drop = 'head clips through the floor';
  return { minAnkle, maxAnkle, minBall, minHead, minRoot, maxRoot, forward: forward / (samples + 1), stepX: maxStepX - minStepX, stepY: maxStepY - minStepY, drop };
}

const bundle = process.argv[2];
if (!bundle) throw Error('Usage: node tools/build-100style-emotes.mjs codcity-100style-staged');
const staged = JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf8'));
const listed = new Map(staged.files.map(file => [file.file.split('/').pop(), file]));
const libraries = new Map();
const sources = [];
const shipped = [];
for (const selection of SELECTIONS) {
  const bytes = readFileSync(join(bundle, 'animations/100style', selection.file));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const row = listed.get(selection.file);
  if (!row || row.sha256 !== sha256) throw Error('Hash mismatch ' + selection.file);
  libraries.set(selection.file, { glb: parseGlb(bytes), duration: row.clip.duration_s, bytes });
  sources.push({ file: selection.file, sha256, bytes: bytes.length });
  shipped.push({
    file: selection.file,
    bytes: bytes.length,
    sha256,
    id: selection.id,
    name: selection.name,
    duration: row.clip.duration_s,
    loop: true,
    fps: row.clip.fps,
    skeleton: 'Style100_Skeleton',
    facing: '+Z',
    floor_check: row.clip.floor_check?.verdict ?? null,
  });
}

const packed = SELECTIONS.map(selection => {
  const source = libraries.get(selection.file);
  const extracted = extractClip(source.glb, source.duration);
  const clip = compress(extracted);
  if (clip.tracks.length > 400) throw Error(selection.id + ' has ' + clip.tracks.length + ' tracks');
  const playback = round(clip.duration, 4);
  return { id: selection.id, name: selection.name, duration: clip.duration, playback, sourceFile: selection.file, nodes: clip.nodes, tracks: clip.tracks };
});

const library = { schema: 1, license: 'CC-BY-4.0', clips: packed };
const retarget = createEmoteRetargeter(THREE, library, probeTarget());
const report = packed.map(clip => ({ id: clip.id, name: clip.name, file: clip.sourceFile, tracks: clip.tracks.length, nodes: clip.nodes.length, ...footReport(retarget, clip.id, clip.duration) }));
const kept = packed.filter(clip => !report.find(item => item.id === clip.id).drop);
const dropped = report.filter(item => item.drop);
if (dropped.length) throw Error('Retarget dropped clips: ' + dropped.map(item => item.id + ' (' + item.drop + ')').join(', '));
if (report.some(item => item.stepX < item.stepY)) throw Error('A clip steps sideways ' + JSON.stringify(report.map(item => ({ id: item.id, stepX: round(item.stepX, 2), stepY: round(item.stepY, 2), forward: round(item.forward, 2) }))));

const motion = new URL('../web/motion/', import.meta.url);
const assetDir = new URL('100style/', motion);
await mkdir(assetDir, { recursive: true });
for (const selection of SELECTIONS) await writeFile(new URL(selection.file, assetDir), libraries.get(selection.file).bytes);

const manifest = {
  schema: 1,
  license: 'CC-BY-4.0',
  credit: CREDIT,
  project: PROJECT,
  source: SOURCE,
  changes: CHANGES,
  standingHipY: STANDING_HIP_Y,
  files: shipped,
};
const packedManifest = {
  schema: 1,
  license: 'CC-BY-4.0',
  credit: CREDIT,
  project: PROJECT,
  source: SOURCE,
  changes: CHANGES,
  standingHipY: STANDING_HIP_Y,
  sources,
  dropped: [],
  clips: kept,
};
const licenceBody = readFileSync(join(bundle, 'LICENSES/LICENSE-100style.txt'), 'utf8');
const marker = '----- Full licence text -----\n';
const legal = licenceBody.slice(licenceBody.indexOf(marker) + marker.length);
if (!legal.startsWith('Attribution 4.0 International')) throw Error('CC-BY text missing');
const license = `${CREDIT}
${SOURCE}
https://creativecommons.org/licenses/by/4.0/

${CHANGES}
Packed in place onto the operator retarget skeleton.
Project: ${PROJECT}

${legal.endsWith('\n') ? legal : legal + '\n'}`;
if (!license.startsWith(CREDIT) || manifest.credit !== CREDIT || manifest.project !== PROJECT) throw Error('Credit line drifted');
await writeFile(new URL('manifest.json', assetDir), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(new URL('LICENSE-100style.txt', assetDir), license);
const json = JSON.stringify(packedManifest) + '\n';
await writeFile(new URL('100style-emotes.json', motion), json);
console.log(JSON.stringify({
  bytes: Buffer.byteLength(json),
  kept: kept.map(clip => ({ id: clip.id, name: clip.name, seconds: clip.playback })),
  report: report.map(item => ({ id: item.id, drop: item.drop, minAnkle: round(item.minAnkle, 2), minBall: round(item.minBall, 2), minHead: round(item.minHead, 2), minRoot: round(item.minRoot, 2), maxRoot: round(item.maxRoot, 2), forward: round(item.forward, 2), stepX: round(item.stepX, 2), stepY: round(item.stepY, 2), tracks: item.tracks })),
}, null, 2));
