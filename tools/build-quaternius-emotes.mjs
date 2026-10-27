// Pack CC0 clips from Quaternius Universal Animation Library zips.
// Bone names are retargeted onto the source skeleton createEmoteRetargeter
// already binds to the operator rig (pelvis -> j_mainroot, Head -> head, ...).
// Pass the two Standard zips (not the _RM root-motion files). Hashes are pinned.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const ZIPS = [
  { id: 'UAL1', sha256: 'cc73fc4e495b82958207316596317a3f40b9fa38065bde1027937452da537724', glbSuffix: 'Unreal-Godot/UAL1_Standard.glb' },
  { id: 'UAL2', sha256: '4008ea208a604773a2b2177d965f0f5d3195498b5bf838c3f5785d68e95f2a68', glbSuffix: 'Unreal-Godot/UAL2_Standard.glb' },
];

// Quaternius name -> operator-retarget name. The retargeter maps these onto
// j_mainroot, j_spinelower, j_spineupper, j_spine4, j_neck, j_head, and the
// clavicle/shoulder/elbow/wrist, hip/knee/ankle/ball, and finger bones.
const BONE_MAP = Object.freeze({
  root: 'root',
  pelvis: 'pelvis',
  spine_01: 'spine_01',
  spine_02: 'spine_02',
  spine_03: 'spine_03',
  neck_01: 'neck_01',
  Head: 'head',
  clavicle_l: 'clavicle_l',
  upperarm_l: 'upperarm_l',
  lowerarm_l: 'lowerarm_l',
  hand_l: 'hand_l',
  clavicle_r: 'clavicle_r',
  upperarm_r: 'upperarm_r',
  lowerarm_r: 'lowerarm_r',
  hand_r: 'hand_r',
  thigh_l: 'thigh_l',
  calf_l: 'calf_l',
  foot_l: 'foot_l',
  ball_l: 'ball_l',
  thigh_r: 'thigh_r',
  calf_r: 'calf_r',
  foot_r: 'foot_r',
  ball_r: 'ball_r',
  index_01_l: 'index_01_l',
  index_02_l: 'index_02_l',
  index_03_l: 'index_03_l',
  middle_01_l: 'middle_01_l',
  middle_02_l: 'middle_02_l',
  thumb_01_l: 'thumb_01_l',
  thumb_02_l: 'thumb_02_l',
  index_01_r: 'index_01_r',
  index_02_r: 'index_02_r',
  index_03_r: 'index_03_r',
  middle_01_r: 'middle_01_r',
  middle_02_r: 'middle_02_r',
  thumb_01_r: 'thumb_01_r',
  thumb_02_r: 'thumb_02_r',
});

// play = how many times the packed cycle runs. parts are stitched in order.
// hold trims that part (seconds) so a long idle does not bloat a one-shot.
// Left out after retarget checks: Dance_Loop matches the existing Mesh2Motion
// dance, Idle_No_Loop is the same sway as Idle_Loop, jump and get-up clips
// float or lie through the floor once root motion is removed, and sword,
// shield, and farm clips grip props the operator is not holding.
const SELECTIONS = [
  { id: 'yes', name: 'Yes', pack: 'UAL2', parts: ['Yes'], play: 1 },
  { id: 'folded', name: 'Folded', pack: 'UAL2', parts: ['Idle_FoldArms_Loop'], play: 2 },
  { id: 'phone', name: 'Phone', pack: 'UAL2', parts: ['Idle_TalkingPhone_Loop'], play: 2 },
  { id: 'drink', name: 'Drink', pack: 'UAL2', parts: ['Consume'], play: 1 },
  { id: 'sit', name: 'Sit', pack: 'UAL1', parts: ['Sitting_Enter', 'Sitting_Idle_Loop'], play: 1 },
  { id: 'talk', name: 'Talk', pack: 'UAL1', parts: ['Idle_Talking_Loop'], play: 2 },
  { id: 'at-ease', name: 'At ease', pack: 'UAL1', parts: ['Idle_Loop'], play: 2 },
  { id: 'jab', name: 'Jab', pack: 'UAL1', parts: ['Punch_Jab'], play: 1 },
  { id: 'cross', name: 'Cross', pack: 'UAL1', parts: ['Punch_Cross'], play: 1 },
  { id: 'zombie', name: 'Zombie', pack: 'UAL2', parts: ['Zombie_Idle_Loop'], play: 3 },
  { id: 'crouch', name: 'Crouch', pack: 'UAL1', parts: ['Crouch_Idle_Loop'], play: 2 },
  { id: 'cast', name: 'Cast', pack: 'UAL1', parts: ['Spell_Simple_Enter', { name: 'Spell_Simple_Idle_Loop', hold: 1.15 }], play: 1 },
  { id: 'throw', name: 'Throw', pack: 'UAL2', parts: ['OverhandThrow'], play: 1 },
  { id: 'call', name: 'Call', pack: 'UAL2', parts: ['Idle_Rail_Call'], play: 1 },
  { id: 'point', name: 'Point', pack: 'UAL1', parts: ['Interact'], play: 1 },
];

const round = (n, places) => {
  const v = Math.round(n * 10 ** places) / 10 ** places;
  return Object.is(v, -0) ? 0 : v;
};
const sizeOf = path => path === 'rotation' ? 4 : 3;

