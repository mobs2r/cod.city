// Local cape clearance. Nothing here is networked. The cape stays a visual
// attached to the posed skeleton: full cloth for a few nearby players, a
// lighter solver past that, and a stiff sheet on low quality, the Wii pointer,
// or a crowd. Collision is a handful of capsules on the spine, chest,
// shoulders and arms, with a gap so the cloth rests behind the body.

export const CAPE_BONES = Object.freeze([
  ['mainroot', 'j_mainroot'],
  ['spinelower', 'j_spinelower'],
  ['spineupper', 'j_spineupper'],
  ['spine4', 'j_spine4'],
  ['neck', 'j_neck'],
  ['clavicleL', 'j_clavicle_le'],
  ['shoulderL', 'j_shoulder_le'],
  ['elbowL', 'j_elbow_le'],
  ['wristL', 'j_wrist_le'],
  ['clavicleR', 'j_clavicle_ri'],
  ['shoulderR', 'j_shoulder_ri'],
  ['elbowR', 'j_elbow_ri'],
  ['wristR', 'j_wrist_ri'],
]);

// Fallback for folds the pose heuristic underestimates. Swing is radians from
// the posed back drape. Lift shortens the sheet toward the collar; tuck pulls
// it tighter behind the torso.
const EMOTES = Object.freeze({
  pushup: Object.freeze({ tuck: 0.85, lift: 0.9, swing: 0.24 }),
  sit: Object.freeze({ tuck: 0.7, lift: 0.5, swing: 0.36 }),
  bow: Object.freeze({ tuck: 0.45, lift: 0.22, swing: 0.42 }),
  crouch: Object.freeze({ tuck: 0.3, lift: 0.12, swing: 0.5 }),
  'jumping-jacks': Object.freeze({ tuck: 0.12, lift: 0.04, swing: 0.48 }),
  'cmu-russian': Object.freeze({ tuck: 0.55, lift: 0.35, swing: 0.38 }),
  'cmu-chicken': Object.freeze({ tuck: 0.28, lift: 0, swing: 0.4 }),
  'style-chicken': Object.freeze({ tuck: 0.28, lift: 0, swing: 0.4 }),
  'cmu-macarena': Object.freeze({ tuck: 0.16, lift: 0, swing: 0.46 }),
  'dance-simple': Object.freeze({ tuck: 0.14, lift: 0, swing: 0.5 }),
  charleston: Object.freeze({ tuck: 0.14, lift: 0, swing: 0.5 }),
  'cmu-twist': Object.freeze({ tuck: 0.16, lift: 0, swing: 0.46 }),
  'style-penguin': Object.freeze({ tuck: 0.12, lift: 0, swing: 0.5 }),
  'style-waddle': Object.freeze({ tuck: 0.12, lift: 0, swing: 0.5 }),
  'style-zombie': Object.freeze({ tuck: 0.22, lift: 0.06, swing: 0.46 }),
  'style-robot': Object.freeze({ tuck: 0.1, lift: 0, swing: 0.52 }),
  'style-proud': Object.freeze({ tuck: 0.1, lift: 0, swing: 0.55 }),
  'style-goose': Object.freeze({ tuck: 0.12, lift: 0, swing: 0.5 }),
});

