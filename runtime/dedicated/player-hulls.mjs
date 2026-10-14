// Provisional dedicated player hulls. Not animated bone hitboxes; ranked stays
// disabled until animation parity/rewind is in place. Stance changes are owned
// by Pmove and affect the hull, never by a client-provided hit location.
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
