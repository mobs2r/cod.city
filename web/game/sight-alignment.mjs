// Iron-sight correction in viewmodel space (X forward, Y left, Z up).
// The rear-sight and front-sight points are brought onto the camera ray so
// each weapon's own mesh, not one shared offset, decides the aim.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = v => { const n = Math.hypot(v[0], v[1], v[2]); return n ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0]; };

// Skinning returns mesh-local points. Sights must be measured in the mount
// frame, including the animated tag_weapon and the hand rig's ADS origin.
// Measuring only mesh-local points omits both and leaves the sights too low.
export function posedSightPoints(THREE, root, meshes, { part = 'all' } = {}) {
  root.parent?.updateWorldMatrix(true, false);
  // SkinnedMesh.updateMatrixWorld also refreshes its attached bind inverse;
  // Object3D.updateWorldMatrix alone does not perform that skinning step.
  root.updateMatrixWorld(true);
  const mountInverse = root.parent ? root.parent.matrixWorld.clone().invert() : new THREE.Matrix4();
  const points = [], scratch = new THREE.Vector3();
  for (const mesh of meshes ?? []) {
    if (!mesh.isSkinnedMesh || mesh.visible === false || typeof mesh.applyBoneTransform !== 'function') continue;
    const position = mesh.geometry.attributes.position, count = position?.count ?? 0;
    const selected = part === 'all' ? null : new Set(mesh.skeleton.bones.flatMap((bone, i) => {
      const match = part === 'optic' ? /^tag_(?:aug_scope|scope_colt|scope_pka|scope_anpvs|elbit|aimpoint)$/.test(bone.name) : /^tag_(?:iron_sights?|front_sight|short_sight)$/.test(bone.name);
      return match ? [i] : [];
    }));
    if (selected && !selected.size) continue;
    const indices = mesh.geometry.attributes.skinIndex, weights = mesh.geometry.attributes.skinWeight;
    const step = Math.max(1, Math.ceil(count / 12000));
    for (let i = 0; i < count; i += step) {
      if (selected && ![0, 1, 2, 3].some(k => weights.getComponent(i, k) > .05 && selected.has(indices.getComponent(i, k)))) continue;
      scratch.fromBufferAttribute(position, i);
      mesh.applyBoneTransform(i, scratch);
      scratch.applyMatrix4(mesh.matrixWorld).applyMatrix4(mountInverse);
      if ([scratch.x, scratch.y, scratch.z].every(Number.isFinite)) points.push([scratch.x, scratch.y, scratch.z]);
    }
  }
  return points;
}

export function measurePosedSights(THREE, root, meshes, targetYZ, { optic = false, cameraX = null } = {}) {
  // Authored visible sight attachments exclude stocks, carry handles, magazines
  // and scope rails from the aim measurement. Older rigs keep geometry fallback.
  const tagged = posedSightPoints(THREE, root, meshes, { part: optic ? 'optic' : 'iron' });
  const finish = (points, source) => {
    let fix = sightLineFromPoints(points, targetYZ, { optic });
    const anchor = fix?.rear ?? null;
    if (fix && Number.isFinite(cameraX)) {
      // Native hand/tag positions can put the rear sight behind our separate
      // viewmodel camera. Y/Z alignment alone then looks down inside the gun.
      // Use the selected rear sight, not a stock/body vertex behind it.
      const rearX = applyQuat(fix.q, anchor)[0];
      const forward = Math.max(0, cameraX + 6 - rearX);
      fix = forward <= 32 ? { ...fix, t: [forward, fix.t[1], fix.t[2]] } : null;
    }
    if (fix) fix = { q: fix.q, t: fix.t };
    return { fix, source, points: points.length, anchor };
  };
  const measured = finish(tagged, 'native-sight-geometry');
  if (measured.fix) return measured;
  const points = posedSightPoints(THREE, root, meshes);
  return finish(points, 'mesh-fallback');
}