const LOOSE = Object.freeze({ tuck: 0, lift: 0, swing: 0.95 });

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function norm(a) {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length < 1e-6 ? null : [a[0] / length, a[1] / length, a[2] / length];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

// Chest forward from the shoulder line and the spine, so bone roll cannot
// turn the cape's "back" into the chest.
export function torsoAxes(joints) {
  const upper = joints?.neck ?? joints?.spine4;
  const lower = joints?.spinelower ?? joints?.mainroot;
  if (!upper || !lower || !joints?.shoulderL || !joints?.shoulderR) return null;
  const up = norm(sub(upper, lower));
  const side = norm(sub(joints.shoulderL, joints.shoulderR));
  const forward = up && side ? norm(cross(side, up)) : null;
  if (!up || !side || !forward) return null;
  return { up, side, forward, back: [-forward[0], -forward[1], -forward[2]] };
}

function segment(id, a, b, radius, gap, back) {
  if (!a || !b) return null;
  return { id, a, b, radius, gap, back };
}

export function buildCapeCapsules(joints) {
  const axes = torsoAxes(joints);
  if (!axes) return { capsules: [], axes: { up: [0, 0, 1], side: [0, 1, 0], forward: [1, 0, 0], back: [-1, 0, 0] } };
  const back = axes.back;
  const J = joints;
  const capsules = [
    segment('pelvis', J.mainroot, J.spinelower, 4.6, 0.75, back),
    segment('spine', J.spinelower, J.spineupper, 5.15, 0.8, back),
    segment('chest', J.spineupper, J.spine4, 5.45, 0.8, back),
    segment('upper-chest', J.spine4, J.neck, 3.8, 0.55, back),
    segment('shoulder-l', J.clavicleL, J.shoulderL, 2.35, 0.35, back),
    segment('shoulder-r', J.clavicleR, J.shoulderR, 2.35, 0.35, back),
    segment('arm-l', J.shoulderL, J.elbowL, 2.9, 0.45, null),
    segment('arm-r', J.shoulderR, J.elbowR, 2.9, 0.45, null),
    segment('forearm-l', J.elbowL, J.wristL, 2.3, 0.35, null),
    segment('forearm-r', J.elbowR, J.wristR, 2.3, 0.35, null),
  ].filter(Boolean);
  return { capsules, axes };
}

export function segmentDistance(point, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const ab2 = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (ab2 > 1e-8) {
    t = ((point[0] - a[0]) * abx + (point[1] - a[1]) * aby + (point[2] - a[2]) * abz) / ab2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  return Math.hypot(point[0] - (a[0] + abx * t), point[1] - (a[1] + aby * t), point[2] - (a[2] + abz * t));
}

// Push a point out of one capsule. Torso capsules bias the escape behind the
// chest so the sheet cannot slide out through the ribs or the face.
function placeFrom(cx, cy, cz, dx, dy, dz, limit) {
  const n = Math.hypot(dx, dy, dz) || 1;
  return [cx + dx / n * limit, cy + dy / n * limit, cz + dz / n * limit];
}

export function pushCapsule(point, capsule) {
  const a = capsule.a, b = capsule.b;
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const ab2 = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (ab2 > 1e-8) {
    t = ((point[0] - a[0]) * abx + (point[1] - a[1]) * aby + (point[2] - a[2]) * abz) / ab2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = a[0] + abx * t, cy = a[1] + aby * t, cz = a[2] + abz * t;
  let rx = point[0] - cx, ry = point[1] - cy, rz = point[2] - cz;
  const dist = Math.hypot(rx, ry, rz);
  const limit = capsule.radius + capsule.gap;
  if (dist >= limit) return 0;
  const pen = limit - dist;
  const back = capsule.back;
  if (dist <= 1e-5) {
    const abl = Math.hypot(abx, aby, abz) || 1;
    const ux = abx / abl, uy = aby / abl, uz = abz / abl;
    const hint = back ?? [-1, 0, 0];
    const along = hint[0] * ux + hint[1] * uy + hint[2] * uz;
    rx = hint[0] - ux * along;
    ry = hint[1] - uy * along;
    rz = hint[2] - uz * along;
    if (Math.hypot(rx, ry, rz) <= 1e-5) { rx = uy; ry = -ux; rz = 0; }
  }
  const safe = placeFrom(cx, cy, cz, rx, ry, rz, limit);
  const facing = dist > 1e-5 && back ? (rx * back[0] + ry * back[1] + rz * back[2]) / dist : (back ? -1 : 1);
  if (back && facing < 0.2) {
    const side = facing < 0 ? 0.2 : 0.65;
    const biased = placeFrom(cx, cy, cz, back[0] + rx * side, back[1] + ry * side, back[2] + rz * side, limit);
    if (segmentDistance(biased, a, b) >= limit - 1e-4) {
      point[0] = biased[0]; point[1] = biased[1]; point[2] = biased[2];
      return pen;
    }
  }
  point[0] = safe[0]; point[1] = safe[1]; point[2] = safe[2];
  return pen;
}

export function resolveCapePoint(point, capsules) {
  let moved = 0;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < capsules.length; i++) moved += pushCapsule(point, capsules[i]);
  return moved;
}

export function capePenetration(points, capsules, { skipPinned = 0, width = 25 } = {}) {
  let max = 0, count = 0, id = null;
  for (let i = 0; i < points.length; i++) {
    if (Math.floor(i / width) <= skipPinned) continue;
    const point = points[i];
    let hit = false;
    for (let c = 0; c < capsules.length; c++) {
      const pen = capsules[c].radius - segmentDistance(point, capsules[c].a, capsules[c].b);
      if (pen > max) { max = pen; id = capsules[c].id; }
      if (pen > 0.05) hit = true;
    }
    if (hit) count += 1;
  }
  return { max, count, id };
}

export function poseCapePolicy(joints, axes) {
  if (!axes || (!joints?.spine4 && !joints?.spineupper)) return { ...LOOSE };
  const up = axes.up, forward = axes.forward;
  const upright = up[2];
  const chest = joints.spine4 ?? joints.spineupper;
  let armBack = 0;
  for (const elbow of [joints.elbowL, joints.elbowR]) {
    if (!elbow || !chest) continue;
    const depth = -((elbow[0] - chest[0]) * forward[0] + (elbow[1] - chest[1]) * forward[1] + (elbow[2] - chest[2]) * forward[2]);
    if (depth > armBack) armBack = depth;
  }
  let tuck = 0, lift = 0, swing = LOOSE.swing;
  if (upright < 0.78) {
    const bend = Math.max(0, Math.min(1, (0.78 - upright) / 0.9));
    tuck = bend * 0.8;
    lift = bend * bend * 0.85;
    swing = Math.min(swing, 0.62 - bend * 0.28);
  }
  if (armBack > 2) {
    const reach = Math.max(0, Math.min(1, (armBack - 2) / 9));
    tuck = Math.max(tuck, reach * 0.45);
    swing = Math.min(swing, 0.72 - reach * 0.3);
  }
  return { tuck, lift, swing, upright, armBack };
}

export function emoteCapeOverride(id) {
  const key = typeof id === 'string' ? id : id?.id;
  const found = key ? EMOTES[key] : null;
  return found ? { tuck: found.tuck, lift: found.lift, swing: found.swing } : null;
}

export function mergeCapePolicy(pose, emote) {
  const base = pose ?? LOOSE;
  return {
    tuck: Math.min(1, Math.max(base.tuck || 0, emote?.tuck || 0)),
    lift: Math.min(1, Math.max(base.lift || 0, emote?.lift || 0)),
    swing: Math.min(base.swing ?? LOOSE.swing, emote?.swing ?? Math.PI),
  };
}

export function applyCapePolicy(anchors, policy, { columns = 24, rows = 32, back } = {}) {
  if (!policy || ((policy.tuck || 0) <= 0 && (policy.lift || 0) <= 0)) return anchors;
  const width = columns + 1;
  const collar = anchors[Math.floor(columns / 2)];
  const cx = collar[0], cy = collar[1], cz = collar[2];
  const bx = back?.[0] ?? -1, by = back?.[1] ?? 0, bz = back?.[2] ?? 0;
  for (let i = 0; i < anchors.length; i++) {
    const row = Math.floor(i / width) / rows;
    const point = anchors[i];
    if (policy.lift > 0) {
      const amount = Math.min(1, policy.lift * row * row);
      point[0] = point[0] * (1 - amount) + cx * amount;
      point[1] = point[1] * (1 - amount) + cy * amount;
      point[2] = point[2] * (1 - amount) + cz * amount;
    }
    if (policy.tuck > 0 && row > 0) {
      const amount = policy.tuck * row * (0.6 + row);
      point[0] += bx * amount;
      point[1] += by * amount;
      point[2] += bz * amount;
      point[1] = cy + (point[1] - cy) * (1 - policy.tuck * 0.35 * row);
    }
  }
  return anchors;
}

// Shoulder rows stay one flat yoke. Free rows dent per vertex around the arms.
export function clearCapeAnchors(anchors, capsules, { columns = 24, rows = 32, pinnedRows = 2, back } = {}) {
  const width = columns + 1;
  const unit = back && Math.hypot(back[0], back[1], back[2]) > 0 ? back : null;
  for (let r = 0; r <= rows; r++) {
    const start = r * width;
    if (r <= pinnedRows && unit) {
      let push = 0;
      for (let c = 0; c < width; c++) {
        const point = anchors[start + c];
        const q = [point[0], point[1], point[2]];
        resolveCapePoint(q, capsules);
        const along = (q[0] - point[0]) * unit[0] + (q[1] - point[1]) * unit[1] + (q[2] - point[2]) * unit[2];
        if (along > push) push = along;
      }
      if (push > 0) for (let c = 0; c < width; c++) {
        const point = anchors[start + c];
        point[0] += unit[0] * push;
        point[1] += unit[1] * push;
        point[2] += unit[2] * push;
      }
      // An arm through the yoke is lateral. A pure back shift keeps the row
      // flat, then any vertex still inside the arm is dented out on its own.
      for (let c = 0; c < width; c++) {
        const point = anchors[start + c];
        for (let k = 0; k < capsules.length; k++) if (segmentDistance(point, capsules[k].a, capsules[k].b) < capsules[k].radius) {
          resolveCapePoint(point, capsules);
          break;
        }
      }
    } else for (let c = 0; c < width; c++) resolveCapePoint(anchors[start + c], capsules);
  }
  return anchors;
}

export function clampCapeSwing(point, collar, anchor, maxAngle) {
  if (!(maxAngle < Math.PI - 1e-3)) return 0;
  const ax = anchor[0] - collar[0], ay = anchor[1] - collar[1], az = anchor[2] - collar[2];
  const px = point[0] - collar[0], py = point[1] - collar[1], pz = point[2] - collar[2];
  const al = Math.hypot(ax, ay, az), pl = Math.hypot(px, py, pz);
  if (al < 1e-4 || pl < 1e-4) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * px + ay * py + az * pz) / (al * pl)));
  if (cos >= Math.cos(maxAngle)) return 0;
  const angle = Math.acos(cos);
  const s = Math.sin(angle);
  const adx = ax / al, ady = ay / al, adz = az / al;
  if (s < 1e-5) {
    point[0] = collar[0] + adx * pl;
    point[1] = collar[1] + ady * pl;
    point[2] = collar[2] + adz * pl;
    return maxAngle;
  }
  const t = 1 - maxAngle / angle;
  const k0 = Math.sin((1 - t) * angle) / s;
  const k1 = Math.sin(t * angle) / s;
  let dx = px / pl * k0 + adx * k1, dy = py / pl * k0 + ady * k1, dz = pz / pl * k0 + adz * k1;
  const dl = Math.hypot(dx, dy, dz) || 1;
  point[0] = collar[0] + dx / dl * pl;
  point[1] = collar[1] + dy / dl * pl;
  point[2] = collar[2] + dz / dl * pl;
  return maxAngle;
}

