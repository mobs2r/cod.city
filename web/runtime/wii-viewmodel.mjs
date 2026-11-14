// Retail Wii first-person rigs. Black Ops (T5) and World at War (T4) share the
// XModel bone block: name at +0, counts at +4, bone-name ids at +8, parent
// distances at +12, base matrices at +28. Surface stride differs (84 vs 76)
// and stays in T5_XMODEL_LAYOUT / T4_XMODEL_LAYOUT; geometry itself is read
// by readNativeCharacterModel / the existing GX skinning path. This module
// only names the arms, the finger chains, and the tag_view / tag_weapon
// attach points. It never fetches retail bytes.
import { T4_XMODEL_LAYOUT, T5_XMODEL_LAYOUT } from './native-xmodel.mjs';

export const VIEW_HAND_MODELS = Object.freeze([
  'viewhands_usmc',
  'viewhands_russian',
  'viewmodel_hands',
  'viewmodel_base_viewhands',
]);

const FINGER_NAMES = ['thumb', 'index', 'mid', 'ring', 'pinky'];
const FINGER = /^(?:j_)?(thumb|index|mid|middle|ring|pinky)_(le|ri|left|right)(?:_(\d+))?$/;
const ARM = /^(?:j_)?(shoulder|elbow|wrist)_(le|ri|left|right)$/;
const ATTACH = ['tag_weapon', 'tag_weapon_right', 'j_gun', 'tag_weapon_left'];
const VIEW_TAGS = ['tag_view', 'tag_camera'];

const view = (memory, address, length) => {
  const bytes = memory.view(address, length);
  return new DataView(bytes.buffer, bytes.byteOffset, length);
};
const u32 = (memory, address) => view(memory, address, 4).getUint32(0);
const u16 = (memory, address) => view(memory, address, 2).getUint16(0);
const text = (memory, address) => {
  const bytes = memory.view(address, 256);
  const end = bytes.indexOf(0);
  if (end <= 0) throw new Error('Unterminated viewmodel name.');
  return new TextDecoder().decode(bytes.subarray(0, end));
};

export function normalizeSide(side) {
  return side === 'le' || side === 'left' || side === 'l' ? 'le' : 'ri';
}

export function normalizeFingerName(name) {
  const match = FINGER.exec(String(name ?? ''));
  if (!match) return null;
  return {
    finger: match[1] === 'middle' ? 'mid' : match[1],
    side: normalizeSide(match[2]),
    joint: match[3] == null ? 0 : Number(match[3]),
  };
}

export function parentIndex(numRootBones, parents, index) {
  if (!Number.isInteger(index) || index < 0) return -1;
  if (index < numRootBones) return -1;
  const distance = parents[index - numRootBones];
  if (!Number.isInteger(distance) || distance < 1 || distance > index) throw new Error('Invalid viewmodel parent distance.');
  return index - distance;
}

export function resolveAttachBone(boneNames) {
  for (const name of ATTACH) {
    const index = boneNames.indexOf(name);
    if (index >= 0) return { index, name };
  }
  const wrist = boneNames.indexOf('j_wrist_ri');
  if (wrist >= 0) return { index: wrist, name: 'j_wrist_ri' };
  const left = boneNames.indexOf('j_wrist_le');
  if (left >= 0) return { index: left, name: 'j_wrist_le' };
  return { index: -1, name: null };
}

export function resolveViewTag(boneNames) {
  for (const name of VIEW_TAGS) {
    const index = boneNames.indexOf(name);
    if (index >= 0) return { index, name };
  }
  return { index: -1, name: null };
}

function fingerChains(joints) {
  const chains = {};
  for (const finger of FINGER_NAMES) {
    const table = joints[finger];
    if (!table) continue;
    chains[finger] = Object.keys(table).map(Number).sort((a, b) => a - b).map(joint => table[joint]);
  }
  return chains;
}

