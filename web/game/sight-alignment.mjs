// Iron-sight correction in viewmodel space (X forward, Y left, Z up).
// The rear-sight and front-sight points are brought onto the camera ray so
// each weapon's own mesh, not one shared offset, decides the aim.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = v => { const n = Math.hypot(v[0], v[1], v[2]); return n ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0]; };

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

export function applyQuat(q, v) {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]), ty = 2 * (qz * v[0] - qx * v[2]), tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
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

// Highest point in the rear third is the rear sight; highest in the front
// sixth is the front sight. That is the line the eye should look down.
export function sightLineFromPoints(points, targetYZ = [0, 0]) {
  if (!points || points.length < 8) return null;
  let minX = Infinity, maxX = -Infinity;
  for (const p of points) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; }
  const span = maxX - minX;
  if (span < 1.5) return null;
  const rearCut = minX + span * .32, frontCut = maxX - span * .16;
  let rear = null, front = null;
  for (const p of points) {
    if (p[0] <= rearCut && (!rear || p[2] > rear[2])) rear = p;
    if (p[0] >= frontCut && (!front || p[2] > front[2])) front = p;
  }
  return alignSightLine(rear, front, targetYZ);
}