export function poseCapeFrame({ anchors, joints, emote = null, staticPose = false, columns = 24, rows = 32, pinnedRows = 2 } = {}) {
  const built = buildCapeCapsules(joints ?? {});
  const policy = staticPose ? { tuck: 0, lift: 0, swing: Math.PI } : mergeCapePolicy(poseCapePolicy(joints ?? {}, built.axes), emoteCapeOverride(emote));
  applyCapePolicy(anchors, policy, { columns, rows, back: built.axes.back });
  clearCapeAnchors(anchors, built.capsules, { columns, rows, pinnedRows, back: built.axes.back });
  const collar = anchors[Math.floor(columns / 2)].slice();
  const collide = (point, index) => {
    resolveCapePoint(point, built.capsules);
    clampCapeSwing(point, collar, anchors[index], policy.swing);
    // The swing clamp can tug a hem back through an arm. Clearance wins.
    resolveCapePoint(point, built.capsules);
  };
  return { capsules: built.capsules, axes: built.axes, policy, collide, collar };
}

export function settleCapePoints(points, collide, { columns = 24, pinnedRows = 2 } = {}) {
  const width = columns + 1;
  for (let i = 0; i < points.length; i++) if (Math.floor(i / width) > pinnedRows) collide(points[i], i);
  return points;
}

export function capeUsesCloth({ tier = 'high', pointer = false, reducedMotion = false, staticPose = false, stiff = false, crowd = 'full' } = {}) {
  if (stiff || staticPose || pointer || reducedMotion || tier === 'low' || crowd === 'stiff') return false;
  return true;
}

let crowdFrame = -1, crowdSeen = 0, crowdLast = 0;
export function resetCapeCrowd() { crowdFrame = -1; crowdSeen = 0; crowdLast = 0; }
// Last frame's cape count picks one mode for every cape this frame, so a
// lineup does not mix a flowing cape with a board.
export function noteCapeCrowd(now = globalThis.performance?.now?.() ?? 0) {
  const frame = Math.floor(now / 16);
  if (frame !== crowdFrame) { crowdLast = crowdSeen; crowdSeen = 0; crowdFrame = frame; }
  crowdSeen += 1;
  return crowdLast >= 8 ? 'stiff' : crowdLast >= 4 ? 'light' : 'full';
}
