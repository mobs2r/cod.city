import { normalizeCustomization } from '../customization.mjs';
import { splitPlayerParts, configurePlayerColor } from '../player-parts.mjs';
import { retargetGloveParts } from '../player-gloves.mjs';
import { validatePlayerBundle } from '../player-preview.mjs';
import { loadViewmodelMotion, createMotionSampler, WeaponViewmodel, viewmodelActions } from './viewmodel-motion.mjs';
import { loadMpPlayerMotion, createPoseMapper } from './mp-player-anim.mjs';
import { VIEWMODEL_OFFSET } from './kino-renderer.mjs';
import { createPillPalm, appendPillPalm } from './pill-palm.mjs';
import { applyQuat, measurePosedSights, weaponAdsProfile, applyAdsProfile, pitchQuat } from './sight-alignment.mjs';
import { createViewmodelGrip } from './viewmodel-grip.mjs';
import { resolveAttachBone, VIEW_HAND_MODELS } from '../runtime/wii-viewmodel.mjs';
import { configureSkinTone, isSkinSurface, registerSkinTarget } from './skin-tone.mjs';

export function handAimBlend({ action, ads, clipTime }, duration) {
  const fraction = duration > 0 ? Math.max(0, Math.min(1, clipTime / duration)) : Number(ads);
  return action === 'ads_up' ? fraction : action === 'ads_down' ? 1 - fraction : Number(ads);
}

export function handViewOrigin(weapon, idleWeapon, aim) {
  // The bottle idle is parked below/outside the camera. Re-centering it like
  // a gun shifts the drink above the player's head; retain its native camera
  // space instead, including the hand-to-mouth path.
  return /^zombie_perk_bottle_/.test(weapon)
    ? VIEWMODEL_OFFSET.map(n => -n)
    : idleWeapon.map((n,i) => -n * (1 - aim) - VIEWMODEL_OFFSET[i] * aim);
}

const ARM = /^j_(?:shoulder|elbow|wrist|thumb|index|mid|ring|pinky)/;
const HAND = /^j_(?:wrist|thumb|index|mid|ring|pinky)_/;
const FINGER = /^j_(?:thumb|index|mid|ring|pinky)_/;
const COLOR_MAP = 2695565377;

function weaponTagIndex(boneNames) {
  const tag = resolveAttachBone(boneNames);
  if (tag.index < 0) throw Error('Original weapon attachment missing');
  return tag.index;
}

function shiftAlongNormals(positions, normals, distance) {
  const out = positions.slice();
  for (let i = 0; i < out.length; i += 3) {
    out[i] += normals[i] * distance; out[i + 1] += normals[i + 1] * distance; out[i + 2] += normals[i + 2] * distance;
  }
  return out;
}

// Gloves are a shell over a solid hand. The solid is the same glove sculpt
// pulled inward, keeping its texture. The outer shell is pushed out and
// receives the customizer tint. A real skin part (or a resident viewhands
// mesh) already fills the glove, so no second copy is added.
export function shellGloves(parts, { inflate = .18, inset = .42, hasHand = false } = {}) {
  const hands = [];
  const covered = hasHand || parts.some(s => s.part === 'skin' && s.positions?.length);
  for (const s of parts) {
    if (s.part !== 'gloves' || !s.positions?.length || !s.normals || s.normals.length !== s.positions.length) continue;
    if (!covered) hands.push({ ...s, part: 'skin', gloveFill: true, positions: shiftAlongNormals(s.positions, s.normals, -inset), normals: s.normals.slice(), uvs: s.uvs.slice(), skinIndex: s.skinIndex.slice(), skinWeight: s.skinWeight.slice() });
    s.positions = shiftAlongNormals(s.positions, s.normals, inflate);
  }
  return parts.concat(hands);
}
export function handSource(catalog, appearance = {}) {
  const a = normalizeCustomization(appearance);
  const outfit = catalog.players.find(p => p.id === a.model) ?? catalog.players.find(p => p.id === 'c_usa_cia_mp_body_standard');
  const gloves = a.gloves === 'outfit' ? outfit : catalog.players.find(p => p.id === a.gloves);
  return { outfit, gloves: gloves ?? outfit, appearance: a };
}

// Keep original UVs, weights and palette classification. No weapon paint is
// applied to hands, and uncovered skin never receives the glove tint.
export function armParts(bundle, { glovesOnly = false, withoutGloves = false } = {}) {
  const stride = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
  return splitPlayerParts(bundle).filter(s => (!glovesOnly || s.part === 'gloves') && (!withoutGloves || s.part !== 'gloves')).flatMap(s => {
    const out = { ...s, ...Object.fromEntries(Object.keys(stride).map(k => [k, []])) };
    for (let v = 0; v < s.positions.length / 3; v += 3) {
      let arm = true;
      for (let n = v; n < v + 3; n++) for (let k = 0; k < 4; k++) if (s.skinWeight[n * 4 + k] > 0 && !ARM.test(bundle.bones[s.skinIndex[n * 4 + k]])) arm = false;
      if (arm) for (const [key, size] of Object.entries(stride)) out[key].push(...s[key].slice(v * size, (v + 3) * size));
    }
    return out.positions.length ? [out] : [];
  });
}