export function quatFromTo(from, to) {
  const a = norm(from), b = norm(to), d = dot(a, b);
  if (d > .999999) return [0, 0, 0, 1];
  if (d < -.999999) {
    const ortho = Math.abs(a[0]) < .9 ? [1, 0, 0] : [0, 1, 0];
    const axis = norm(cross(a, ortho));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b), s = Math.sqrt((1 + d) * 2), inv = 1 / s;
  return [c[0] * inv, c[1] * inv, c[2] * inv, s * .5];
}

export function applyQuat(q, v, out = null) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * v[2] - qz * v[1]), ty = 2 * (qz * v[0] - qx * v[2]), tz = 2 * (qx * v[1] - qy * v[0]);
  const x = v[0] + qw * tx + (qy * tz - qz * ty);
  const y = v[1] + qw * ty + (qz * tx - qx * tz);
  const z = v[2] + qw * tz + (qx * ty - qy * tx);
  if (out) { out[0] = x; out[1] = y; out[2] = z; return out; }
  return [x, y, z];
}

export function mulQuat(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

// Pitch about +Y (left). Positive pitches the barrel up.
export function pitchQuat(radians) {
  const h = radians * .5;
  return [0, Math.sin(h), 0, Math.cos(h)];
}

// targetYZ is the camera ray in the same space as the points (mount space).
export function alignSightLine(rear, front, targetYZ = [0, 0]) {
  if (!rear || !front || rear.length !== 3 || front.length !== 3) return null;
  const delta = [front[0] - rear[0], front[1] - rear[1], front[2] - rear[2]];
  const len = Math.hypot(...delta);
  if (len < .5) return null;
  const dir = delta.map(n => n / len);
  if (dir[0] < .2) return null;
  const q = quatFromTo(dir, [1, 0, 0]);
  const rotated = applyQuat(q, rear);
  const t = [0, targetYZ[0] - rotated[1], targetYZ[1] - rotated[2]];
  const angle = 2 * Math.acos(Math.min(1, Math.abs(q[3])));
  if (angle > .9 || Math.hypot(t[1], t[2]) > 18) return null;
  return { q, t };
}

// A carrying-handle notch is a Y slice whose top sits below both neighbors.
function sightNotch(band) {
  if (!band || band.length < 6) return null;
  let yMin = Infinity, yMax = -Infinity;
  for (const p of band) { if (p[1] < yMin) yMin = p[1]; if (p[1] > yMax) yMax = p[1]; }
  const span = yMax - yMin;
  if (span < .75) return null;
  const bins = 7, groups = Array.from({ length: bins }, () => []);
  for (const p of band) {
    let b = Math.floor((p[1] - yMin) / span * bins);
    if (b < 0) b = 0; if (b >= bins) b = bins - 1;
    groups[b].push(p);
  }
  const maxZ = groups.map(g => g.reduce((m, p) => Math.max(m, p[2]), -Infinity));
  let best = null;
  for (let i = 1; i < bins - 1; i++) {
    if (!groups[i].length || !groups[i - 1].length || !groups[i + 1].length) continue;
    const shoulders = Math.min(maxZ[i - 1], maxZ[i + 1]), dip = shoulders - maxZ[i];
    if (dip < .15) continue;
    const floor = maxZ[i];
    const top = groups[i].filter(p => p[2] >= floor - .2);
    const use = top.length ? top : groups[i];
    const at = [0, 0, 0];
    for (const p of use) { at[0] += p[0]; at[1] += p[1]; at[2] += p[2]; }
    at[0] /= use.length; at[1] /= use.length;
    at[2] = (floor + shoulders) * .5;
    if (!best || dip > best.dip) best = { dip, at };
  }
  return best?.at ?? null;
}

// Tube center: centroid of the points sitting on the median height of the
// upper cluster, so a scope housing top is not the aim point.
function boreCenter(band) {
  if (!band || band.length < 4) return null;
  let zMax = -Infinity, zMin = Infinity;
  for (const p of band) { if (p[2] > zMax) zMax = p[2]; if (p[2] < zMin) zMin = p[2]; }
  const upper = band.filter(p => p[2] >= zMax - Math.max(1.5, (zMax - zMin) * .35));
  const use = upper.length >= 4 ? upper : band;
  const zs = use.map(p => p[2]).sort((a, b) => a - b);
  const median = zs[zs.length >> 1], tol = Math.max(.25, (zs[zs.length - 1] - zs[0]) * .2);
  const ring = use.filter(p => Math.abs(p[2] - median) <= tol);
  const pts = ring.length >= 4 ? ring : use;
  const c = [0, 0, 0];
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  return c.map(n => n / pts.length);
}

// Highest point in the rear third is the rear sight, unless that band has a
// notch (carrying handle). The front sight is the highest point in the front
// sixth that sits on the rear sight's centerline. Optics use the tube bore.
export function sightLineFromPoints(points, targetYZ = [0, 0], options = {}) {
  if (!points || points.length < 8) return null;
  let minX = Infinity, maxX = -Infinity;
  for (const p of points) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; }
  const span = maxX - minX;
  if (span < 1.5) return null;
  const rearCut = minX + span * .32, frontCut = maxX - span * .16;
  const rearBand = [], frontBand = [];
  let rear = null, front = null;
  for (const p of points) {
    if (p[0] <= rearCut) { rearBand.push(p); if (!rear || p[2] > rear[2]) rear = p; }
    if (p[0] >= frontCut) { frontBand.push(p); if (!front || p[2] > front[2]) front = p; }
  }
  if (options.optic) {
    const bore = boreCenter(rearBand), optic = alignSightLine(bore, boreCenter(frontBand), targetYZ);
    if (optic) return { ...optic, rear: bore };
  }
  const notch = sightNotch(rearBand);
  const highestRear = rear;
  for (const candidate of notch ? [notch, highestRear] : [highestRear]) {
    if (!candidate) continue;
    let post = null;
    for (const p of frontBand) {
      if (Math.abs(p[1] - candidate[1]) > 1.25) continue;
      if (!post || p[2] > post[2]) post = p;
    }
    const aligned = alignSightLine(candidate, post ?? front, targetYZ);
    if (aligned) return { ...aligned, rear: candidate };
  }
  return null;
}