function unzip(bytes) {
  // Sizes live in the central directory. These zips store a data descriptor, so
  // the local headers report a compressed size of zero.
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
    if (!name.endsWith('.glb') && !name.endsWith('License.txt')) continue;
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
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type];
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
      position: (source.translation ?? [0, 0, 0]).map(n => round(n, 6)),
      rotation: (source.rotation ?? [0, 0, 0, 1]).map(n => round(n, 6)),
      scale: (source.scale ?? [1, 1, 1]).map(n => round(n, 6)),
    };
  });
  const tracks = [];
  for (const channel of animation.channels) {
    if (!remap.has(channel.target.node)) continue;
    const sampler = animation.samplers[channel.sampler];
    if (!['LINEAR', 'STEP', undefined].includes(sampler.interpolation) || !['rotation', 'translation', 'scale'].includes(channel.target.path)) throw Error('Unsupported animation track');
    tracks.push({
      node: remap.get(channel.target.node),
      path: channel.target.path,
      times: access(sampler.input),
      values: access(sampler.output),
      step: sampler.interpolation === 'STEP',
    });
  }
  const duration = Math.max(...tracks.flatMap(track => track.times));
  return { duration, nodes, tracks };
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

function quatAngle(a, b) {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, dot));
}

function trimClip(clip, duration) {
  if (duration >= clip.duration - 1e-4) return clip;
  const tracks = clip.tracks.map(track => {
    const size = sizeOf(track.path);
    const times = [];
    const values = [];
    for (let i = 0; i < track.times.length && track.times[i] <= duration + 1e-4; i++) {
      times.push(Math.min(track.times[i], duration));
      values.push(...track.values.slice(i * size, i * size + size));
    }
    if (!times.length || times.at(-1) < duration - 1e-3) {
      times.push(duration);
      values.push(...sample(track, duration));
    }
    return { ...track, times, values };
  });
  return { ...clip, duration, tracks };
}

function stitch(parts) {
  const nodes = parts[0].nodes;
  if (parts.some(part => part.nodes.length !== nodes.length || part.nodes.some((node, i) => node.name !== nodes[i].name))) throw Error('Stitched clips use different skeletons');
  let offset = 0;
  const merged = new Map();
  for (const part of parts) {
    for (const track of part.tracks) {
      const key = track.node + '\0' + track.path;
      const acc = merged.get(key) ?? { node: track.node, path: track.path, times: [], values: [], step: false };
      const size = sizeOf(track.path);
      for (let i = 0; i < track.times.length; i++) {
        const time = track.times[i] + offset;
        if (acc.times.length && time <= acc.times.at(-1) + 1e-4) continue;
        acc.times.push(time);
        acc.values.push(...track.values.slice(i * size, i * size + size));
      }
      merged.set(key, acc);
    }
    offset += part.duration;
  }
  return { duration: offset, nodes, tracks: [...merged.values()] };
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

const args = process.argv.slice(2);
if (args.length !== 2) throw Error('Usage: node tools/build-quaternius-emotes.mjs UAL1_Standard.zip UAL2_Standard.zip');
const opened = args.map(path => { const bytes = readFileSync(path); return { path, bytes, sha256: createHash('sha256').update(bytes).digest('hex') }; });
const libraries = new Map();
const sources = [];
for (const spec of ZIPS) {
  const zip = opened.find(item => item.sha256 === spec.sha256);
  if (!zip) throw Error('Zip sha256 does not match ' + spec.id + ' ' + spec.sha256);
  const files = unzip(zip.bytes);
  const name = [...files.keys()].find(item => item.endsWith(spec.glbSuffix) && !item.includes('_RM'));
  if (!name) throw Error('Missing ' + spec.glbSuffix);
  libraries.set(spec.id, parseGlb(files.get(name)));
  sources.push({ zip: spec.id + '_Standard.zip', file: name, sha256: spec.sha256 });
}

const clips = SELECTIONS.map(selection => {
  const glb = libraries.get(selection.pack);
  const parts = selection.parts.map(part => {
    const name = typeof part === 'string' ? part : part.name;
    const clip = extractClip(glb, name);
    return typeof part === 'string' ? clip : trimClip(clip, part.hold);
  });
  const stitched = parts.length === 1 ? parts[0] : stitch(parts);
  const packed = compress(stitched);
  const playback = round(Math.min(12, stitched.duration * selection.play), 4);
  return {
    id: selection.id,
    name: selection.name,
    duration: packed.duration,
    playback,
    sourceClip: selection.pack + ' ' + selection.parts.map(part => typeof part === 'string' ? part : part.name).join('+'),
    nodes: packed.nodes,
    tracks: packed.tracks,
  };
});

const out = new URL('../web/motion/', import.meta.url);
const license = `Animations by Quaternius
Universal Animation Library and Universal Animation Library 2

CC0 1.0 Universal
By marking the work with a CC0 public domain dedication, the creator is giving up their copyright and allowing reusers to distribute, remix, adapt, and build upon the material in any medium or format, even for commercial purposes.
https://creativecommons.org/publicdomain/zero/1.0/

Source zips:
${sources.map(source => source.zip + ' sha256 ' + source.sha256 + '\n' + source.file).join('\n')}

Project: Illicit / cod.city
`;
await mkdir(out, { recursive: true });
const manifest = { schema: 1, license: 'CC0-1.0', credit: 'Quaternius', project: 'Illicit / cod.city', source: 'Quaternius Universal Animation Library', sources, clips };
const json = JSON.stringify(manifest) + '\n';
await writeFile(new URL('quaternius-emotes.json', out), json);
await writeFile(new URL('LICENSE-Quaternius.txt', out), license);
console.log(JSON.stringify({
  bytes: Buffer.byteLength(json),
  clips: clips.map(clip => ({ id: clip.id, name: clip.name, duration: clip.duration, playback: clip.playback, tracks: clip.tracks.length, keys: clip.tracks.reduce((sum, track) => sum + track.times.length, 0), sourceClip: clip.sourceClip })),
}, null, 2));
