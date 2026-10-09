// Swept AABB for new power-hub access gates. Original world traces still win
// whenever they hit sooner. The same gate test is used for players and AI links.
export function gateIntersection(request, bounds) {
  const { start, end, mins = [0, 0, 0], maxs = [0, 0, 0] } = request;
  let near = 0, far = 1, axis = 0, sign = 1, inside = true;
  for (let i = 0; i < 3; i++) {
    const lo = bounds.mins[i] - maxs[i], hi = bounds.maxs[i] - mins[i], delta = end[i] - start[i];
    if (start[i] < lo || start[i] > hi) inside = false;
    if (Math.abs(delta) < 1e-8) { if (start[i] < lo || start[i] > hi) return null; continue; }
    let a = (lo - start[i]) / delta, b = (hi - start[i]) / delta; if (a > b) [a, b] = [b, a];
    if (a > near) { near = a; axis = i; sign = delta > 0 ? -1 : 1; }
    far = Math.min(far, b); if (near > far) return null;
  }
  if (near > 1 || far <= 0) return null; // touching a face and moving away is free
  const normal = [0, 0, 0]; normal[axis] = sign;
  return { fraction: inside ? 0 : near, normal, startSolid: inside, allSolid: inside && far >= 1, contents: 1, surfaceFlags: 0, entity: 'sector_gate' };
}