// Aimed viewmodel FOV and optic-bore selection. The measured sight line is
// the per-weapon offset; this table does not guess extra translations.
const WEAPON_ADS = {
  aug_acog_zm: { fov: 50, optic: true },
  aug_acog_upgraded_zm: { fov: 50, optic: true },
  aug_acog_mk_upgraded_zm: { fov: 50, optic: true },
  mk_aug_upgraded_zm: { fov: 62 },
};
const OPTIC_PREFIX = /^(?:l96|psg1|dragunov|wa2000|barrett)/;

export function weaponAdsProfile(id) {
  const name = String(id ?? '');
  if (WEAPON_ADS[name]) return WEAPON_ADS[name];
  if (/^aug_acog/.test(name) || OPTIC_PREFIX.test(name)) return { fov: 50, optic: true };
  return null;
}

// Optional authored nudge [y, z] and pitch (radians) on top of a measurement.
// A profile with neither leaves the measurement untouched.
export function applyAdsProfile(fix, profile) {
  if (!profile) return fix ?? null;
  const nudge = profile.nudge;
  if (!fix && !nudge && !profile.pitch) return null;
  const q = profile.pitch ? mulQuat(pitchQuat(profile.pitch), fix?.q ?? [0, 0, 0, 1]) : (fix?.q ?? [0, 0, 0, 1]);
  const t = fix?.t ? [fix.t[0], fix.t[1], fix.t[2]] : [0, 0, 0];
  if (nudge) { t[1] += nudge[0]; t[2] += nudge[1]; }
  return { q, t };
}
