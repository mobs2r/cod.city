// Third-person emote camera. The collision probe keeps the camera on the
// player's side of nearby walls; gameplay aim and the authoritative player
// position remain unchanged.
export function emoteCameraPose(position, viewForward, trace = null) {
  if (!Array.isArray(position) || position.length < 3 || !Array.isArray(viewForward) || viewForward.length < 2) return null;
  const length = Math.hypot(viewForward[0], viewForward[1]) || 1;
  const x = viewForward[0] / length, y = viewForward[1] / length;
  const target = [position[0], position[1], position[2] + 41];
  const desired = [target[0] - x * 142 + y * 20, target[1] - y * 142 - x * 20, target[2] + 28];
  let fraction = 1;
  if (trace) {
    try {
      const hit = trace({ start: target, end: desired, mins: [-3, -3, -3], maxs: [3, 3, 3], mask: 0x2810011, skipActors: true });
      // A zero-length look vector would leave the third-person camera with
      // undefined orientation inside the operator. Keep a small, visible
      // offset if the trace begins inside map collision.
      if (hit?.startSolid) fraction = .08;
      else if (Number.isFinite(hit?.fraction)) fraction = Math.max(0, Math.min(1, hit.fraction - .045));
    } catch { /* Preserve the camera if a map has no camera collision. */ }
  }
  const camera = target.map((n, i) => n + (desired[i] - n) * fraction);
  const delta = target.map((n, i) => n - camera[i]);
  const distance = Math.hypot(...delta) || 1;
  return { position: camera, forward: delta.map(n => n / distance), target, distance };
}