// The retail first-person mesh supplies detailed fingers, while the selected
// soldier supplies sleeves/forearms and the chosen glove supplies its shell.
// Split on triangle boundaries so the two arm sources do not z-fight.
export function filterHandTriangles(part, bones, keepHand) {
  const stride = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
  const out = { ...part, ...Object.fromEntries(Object.keys(stride).map(key => [key, []])) };
  for (let v = 0; v + 2 < part.positions.length / 3; v += 3) {
    let hand = 0;
    for (let n = v; n < v + 3; n++) {
      let weight = 0;
      for (let k = 0; k < 4; k++) if (HAND.test(bones[part.skinIndex[n * 4 + k]] ?? '')) weight += part.skinWeight[n * 4 + k] ?? 0;
      if (weight >= .5) hand++;
    }
    if ((hand >= 2) !== keepHand) continue;
    for (const [key, size] of Object.entries(stride)) out[key].push(...part[key].slice(v * size, (v + 3) * size));
  }
  return out.positions.length ? out : null;
}

// A third-person outfit includes shoulders and upper arms that extend behind
// the first-person camera. Their clipped triangles can fill the whole screen,
// especially while ADS. Retain only forearm/sleeve triangles (gloves are
// handled separately) so the chosen uniform remains visible without a torso.
export function filterFirstPersonSleeveTriangles(part, bones) {
  const stride = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
  const out = { ...part, ...Object.fromEntries(Object.keys(stride).map(key => [key, []])) };
  for (let v = 0; v + 2 < part.positions.length / 3; v += 3) {
    let shoulder = false;
    for (let n = v; n < v + 3; n++) for (let k = 0; k < 4; k++) {
      const name = bones[part.skinIndex[n * 4 + k]] ?? '';
      if (part.skinWeight[n * 4 + k] > .02 && /^j_(?:shoulder|shouldertwist)_/.test(name)) shoulder = true;
    }
    if (shoulder) continue;
    for (const [key, size] of Object.entries(stride)) out[key].push(...part[key].slice(v * size, (v + 3) * size));
  }
  return out.positions.length ? out : null;
}

export function filterCameraNearTriangles(part, minimumX) {
  const stride = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
  const out = { ...part, ...Object.fromEntries(Object.keys(stride).map(key => [key, []])) };
  for (let v = 0; v + 2 < part.positions.length / 3; v += 3) {
    if ([v, v + 1, v + 2].some(n => part.positions[n * 3] < minimumX)) continue;
    for (const [key, size] of Object.entries(stride)) out[key].push(...part[key].slice(v * size, (v + 3) * size));
  }
  return out.positions.length ? out : null;
}

// Idle-bind skinning is identity, so moving a wrist vertex onto the nearest
// finger bone does not change the rest pose. Authored viewhands clips then
// curl that vertex. Sleeves stay on the shoulder and elbow.
function followFingerBones(parts, boneNames, bind) {
  const fingers = [];
  const wrist = { le: -1, ri: -1 };
  boneNames.forEach((name, i) => {
    const side = name.includes('_le') ? 'le' : name.includes('_ri') ? 'ri' : null;
    if (!side || !bind[i]) return;
    if (name === 'j_wrist_' + side) wrist[side] = i;
    else if (FINGER.test(name)) fingers.push({ i, side, x: bind[i][4], y: bind[i][5], z: bind[i][6] });
  });
  if (!fingers.length) return;
  for (const s of parts) {
    if (!s.skinIndex || !s.skinWeight) continue;
    for (let v = 0; v < s.positions.length / 3; v++) {
      let side = null, weight = 0;
      for (let k = 0; k < 4; k++) {
        const w = s.skinWeight[v * 4 + k];
        if (w <= 0) continue;
        const name = boneNames[s.skinIndex[v * 4 + k]] ?? '';
        if (!HAND.test(name)) continue;
        weight += w; side = name.includes('_le') ? 'le' : 'ri';
      }
      if (!side || weight < .5) continue;
      const x = s.positions[v * 3], y = s.positions[v * 3 + 1], z = s.positions[v * 3 + 2];
      let best = wrist[side], bestD = Infinity;
      if (best >= 0) { const b = bind[best], dx = x - b[4], dy = y - b[5], dz = z - b[6]; bestD = dx * dx + dy * dy + dz * dz; }
      for (const f of fingers) {
        if (f.side !== side) continue;
        const dx = x - f.x, dy = y - f.y, dz = z - f.z, d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) { bestD = d; best = f.i; }
      }
      if (best < 0) continue;
      s.skinIndex[v * 4] = best; s.skinIndex[v * 4 + 1] = 0; s.skinIndex[v * 4 + 2] = 0; s.skinIndex[v * 4 + 3] = 0;
      s.skinWeight[v * 4] = 1; s.skinWeight[v * 4 + 1] = 0; s.skinWeight[v * 4 + 2] = 0; s.skinWeight[v * 4 + 3] = 0;
    }
  }
}

function handDominant(part, boneNames, v) {
  let best = 0, bone = -1;
  for (let k = 0; k < 4; k++) {
    const w = part.skinWeight[v * 4 + k];
    if (w > best) { best = w; bone = part.skinIndex[v * 4 + k]; }
  }
  return best > 0 && HAND.test(boneNames[bone] ?? '');
}

