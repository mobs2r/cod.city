// Import animation data only from Mesh2Motion's CC0 library; never upload the
// private operative mesh. Pin the revision and the source GLB hashes.
// The original seven clips stay at full keyframe precision so the salute
// retarget does not move. Extra clips are resampled the same way as Quaternius.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const revision = '653a9698f5f315523072f1c3ff3496100401317b';
const base = `https://raw.githubusercontent.com/Mesh2Motion/mesh2motion-app/${revision}/`;
const out = new URL('../web/motion/', import.meta.url);

const FILES = {
  'human-base-animations.glb': '406eb0a8dc4ab366e623b79b6e3005a4951392e1bda78ae39c1099d31147733c',
  'human-addon-animations.glb': 'a0d64d555e0d492026b72d58bf8e16c5e86779295f9093e376dcc001915c2c95',
  'human-mocap-animations.glb': '814593d62522f5be8d6bd32df2a8fa3c7feb90a8e1a1ba43f4aaf0048555280d',
};

// Source name -> retarget name. This skeleton already matches the operator map.
const BONE_MAP = Object.freeze({
  root: 'root', pelvis: 'pelvis', spine_01: 'spine_01', spine_02: 'spine_02', spine_03: 'spine_03', neck_01: 'neck_01', head: 'head',
  clavicle_l: 'clavicle_l', upperarm_l: 'upperarm_l', lowerarm_l: 'lowerarm_l', hand_l: 'hand_l',
  clavicle_r: 'clavicle_r', upperarm_r: 'upperarm_r', lowerarm_r: 'lowerarm_r', hand_r: 'hand_r',
  thigh_l: 'thigh_l', calf_l: 'calf_l', foot_l: 'foot_l', ball_l: 'ball_l',
  thigh_r: 'thigh_r', calf_r: 'calf_r', foot_r: 'foot_r', ball_r: 'ball_r',
  index_01_l: 'index_01_l', index_02_l: 'index_02_l', index_03_l: 'index_03_l', middle_01_l: 'middle_01_l', middle_02_l: 'middle_02_l', thumb_01_l: 'thumb_01_l', thumb_02_l: 'thumb_02_l',
  index_01_r: 'index_01_r', index_02_r: 'index_02_r', index_03_r: 'index_03_r', middle_01_r: 'middle_01_r', middle_02_r: 'middle_02_r', thumb_01_r: 'thumb_01_r', thumb_02_r: 'thumb_02_r',
});

// preserve: keep every varying key so the shipped salute stays put.
// play: how many cycles the emote runs. The clip itself stays one cycle.
// Root is rotated -90 degrees on X, so pelvis local Z is up. Slide lock
// holds local X/Y so a dance does not walk the operator across the lobby.
const SELECTIONS = [
  { id: 'dance-simple', name: 'Dance', file: 'human-base-animations.glb', clip: 'Dance_Simple', preserve: true },
  { id: 'pushup', name: 'Push-ups', file: 'human-addon-animations.glb', clip: 'Pushup', preserve: true },
  { id: 'greeting', name: 'Greeting', file: 'human-addon-animations.glb', clip: 'Greeting', preserve: true },
  { id: 'bow', name: 'Bow', file: 'human-addon-animations.glb', clip: 'Bow', preserve: true },
  { id: 'jumping-jacks', name: 'Jumping jacks', file: 'human-addon-animations.glb', clip: 'Jumping Jacks', preserve: true },
  { id: 'victory', name: 'Victory', file: 'human-addon-animations.glb', clip: 'Victory', preserve: true },
  { id: 'salute', name: 'Salute', file: 'human-mocap-animations.glb', clip: 'Salute', preserve: true },
  { id: 'cheer', name: 'Cheer', file: 'human-mocap-animations.glb', clip: 'Cheering_Two_Hands', play: 2 },
  { id: 'confused', name: 'Confused', file: 'human-addon-animations.glb', clip: 'Confused', play: 1 },
  { id: 'taunt', name: 'Taunt', file: 'human-mocap-animations.glb', clip: 'Insult', play: 1 },
  { id: 'kick', name: 'Kick', file: 'human-mocap-animations.glb', clip: 'Kick_Breach', play: 1 },
  { id: 'angry', name: 'Angry', file: 'human-addon-animations.glb', clip: 'Angry', play: 2 },
  { id: 'charleston', name: 'Charleston', file: 'human-addon-animations.glb', clip: 'Dance Charleston', play: 2 },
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

function identityNode(node) {
  const t = node.translation ?? [0, 0, 0];
  const r = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  return t.every(v => Math.abs(v) < 1e-4) && Math.abs(Math.abs(r[3]) - 1) < 1e-3 && r.slice(0, 3).every(v => Math.abs(v) < 1e-3) && s.every(v => Math.abs(v - 1) < 1e-3);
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

function extractClip(glb, animationName) {
  const { json, access, parents } = glb;
  const animation = json.animations.find(item => item.name === animationName);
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
    return {
      name: BONE_MAP[source.name],
      parent: parent < 0 ? -1 : remap.get(parent),
      position: source.translation ?? [0, 0, 0],
      rotation: source.rotation ?? [0, 0, 0, 1],
      scale: source.scale ?? [1, 1, 1],
    };
  });
  const tracks = [];
  for (const channel of animation.channels) {
    if (!remap.has(channel.target.node)) continue;
    const sampler = animation.samplers[channel.sampler];
    if (!['LINEAR', 'STEP', undefined].includes(sampler.interpolation) || !['rotation', 'translation', 'scale'].includes(channel.target.path)) throw Error('Unsupported animation track');
    tracks.push({ node: remap.get(channel.target.node), path: channel.target.path, times: access(sampler.input), values: access(sampler.output), step: sampler.interpolation === 'STEP' });
  }
  const duration = Math.max(...tracks.flatMap(track => track.times));
  return { duration, nodes, tracks };
}

