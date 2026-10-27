// Axis-aligned dedicated hulls: 30 units wide, and 30 / 50 / 70 tall for prone,
// crouch and stand. Not animated bone hitboxes. Hitscan may rewind these hulls
// (see hull-history.mjs, capped at 200 ms). Ranked stays off until the posed
// body and this hull agree. Stance comes from Pmove, never from a client hit location.
export function hitPlayerHulls({ start, end }, players) {
  let best = null;
  for (const p of players) {
    const height = p.stance === 'prone' ? 30 : p.stance === 'crouch' ? 50 : 70;
    const mins = [p.position[0] - 15, p.position[1] - 15, p.position[2]], maxs = [p.position[0] + 15, p.position[1] + 15, p.position[2] + height];
    let near = 0, far = 1;
    for (let i = 0; i < 3; i++) {
      const delta = end[i] - start[i];
      if (Math.abs(delta) < 1e-9) { if (start[i] < mins[i] || start[i] > maxs[i]) { near = 2; break; } }
      else { const a = (mins[i] - start[i]) / delta, b = (maxs[i] - start[i]) / delta; near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b)); }
    }
    if (near > far || near < 0 || near > 1 || best && best.fraction <= near) continue;
    const z = start[2] + (end[2] - start[2]) * near - p.position[2];
    best = { actorId: p.id, fraction: near, hitLocation: z > height - 14 ? 'head' : z > height * .45 ? 'torso_upper' : 'torso_lower' };
  }
  return best;
}