function closestOnTriangle(p, tri) {
  const { a, ab, ac, b, c } = tri, apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const d1 = ab.x * apx + ab.y * apy + ab.z * apz, d2 = ac.x * apx + ac.y * apy + ac.z * apz;
  if (d1 <= 0 && d2 <= 0) return a;
  const bpx = p.x - b.x, bpy = p.y - b.y, bpz = p.z - b.z;
  const d3 = ab.x * bpx + ab.y * bpy + ab.z * bpz, d4 = ac.x * bpx + ac.y * bpy + ac.z * bpz;
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return { x: a.x + ab.x * v, y: a.y + ab.y * v, z: a.z + ab.z * v }; }
  const cpx = p.x - c.x, cpy = p.y - c.y, cpz = p.z - c.z;
  const d5 = ab.x * cpx + ab.y * cpy + ab.z * cpz, d6 = ac.x * cpx + ac.y * cpy + ac.z * cpz;
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return { x: a.x + ac.x * w, y: a.y + ac.y * w, z: a.z + ac.z * w }; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return { x: b.x + (c.x - b.x) * w, y: b.y + (c.y - b.y) * w, z: b.z + (c.z - b.z) * w };
  }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  return { x: a.x + ab.x * v + ac.x * w, y: a.y + ab.y * v + ac.y * w, z: a.z + ab.z * v + ac.z * w };
}

// Push wrist and finger vertices that sit inside the idle weapon out along
// the nearest triangle normal. Vertices already clear of the surface stay.
// Sleeves are left alone. This is the idle grip only.
function clearWeaponOverlap(parts, boneNames, meshes, gap = .28, maxPush = 1.6) {
  const tris = [], cell = 4, grid = new Map();
  const key = (x, y, z) => x + ',' + y + ',' + z;
  const stash = (x, y, z, t) => { const k = key(x, y, z); let bucket = grid.get(k); if (!bucket) grid.set(k, bucket = []); bucket.push(t); };
  const scratch = meshes?.find(mesh => mesh?.isSkinnedMesh)?.skeleton?.bones?.[0]?.position?.clone?.() ?? null;
  for (const mesh of meshes ?? []) {
    if (!scratch || !mesh?.isSkinnedMesh || mesh.visible === false || !mesh.geometry?.attributes?.position || typeof mesh.applyBoneTransform !== 'function') continue;
    const position = mesh.geometry.attributes.position, count = position.count - (position.count % 3);
    for (let i = 0; i < count; i += 3) {
      const a = skinPoint(mesh, position, i, scratch), b = skinPoint(mesh, position, i + 1, scratch), c = skinPoint(mesh, position, i + 2, scratch);
      const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, ac = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
      let nx = ab.y * ac.z - ab.z * ac.y, ny = ab.z * ac.x - ab.x * ac.z, nz = ab.x * ac.y - ab.y * ac.x;
      const nl = Math.hypot(nx, ny, nz); if (nl < 1e-8) continue;
      nx /= nl; ny /= nl; nz /= nl;
      const tri = { a, b, c, ab, ac, nx, ny, nz };
      tris.push(tri);
      const minX = Math.floor(Math.min(a.x, b.x, c.x) / cell), maxX = Math.floor(Math.max(a.x, b.x, c.x) / cell);
      const minY = Math.floor(Math.min(a.y, b.y, c.y) / cell), maxY = Math.floor(Math.max(a.y, b.y, c.y) / cell);
      const minZ = Math.floor(Math.min(a.z, b.z, c.z) / cell), maxZ = Math.floor(Math.max(a.z, b.z, c.z) / cell);
      for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) stash(x, y, z, tri);
    }
  }
  if (!tris.length) return;
  for (const part of parts) {
    if (!part.positions || !part.skinIndex || !part.skinWeight) continue;
    for (let v = 0; v < part.positions.length / 3; v++) {
      if (!handDominant(part, boneNames, v)) continue;
      const p = { x: part.positions[v * 3], y: part.positions[v * 3 + 1], z: part.positions[v * 3 + 2] };
      const ix = Math.floor(p.x / cell), iy = Math.floor(p.y / cell), iz = Math.floor(p.z / cell);
      let bestD = Infinity, bx = 0, by = 0, bz = 0, bnx = 0, bny = 0, bnz = 0, found = false;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const bucket = grid.get(key(ix + dx, iy + dy, iz + dz)); if (!bucket) continue;
        for (const tri of bucket) {
          const q = closestOnTriangle(p, tri), ex = p.x - q.x, ey = p.y - q.y, ez = p.z - q.z, d = ex * ex + ey * ey + ez * ez;
          if (d < bestD) { bestD = d; bx = ex; by = ey; bz = ez; bnx = tri.nx; bny = tri.ny; bnz = tri.nz; found = true; }
        }
      }
      if (!found) continue;
      const sign = bx * bnx + by * bny + bz * bnz >= 0 ? 1 : -1;
      const signed = sign * Math.sqrt(bestD);
      if (signed >= gap) continue;
      const push = Math.min(maxPush, gap - signed);
      part.positions[v * 3] += bnx * push; part.positions[v * 3 + 1] += bny * push; part.positions[v * 3 + 2] += bnz * push;
    }
  }
}

function skinPoint(mesh, position, index, target) {
  target.set(position.getX(index), position.getY(index), position.getZ(index));
  mesh.applyBoneTransform(index, target);
  return { x: target.x, y: target.y, z: target.z };
}

// Some retail viewhands names resolve to a tiny 2-triangle attachment proxy,
// not an arm mesh. Never let one suppress the equipped soldier's visible
// hands/gloves or the fallback grip.
export function isUsableRetailViewhands(character) {
  const surfaces = character?.flat?.surfaces ?? [];
  return character?.model?.surfaces?.length === surfaces.length &&
    surfaces.reduce((total, surface) => total + (surface.triangles ?? surface.positions?.length / 9 ?? 0), 0) >= 100;
}