// Drop tracks that never leave the bind. A constant posed track is kept:
// the retargeter reads deltas from the node rest, so baking a pose into rest
// would zero it out.
function stripRestTracks(clip) {
  const tracks = clip.tracks.filter(track => {
    const size = sizeOf(track.path);
    const rest = track.path === 'rotation' ? clip.nodes[track.node].rotation : track.path === 'translation' ? clip.nodes[track.node].position : clip.nodes[track.node].scale;
    let peak = 0;
    for (let i = 0; i < track.values.length; i += size) {
      const value = track.values.slice(i, i + size);
      peak = Math.max(peak, size === 4 ? quatAngle(value, rest) : Math.hypot(...value.map((n, k) => n - rest[k])));
    }
    return size === 4 ? peak >= 1e-6 : peak >= 1e-6;
  });
  return { ...clip, tracks };
}

// Pelvis local X/Y is horizontal on this rig (root is -90 degrees on X).
function lockHorizontalSlide(clip) {
  const root = clip.nodes.find(node => node.name === 'root');
  const rootAngle = quatAngle(root?.rotation ?? [0, 0, 0, 1], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  if (rootAngle > 0.02) throw Error('Unexpected Mesh2Motion root orientation');
  const pelvis = clip.nodes.findIndex(node => node.name === 'pelvis');
  const rest = clip.nodes[pelvis].position;
  for (const track of clip.tracks) {
    if (track.node !== pelvis || track.path !== 'translation') continue;
    for (let i = 0; i < track.values.length; i += 3) {
      track.values[i] = rest[0];
      track.values[i + 1] = rest[1];
    }
  }
  return clip;
}

const license = await fetch(base + 'LICENSE-CC0.MD').then(response => {
  if (!response.ok) throw Error('License unavailable');
  return response.text();
});
if (!license.includes('CC0 1.0 Universal')) throw Error('Unexpected license');

const libraries = new Map();
const sources = [];
for (const [file, sha256] of Object.entries(FILES)) {
  const response = await fetch(base + 'static/animations/' + file);
  if (!response.ok) throw Error('Animation download failed');
  const bytes = Buffer.from(await response.arrayBuffer());
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== sha256) throw Error('Unexpected hash for ' + file);
  libraries.set(file, parseGlb(bytes));
  sources.push({ file, sha256 });
}

const clips = SELECTIONS.map(selection => {
  const extracted = extractClip(libraries.get(selection.file), selection.clip);
  const sourceClip = selection.file + ' ' + selection.clip;
  if (selection.preserve) {
    const kept = stripRestTracks(extracted);
    return { id: selection.id, name: selection.name, duration: kept.duration, sourceClip, nodes: kept.nodes, tracks: kept.tracks };
  }
  const locked = lockHorizontalSlide(extracted);
  const packed = compress(locked);
  const playback = round(Math.min(12, extracted.duration * selection.play), 4);
  return { id: selection.id, name: selection.name, duration: packed.duration, playback, sourceClip, nodes: packed.nodes.map(node => ({ ...node, position: node.position.map(n => round(n, 6)), rotation: node.rotation.map(n => round(n, 6)), scale: node.scale.map(n => round(n, 6)) })), tracks: packed.tracks };
});

await mkdir(out, { recursive: true });
const manifest = { schema: 1, license: 'CC0-1.0', credit: 'Mesh2Motion', project: 'Illicit / cod.city', source: 'https://github.com/Mesh2Motion/mesh2motion-app', revision, sources, clips };
const json = JSON.stringify(manifest) + '\n';
await writeFile(new URL('mesh2motion-emotes.json', out), json);
await writeFile(new URL('LICENSE-Mesh2Motion.txt', out), license.trim() + '\n\nSource: ' + base + '\n' + sources.map(source => source.file + ' sha256 ' + source.sha256).join('\n') + '\nProject: Illicit / cod.city\n');
console.log(JSON.stringify({ bytes: Buffer.byteLength(json), clips: clips.map(clip => ({ id: clip.id, duration: clip.duration, playback: clip.playback, tracks: clip.tracks.length, nodes: clip.nodes.length })) }, null, 2));