// boneNames are resolved strings. parents are the retail parent distances
// (one per non-root bone). bindPose, when present, is quat.xyzw + trans.xyz + w.
export function describeViewmodelSkeleton({ boneNames, parents = [], numRootBones = null, bindPose = null, layout = 't5' } = {}) {
  if (!Array.isArray(boneNames) || boneNames.length < 1 || boneNames.length > 160 || boneNames.some(name => typeof name !== 'string' || !/^[A-Za-z0-9_]+$/.test(name))) throw new Error('Invalid viewmodel skeleton.');
  const roots = numRootBones ?? (parents.length ? boneNames.length - parents.length : boneNames.length);
  if (!Number.isInteger(roots) || roots < 1 || roots > boneNames.length || parents.length !== boneNames.length - roots) throw new Error('Invalid viewmodel root set.');
  const hierarchy = boneNames.map((_, index) => parentIndex(roots, parents, index));
  const fingers = { le: {}, ri: {} };
  const arms = { le: {}, ri: {} };
  boneNames.forEach((name, index) => {
    const finger = normalizeFingerName(name);
    if (finger) {
      (fingers[finger.side][finger.finger] ??= {})[finger.joint] = index;
      return;
    }
    const arm = ARM.exec(name);
    if (arm) arms[normalizeSide(arm[2])][arm[1]] = index;
  });
  const tagWeapon = resolveAttachBone(boneNames);
  const tagView = resolveViewTag(boneNames);
  const flash = boneNames.indexOf('tag_flash');
  if (bindPose != null) {
    if (!Array.isArray(bindPose) || bindPose.length !== boneNames.length || bindPose.some(row => !Array.isArray(row) || row.length < 7 || row.slice(0, 7).some(n => !Number.isFinite(n)))) throw new Error('Invalid viewmodel bind pose.');
  }
  const chains = { le: fingerChains(fingers.le), ri: fingerChains(fingers.ri) };
  const fingerCount = Object.values(chains.le).reduce((n, chain) => n + chain.length, 0) + Object.values(chains.ri).reduce((n, chain) => n + chain.length, 0);
  return {
    layout: layout === 't4' || layout?.id === 't4' ? 't4' : 't5',
    surfaceStride: layout === 't4' || layout?.id === 't4' ? T4_XMODEL_LAYOUT.surfaceStride : T5_XMODEL_LAYOUT.surfaceStride,
    boneNames, parents, numRootBones: roots, hierarchy, fingers, arms, chains, fingerCount,
    tagWeapon, tagView, tagFlash: flash < 0 ? null : { index: flash, name: 'tag_flash' },
  };
}

// Zone-resident or registered XModel. Streamed surfaces are left to the
// existing character reader; a missing display list does not hide the rig.
export function readViewmodelSkeleton(memory, address, boneName = () => null, layout = T5_XMODEL_LAYOUT) {
  if (!memory || typeof memory.view !== 'function' || !Number.isInteger(address) || address < 0) throw new Error('Invalid viewmodel memory.');
  const name = text(memory, u32(memory, address));
  const counts = memory.view(address + 4, 3);
  const numBones = counts[0], numRootBones = counts[1], numSurfs = counts[2];
  if (!numBones || numBones > 160 || numRootBones < 1 || numRootBones > numBones || numSurfs > 128) throw new Error(`Invalid viewmodel ${name}.`);
  const idAddress = u32(memory, address + 8);
  const boneIds = Array.from({ length: numBones }, (_, index) => u16(memory, idAddress + index * 2));
  const boneNames = boneIds.map(id => boneName(id));
  if (boneNames.some(entry => typeof entry !== 'string')) throw new Error(`Unresolved bones on ${name}.`);
  const parentAddress = numBones === numRootBones ? 0 : u32(memory, address + 12);
  const parents = parentAddress ? Array.from({ length: numBones - numRootBones }, (_, index) => memory.view(parentAddress + index, 1)[0]) : [];
  const base = u32(memory, address + 28);
  const bindPose = Array.from({ length: numBones }, (_, bone) => Array.from({ length: 8 }, (_, channel) => view(memory, base + bone * 32 + channel * 4, 4).getFloat32(0)));
  const described = describeViewmodelSkeleton({ boneNames, parents, numRootBones, bindPose, layout });
  return { name, numSurfs, boneIds, ...described };
}

// Retail clip names differ by title (viewmodel_colt1911_sw_ads_up_zm,
// viewmodel_garand_reload_empty, ...). The first match for a role wins.
export function viewmodelClipRole(name) {
  const textName = String(name ?? '').toLowerCase();
  if (!textName) return null;
  const empty = /empty/.test(textName);
  if (/ads[_-]?fire|fire[_-]?ads/.test(textName)) return 'ads_fire';
  if (/last[_-]?shot|lastshot/.test(textName)) return 'lastshot';
  if (/reload/.test(textName) && empty) return 'reload_empty';
  if (/ads[_-]?(?:up|in)(?:_|$)/.test(textName)) return 'ads_up';
  if (/ads[_-]?(?:down|out)(?:_|$)/.test(textName)) return 'ads_down';
  if (/first[_-]?raise/.test(textName)) return 'first_raise';
  if (/put[_-]?away|putaway/.test(textName)) return 'putaway';
  if (/pull[_-]?out|pullout|\braise\b/.test(textName)) return 'pullout';
  if (/sprint/.test(textName)) return empty ? 'empty_sprint' : 'sprint';
  if (/dtp[_-]?in/.test(textName)) return empty ? 'empty_dtp_in' : 'dtp_in';
  if (/dtp[_-]?out/.test(textName)) return empty ? 'empty_dtp_out' : 'dtp_out';
  if (/dtp/.test(textName)) return empty ? 'empty_dtp_loop' : 'dtp_loop';
  if (/reload/.test(textName)) return 'reload';
  if (/fire|shoot/.test(textName)) return 'fire';
  if (/idle/.test(textName)) return empty ? 'empty_idle' : 'idle';
  return null;
}

export function inferViewmodelActions(clipNames) {
  const actions = {};
  for (const name of clipNames ?? []) {
    const role = viewmodelClipRole(name);
    if (role && !actions[role]) actions[role] = name;
  }
  return actions;
}