// Resident viewhands mesh only. Streamed .xgm throws inside loadCharacter;
// callers treat that as "use the soldier arm". Verts are rewritten from the
// model bind into the idle bind the viewmodel skeleton already uses.
function retailHandParts(THREE, character, boneNames, modelBind, idle, resources) {
  if (!isUsableRetailViewhands(character) || character.model.numBones !== boneNames.length || modelBind?.length !== boneNames.length) return [];
  try {
    const poseOf = b => new THREE.Matrix4().compose(new THREE.Vector3(b[4], b[5], b[6]), new THREE.Quaternion(b[0], b[1], b[2], b[3]).normalize(), new THREE.Vector3(1, 1, 1));
    const rebase = boneNames.map((_, i) => poseOf(idle.slice(i * 8, i * 8 + 7)).multiply(poseOf(modelBind[i]).invert()));
    const maps = new Map(), parts = [], src = new THREE.Vector3(), nrm = new THREE.Vector3(), sum = new THREE.Vector3(), sumN = new THREE.Vector3(), tmp = new THREE.Vector3();
    for (const [i, s] of character.model.surfaces.entries()) {
      const flat = character.flat?.surfaces?.[i];
      if (!flat?.positions?.length || flat.positions.length !== flat.normals?.length || !flat.uvs || flat.uvs.length < flat.positions.length / 3 * 2) continue;
      const link = s.material?.textures?.find(t => t.nameHash === COLOR_MAP && t.imageId !== null) ?? s.material?.textures?.find(t => t.imageId !== null) ?? null;
      const image = link ? character.images?.get(link.imageId) : null;
      if (!image?.rgba || image.rgba.length !== image.width * image.height * 4) continue;
      const corners = flat.positions.length / 3;
      const positions = new Array(corners * 3), normals = new Array(corners * 3), uvs = Array.from(flat.uvs ?? []), skinIndex = new Array(corners * 4).fill(0), skinWeight = new Array(corners * 4).fill(0);
      let ok = true;
      for (let c = 0; c < corners && ok; c++) {
        let list;
        if (s.kind === 'skinned') list = s.influences?.[s.corners?.[c]?.[0]];
        else if (s.cornerInfluences) list = s.cornerInfluences[c];
        else if (s.kind === 'rigid') list = [{ bone: s.cornerBone ? s.cornerBone[c] : s.triBone?.[Math.floor(c / 3)], weight: 1 }];
        else list = [{ bone: s.partBones?.[0] ?? 0, weight: 1 }];
        if (!list?.length) { ok = false; break; }
        const used = list.slice(0, 4);
        if (used.some(e => !Number.isInteger(e.bone) || e.bone < 0 || e.bone >= boneNames.length || !Number.isFinite(e.weight))) { ok = false; break; }
        const wsum = used.reduce((n, e) => n + e.weight, 0) || 1;
        src.fromArray(flat.positions, c * 3); nrm.fromArray(flat.normals, c * 3);
        if (nrm.lengthSq() < 1e-8) nrm.set(0, 0, 1);
        sum.set(0, 0, 0); sumN.set(0, 0, 0);
        used.forEach((e, k) => {
          const w = e.weight / wsum;
          skinIndex[c * 4 + k] = e.bone; skinWeight[c * 4 + k] = w;
          sum.addScaledVector(tmp.copy(src).applyMatrix4(rebase[e.bone]), w);
          sumN.addScaledVector(tmp.copy(nrm).transformDirection(rebase[e.bone]), w);
        });
        sum.toArray(positions, c * 3); sumN.normalize().toArray(normals, c * 3);
      }
      if (!ok) continue;
      if (!maps.has(link.imageId)) {
        const pixels = new Uint8Array(image.rgba);
        const map = new THREE.DataTexture(pixels, image.width, image.height, THREE.RGBAFormat);
        map.colorSpace = THREE.SRGBColorSpace; map.flipY = false; map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearFilter; map.needsUpdate = true;
        resources.push(map); maps.set(link.imageId, map);
      }
      const materialName = s.material?.name ?? '';
      const textureName = (s.material?.textures ?? []).map(t => t.name).filter(Boolean).join(' ');
      parts.push({ part: 'skin', retailHand: true, material: materialName, texture: textureName, positions, normals, uvs, skinIndex, skinWeight, map: maps.get(link.imageId) });
    }
    return parts;
  } catch { return []; }
}

function weaponPoses(weaponMotion) {
  if (!weaponMotion?.pack || !weaponMotion.data) return { idle: null, ads: null };
  try {
    const sampler = createMotionSampler(weaponMotion.pack, weaponMotion.data);
    const actions = viewmodelActions(weaponMotion.pack);
    const idleClip = weaponMotion.pack.clips.find(c => c.name === actions.idle);
    const adsClip = weaponMotion.pack.clips.find(c => c.name === actions.ads_up);
    const at = clip => clip.static || !clip.duration ? 0 : clip.duration;
    return {
      idle: idleClip ? sampler.sample(idleClip.name, 0).slice() : null,
      ads: adsClip ? sampler.sample(adsClip.name, at(adsClip)).slice() : null,
    };
  } catch { return { idle: null, ads: null }; }
}

export async function attachViewmodelHands({ THREE, catalog, entry, appearance, rig, get, weaponMotion = null, retailHands = null, aimPitch = 0, fetcher = fetch }) {
  if (!entry.handMotion) return null; // Older private packs remain playable.
  const motion = await loadViewmodelMotion(entry.handMotion, fetcher), { pack } = motion;
  if (!Array.isArray(pack.bind) || pack.bind.length !== pack.boneNames.length || pack.bind.some(b => b.length !== 7 || b.some(n => !Number.isFinite(n)))) throw Error('Invalid hand bind pose');
  const source = handSource(catalog, appearance);
  if (!source.outfit) throw Error('Selected soldier arms unavailable');
  const sampler = createMotionSampler(pack, motion.data);
  const actions = viewmodelActions(pack);
  const idle = sampler.sample(new WeaponViewmodel(pack, motion.data).name('idle'), 0).slice();
  const adsClip=pack.clips.find(c=>c.name===actions.ads_up);
  const adsPose=adsClip?sampler.sample(adsClip.name,adsClip.duration).slice():null;
  const posedWeapon = weaponPoses(weaponMotion);
  // Rebind in the authored grip, not the very different retail T-pose. Using
  // the T-pose here double-deforms weighted elbow/wrist vertices at rest.
  const target = { bones: pack.boneNames, bind: pack.boneNames.map((_, i) => [...idle.slice(i * 8, i * 8 + 7)]) };
  const root = new THREE.Group(), resources = [], bitmaps = [], meshes = [], skinFns = [];
  let dropSkin = () => {};
  const palm=createPillPalm(THREE,resources);
  const matrix = b => new THREE.Matrix4().compose(new THREE.Vector3(...b.slice(4, 7)), new THREE.Quaternion(...b.slice(0, 4)).normalize(), new THREE.Vector3(1, 1, 1));
  const bones = pack.boneNames.map((name, i) => { const b = new THREE.Bone(); b.name = name; b.matrixAutoUpdate = false; b.matrix.copy(matrix(target.bind[i])); root.add(b); return b; });
  const skeleton = new THREE.Skeleton(bones, target.bind.map(b => matrix(b).invert()));
  let grip=null;
  const dispose = () => { dropSkin(); grip?.dispose();root.removeFromParent();palm.root.removeFromParent(); skeleton.dispose(); resources.forEach(r => r.dispose()); bitmaps.forEach(b => b.close()); };
  try {
    const retailName = retailHands?.model?.name || retailHands?.name;
    const retailNamed = VIEW_HAND_MODELS.includes(retailName);
    const retail = (retailNamed ? retailHandParts(THREE, retailHands, pack.boneNames, pack.bind, idle, resources) : [])
      .map(part => filterHandTriangles(part, pack.boneNames, true)).filter(Boolean);
    const playerMotion = await loadMpPlayerMotion(fetcher);
    const prepared = [];
    for (const [asset, donorGloves] of [[source.outfit, false], ...(source.gloves.id !== source.outfit.id ? [[source.gloves, true]] : [])]) {
      const bundle = validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(asset.route, asset.sha256))));
      // Retail first-person skeletons omit third-person muscle helper bones.
      const donor = { ...bundle, bind: bundle.bind.map(b => [...b]), bones: bundle.bones.map(n => n.replace('j_shouldertwist_', 'j_shoulder_').replace('j_elbow_bulge_', 'j_elbow_')) };
      let selected = armParts(bundle, { glovesOnly: donorGloves, withoutGloves: !donorGloves && source.gloves.id !== source.outfit.id });
      const openParts=selected.map(s=>({...s,positions:[...s.positions],normals:[...s.normals],uvs:[...s.uvs],skinIndex:[...s.skinIndex],skinWeight:[...s.skinWeight]}));
      selected = selected.map(s => {
        if (s.part === 'gloves') return s;
        const arm = retail.length ? filterHandTriangles(s, bundle.bones, false) : s;
        return arm ? filterFirstPersonSleeveTriangles(arm, bundle.bones) : null;
      }).filter(Boolean);
      // Third-person finger chains do not match viewhands. Bake the authored
      // grip onto the wrist, retarget, then weight each vertex to the nearest
      // viewhands finger so the retail clips curl the glove.
      const grip = createPoseMapper(playerMotion.boneNames, { names: bundle.bones, bind: bundle.bind })(playerMotion.sample('pb_stand_alert', 0));
      const transforms = bundle.bind.map((b, i) => matrix([...grip.slice(i * 8, i * 8 + 7)]).multiply(matrix(b).invert()));
      const corrections = new Map(['le', 'ri'].map(side => {
        const basis = (names, pose, finger) => {
          const wi = names.indexOf('j_wrist_' + side), inv = matrix([...pose.slice(wi * 8, wi * 8 + 7)]).invert();
          const point = name => new THREE.Vector3().fromArray(pose, names.indexOf(name) * 8 + 4).applyMatrix4(inv);
          const x = point(`j_mid_${side}_${finger}`).normalize(), thumb = point(`j_thumb_${side}_${finger}`);
          const z = new THREE.Vector3().crossVectors(x, thumb).normalize(), y = new THREE.Vector3().crossVectors(z, x).normalize();
          return new THREE.Matrix4().makeBasis(x, y, z);
        };
        return [side, basis(pack.boneNames, idle, 0).multiply(basis(bundle.bones, grip, 1).invert())];
      }));
      const vertex = new THREE.Vector3(), normal = new THREE.Vector3(), sum = new THREE.Vector3(), sumN = new THREE.Vector3();
      for (const s of selected) for (let v = 0; v < s.positions.length / 3; v++) {
        const slots = [0, 1, 2, 3].filter(k => s.skinWeight[v * 4 + k] > 0);
        if (!slots.every(k => /^j_(?:wrist|thumb|index|mid|ring|pinky)/.test(bundle.bones[s.skinIndex[v * 4 + k]]))) continue;
        const side = bundle.bones[s.skinIndex[v * 4 + slots[0]]].includes('_le') ? 'le' : 'ri';
        const wrist = bundle.bones.indexOf('j_wrist_' + side); sum.set(0, 0, 0); sumN.set(0, 0, 0);
        for (const k of slots) { const at = v * 4 + k, transform = transforms[s.skinIndex[at]]; sum.addScaledVector(vertex.fromArray(s.positions, v * 3).applyMatrix4(transform), s.skinWeight[at]); sumN.addScaledVector(normal.fromArray(s.normals, v * 3).transformDirection(transform), s.skinWeight[at]); }
        const unpose = matrix(bundle.bind[wrist]).multiply(corrections.get(side)).multiply(matrix([...grip.slice(wrist * 8, wrist * 8 + 7)]).invert());
        sum.applyMatrix4(unpose).toArray(s.positions, v * 3); sumN.transformDirection(unpose).toArray(s.normals, v * 3);
        s.skinIndex.splice(v * 4, 4, wrist, 0, 0, 0); s.skinWeight.splice(v * 4, 4, 1, 0, 0, 0);
      }
      const tagged = weaponTagIndex(pack.boneNames);
      if (tagged < 0) throw Error('Original weapon attachment missing');
      const minimumHandX = idle[tagged * 8 + 4] - VIEWMODEL_OFFSET[0] + 4;
      const parts = retargetGloveParts(THREE, shellGloves(selected, { hasHand: retail.length > 0 }), donor, target)
        .map(s => filterCameraNearTriangles(s, minimumHandX)).filter(Boolean);
      // The third-person skin weights bridge many helper joints absent from
      // the first-person rig. Keep each visible triangle on one arm joint;
      // otherwise ADS pulls its corners into screen-filling black shards.
      for(const s of parts){
        for(let v=0;v+2<s.positions.length/3;v+=3){
          let left=0,right=0;
          for(let n=v;n<v+3;n++)for(let k=0;k<4;k++){
            const weight=s.skinWeight[n*4+k],name=pack.boneNames[s.skinIndex[n*4+k]]??'';
            if(name.includes('_le'))left+=weight;else if(name.includes('_ri'))right+=weight;
          }
          const side=left>=right?'le':'ri';
          const joint=pack.boneNames.indexOf((s.part==='uniform'?'j_elbow_':'j_wrist_')+side);
          if(joint<0)continue;
          for(let n=v;n<v+3;n++){
            s.skinIndex.splice(n*4,4,joint,0,0,0);
            s.skinWeight.splice(n*4,4,1,0,0,0);
          }
        }
      }
      // Keep the donor's continuous skin weights while validating its grip.
      // Nearest-finger reassignment can split one triangle across unrelated
      // retail finger bones and tear it into the ADS sight picture.
      const maps = new Map(), indexes = new Set();
      for (const s of [...parts, ...openParts]) if (s.textureIndex !== undefined && s.textureIndex !== null) indexes.add(s.textureIndex);
      for (const index of indexes) {
        const t = asset.textures[index]; if (!t) throw Error('Original hand texture missing');
        const bitmap = await createImageBitmap(new Blob([await get(t.route, t.sha256)], { type: 'image/png' })); bitmaps.push(bitmap);
        const map = new THREE.Texture(bitmap); map.colorSpace = THREE.SRGBColorSpace; map.flipY = false; map.needsUpdate = true; resources.push(map); maps.set(index, map);
      }
      prepared.push({ parts, maps });
      appendPillPalm({THREE,group:palm.root,parts:openParts,bundle,maps,resources,
        tint:(material,part)=>{
          if (isSkinSurface({ part, material: material.name })) skinFns.push(configureSkinTone(THREE, material));
          else if (part !== 'skin') configurePlayerColor(THREE, material)(source.appearance.accessoryColors[part] ?? source.appearance);
        }});
    }
    const weaponTag = weaponTagIndex(pack.boneNames);
    const weaponRoot = rig.root;
    root.position.set(0, 0, 0); root.quaternion.identity(); root.add(weaponRoot);
    weaponRoot.matrixAutoUpdate = false;
    weaponRoot.matrix.copy(bones[weaponTag].matrix); weaponRoot.matrixWorldNeedsUpdate = true;
    if (posedWeapon.idle && rig.applyPose) rig.applyPose(posedWeapon.idle);
    root.updateMatrixWorld(true);
    const viewParts = prepared.flatMap(p => p.parts);
    try { clearWeaponOverlap(viewParts.concat(retail), pack.boneNames, rig.meshes); } catch { /* a weapon without skinning still draws */ }
    const addMesh = (s, map) => {
      const geometry = new THREE.BufferGeometry(); resources.push(geometry);
      for (const [name, values, size, Type] of [['position', s.positions, 3, Float32Array], ['normal', s.normals, 3, Float32Array], ['uv', s.uvs, 2, Float32Array], ['skinIndex', s.skinIndex, 4, Uint16Array], ['skinWeight', s.skinWeight, 4, Float32Array]]) geometry.setAttribute(name, new THREE.BufferAttribute(new Type(values), size));
      const material = new THREE.MeshLambertMaterial({ map: map ?? null, color: 0xffffff, side: THREE.DoubleSide, alphaTest: .15, depthTest: true, depthWrite: true }); resources.push(material);
      if (s.part === 'gloves') { material.polygonOffset = true; material.polygonOffsetFactor = -1; material.polygonOffsetUnits = -1; }
      if (isSkinSurface(s)) skinFns.push(configureSkinTone(THREE, material));
      else if (s.part !== 'skin') configurePlayerColor(THREE, material)(source.appearance.accessoryColors[s.part] ?? source.appearance);
      const mesh = new THREE.SkinnedMesh(geometry, material); mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.renderOrder = s.part === 'gloves' ? 2 : 1; mesh.userData.viewmodelPart = s.part; mesh.userData.retailHand = !!s.retailHand; root.add(mesh); meshes.push(mesh);
    };
    for (const group of prepared) for (const s of group.parts) addMesh(s, s.map ?? group.maps.get(s.textureIndex));
    for (const s of retail) addMesh(s, s.map);
    const applyTone = tone => { for (const fn of skinFns) fn(tone); };
    if (!meshes.length) throw Error('Selected soldier has no decoded arms');
    if(!retail.length){
      const mapped=part=>{
        for(const group of prepared){const s=group.parts.find(candidate=>candidate.part===part);if(s)return s.map??group.maps.get(s.textureIndex)??null;}
        return null;
      };
      grip=createViewmodelGrip(THREE,{gloveMap:mapped('gloves'),sleeveMap:mapped('uniform'),gloveColor:source.appearance.accessoryColors.gloves,sleeveColor:source.appearance,tint:(material,color)=>{
        const surface = { part: material.userData.viewmodelPart, material: material.name };
        if (isSkinSurface(surface)) skinFns.push(configureSkinTone(THREE, material));
        else if (surface.part !== 'skin') configurePlayerColor(THREE, material)(color);
      }});
      root.add(grip.root);
    }
    applyTone(source.appearance.skinTone);
    dropSkin = registerSkinTarget(applyTone);
    // Preserve the established gameplay framing while retaining the original
    // attachment's animated motion. Native weapons have different idle origins.
    root.position.fromArray(idle, weaponTag * 8 + 4).negate();
    const q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const adsDelta=new THREE.Quaternion(),adsFrom=new THREE.Quaternion(),adsTo=new THREE.Quaternion(),adsRotation=new THREE.Quaternion(),identity=new THREE.Quaternion();
    const sightQuat=new THREE.Quaternion(),blendedQuat=new THREE.Quaternion();
    let sightFix=null, sightMeasurement=null;
    const applyHandPose = pose => {
      for (let i = 0; i < pack.boneNames.length; i++) { const at = i * 8; bones[i].matrix.compose(p.fromArray(pose, at + 4), q.fromArray(pose, at).normalize(), one); bones[i].matrixWorldNeedsUpdate = true; }
      weaponRoot.matrix.copy(bones[weaponTag].matrix); weaponRoot.matrixWorldNeedsUpdate = true;
    };
    const idleTag = [0, 0, 0], originBuf = [0, 0, 0], spunBuf = [0, 0, 0], quatBuf = [0, 0, 0, 1];
    const tagOrigin = () => {
      const at = weaponTag * 8 + 4;
      idleTag[0] = idle[at]; idleTag[1] = idle[at + 1]; idleTag[2] = idle[at + 2];
      return idleTag;
    };
    const fillOrigin = (weapon, aimBlend) => {
      if (/^zombie_perk_bottle_/.test(weapon)) {
        originBuf[0] = -VIEWMODEL_OFFSET[0]; originBuf[1] = -VIEWMODEL_OFFSET[1]; originBuf[2] = -VIEWMODEL_OFFSET[2];
      } else {
        const idleAim = 1 - aimBlend;
        originBuf[0] = -idleTag[0] * idleAim - VIEWMODEL_OFFSET[0] * aimBlend;
        originBuf[1] = -idleTag[1] * idleAim - VIEWMODEL_OFFSET[1] * aimBlend;
        originBuf[2] = -idleTag[2] * idleAim - VIEWMODEL_OFFSET[2] * aimBlend;
      }
      return originBuf;
    };
    function measureSights(){
      if(!adsPose)return;
      const profile = weaponAdsProfile(entry.id);
      try {
        applyHandPose(adsPose);
        if (posedWeapon.ads && rig.applyPose) rig.applyPose(posedWeapon.ads);
        root.quaternion.identity(); root.position.set(...handViewOrigin(entry.id, tagOrigin(), 1));
        root.updateMatrixWorld(true);
        sightMeasurement = measurePosedSights(THREE, root, rig.meshes, [-VIEWMODEL_OFFSET[1], -VIEWMODEL_OFFSET[2]], { optic: !!profile?.optic, cameraX: -VIEWMODEL_OFFSET[0] });
        let fix = sightMeasurement.fix;
        fix = applyAdsProfile(fix, profile);
        if (!fix && aimPitch) fix = { q: pitchQuat(aimPitch), t: [0, 0, 0] };
        sightFix = fix;
      } catch { sightFix = null; }
      finally {
        applyHandPose(idle);
        if (posedWeapon.idle && rig.applyPose) rig.applyPose(posedWeapon.idle);
        root.quaternion.identity(); root.position.set(...handViewOrigin(entry.id, tagOrigin(), 0));
        root.updateMatrixWorld(true);
      }
    }
    if(adsPose)measureSights();
    // Imported third-person sleeves occasionally swing through the near plane
    // in a first-person ADS pose. Cull only the offending triangles in the
    // actual hip/ADS projections, preserving the rest of the selected outfit
    // and gloves. This is done once per weapon instead of every render frame.
    const cullCameraIntrusions=()=>{
      const poses=[{pose:idle,aim:0,near:3,maxArea:.16},...(adsPose?[{pose:adsPose,aim:1,near:4.25,maxArea:.085}]:[])];
      const bad=meshes.map(mesh=>new Set());
      const point=new THREE.Vector3();
      for(const state of poses){
        applyHandPose(state.pose);
        const origin=handViewOrigin(entry.id,tagOrigin(),state.aim);
        if(sightFix&&state.aim){root.quaternion.fromArray(sightFix.q);const spun=applyQuat(sightFix.q,origin);root.position.set(spun[0]+sightFix.t[0],spun[1]+sightFix.t[1],spun[2]+sightFix.t[2]);}
        else{root.quaternion.identity();root.position.set(...origin);}
        root.updateMatrixWorld(true);
        meshes.forEach((mesh,mi)=>{
          const positions=mesh.geometry.attributes.position;
          for(let i=0;i+2<positions.count;i+=3){
            const projected=[];let near=false;
            for(let k=0;k<3;k++){
              point.fromBufferAttribute(positions,i+k);mesh.applyBoneTransform(i+k,point);point.applyMatrix4(mesh.matrixWorld);
              point.x+=VIEWMODEL_OFFSET[0];point.y+=VIEWMODEL_OFFSET[1];point.z+=VIEWMODEL_OFFSET[2];
              if(point.x<state.near){near=true;break;}
              projected.push([point.y/point.x,point.z/point.x]);
            }
            if(near){bad[mi].add(i);continue;}
            const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
            const area=Math.abs(cross([projected[1][0]-projected[0][0],projected[1][1]-projected[0][1]],[projected[2][0]-projected[0][0],projected[2][1]-projected[0][1]]))*.5;
            const sides=[cross(projected[0],projected[1]),cross(projected[1],projected[2]),cross(projected[2],projected[0])];
            if(area>state.maxArea||sides.every(v=>v>=0)||sides.every(v=>v<=0))bad[mi].add(i);
          }
        });
      }
      meshes.forEach((mesh,mi)=>{
        const indices=[];for(let i=0;i+2<mesh.geometry.attributes.position.count;i+=3)if(!bad[mi].has(i))indices.push(i,i+1,i+2);
        mesh.geometry.setIndex(indices);
      });
      applyHandPose(idle);root.quaternion.identity();root.position.set(...handViewOrigin(entry.id,tagOrigin(),0));root.updateMatrixWorld(true);
    };
    cullCameraIntrusions();
    const update = frame => {
      const { clip, clipTime } = frame;
      const pose = sampler.sample(clip, clipTime);
      const aim = Number.isFinite(frame.adsBlend)?frame.adsBlend:handAimBlend(frame, pack.clips.find(c => c.name === clip)?.duration);
      // Several originals reuse their hip-fire clip for ADS. Native playback
      // layers the aimed pose over that clip; playing it alone drops the gun
      // out of the sights on every shot. Keep the authored recoil on top.
      if(adsPose&&aim>0&&frame.action==='fire'&&(!actions.ads_fire||actions.ads_fire===actions.fire)){
        for(let i=0;i<pack.boneNames.length;i++){const at=i*8;adsFrom.fromArray(idle,at).normalize();adsTo.fromArray(adsPose,at).normalize();adsDelta.copy(adsTo).multiply(adsFrom.invert());if(adsDelta.w<0)adsDelta.set(-adsDelta.x,-adsDelta.y,-adsDelta.z,-adsDelta.w);adsTo.copy(adsDelta);adsDelta.copy(identity).slerp(adsTo,aim);adsRotation.fromArray(pose,at).normalize().premultiply(adsDelta).toArray(pose,at);for(let k=4;k<7;k++)pose[at+k]+=(adsPose[at+k]-idle[at+k])*aim;}
      }
      tagOrigin();
      const origin = fillOrigin(entry.id, aim);
      if (sightFix && aim > 0) {
        sightQuat.fromArray(sightFix.q);
        blendedQuat.identity().slerp(sightQuat, aim);
        const spun = applyQuat(blendedQuat.toArray(quatBuf), origin, spunBuf);
        root.quaternion.copy(blendedQuat);
        root.position.set(spun[0] + sightFix.t[0] * aim, spun[1] + sightFix.t[1] * aim, spun[2] + sightFix.t[2] * aim);
      } else { root.quaternion.identity(); root.position.set(origin[0], origin[1], origin[2]); }
      bones.forEach((b, i) => { const at = i * 8; b.matrix.compose(p.fromArray(pose, at + 4), q.fromArray(pose, at).normalize(), one); b.matrixWorldNeedsUpdate = true; });
      weaponRoot.matrix.copy(bones[weaponTag].matrix); weaponRoot.matrixWorldNeedsUpdate = true;
      root.updateMatrixWorld(true);
      grip?.setAim(aim,meshes,root,VIEWMODEL_OFFSET,rig.meshes,frame);
    };
    root.userData = { ...weaponRoot.userData, hands: true, gloveStyle: source.gloves.id, gloveColor: source.appearance.accessoryColors.gloves, setSkinTone: applyTone };
    rig.root = root;
    return { update, dispose, meshes, palm, gloveStyle: source.gloves.id, sightMeasurement, nativeHands: retail.length > 0 };
  } catch (error) { dispose(); throw error; }
}
