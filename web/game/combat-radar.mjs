// Classic radar: teammates always, enemies only while a UAV is up, plus a
// short red blip when someone fires an unsuppressed gun.

export function createRadarState() {
  const shots = [];
  return {
    noise({ x, z, time, suppressed = false, id = '' }) {
      if (suppressed || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(time)) return false;
      shots.push({ x, z, id, until: time + 1.6 });
      if (shots.length > 32) shots.shift();
      return true;
    },
    markers({ player, enemies = [], friendlies = [], uav = false, time = 0, smokes = [] }) {
      const live = shots.filter(s => s.until > time);
      shots.length = 0; shots.push(...live);
      const hidden = p => smokes.some(s => Math.hypot(s.x - p.x, s.z - p.z) < (s.radius ?? 240));
      const marks = [];
      for (const f of friendlies) if (f && !f.dead) marks.push({ x: f.x, z: f.z, kind: 'friendly' });
      for (const e of enemies) {
        if (!e || e.dead) continue;
        if (uav && !hidden(e)) marks.push({ x: e.x, z: e.z, kind: 'uav' });
      }
      for (const s of live) {
        if (hidden(s)) continue;
        const owned = enemies.some(e => e && (e.id === s.id || (Math.hypot(e.x - s.x, e.z - s.z) < 8)));
        if (owned && uav) continue;
        marks.push({ x: s.x, z: s.z, kind: 'noise', life: Math.max(0, s.until - time) });
      }
      return { player, marks };
    },
  };
}

export function drawRadar(ctx, { size = 160, player, yaw = 0, marks = [], range = 1800, uav = false, sweep = 0 }) {
  if (!ctx || !player) return;
  const half = size / 2, scale = (half - 10) / range;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath(); ctx.arc(half, half, half - 2, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#07140ecc'; ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#8eae7833'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(half, half, (half - 10) * 0.5, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(half, half, half - 8, 0, Math.PI * 2); ctx.stroke();
  if (uav) {
    ctx.strokeStyle = '#d6ef9a55'; ctx.beginPath();
    ctx.arc(half, half, half - 8, sweep, sweep + 0.7); ctx.stroke();
  }
  ctx.translate(half, half); ctx.rotate(-yaw);
  const dot = (x, z, color, r) => {
    const px = (z - player.z) * scale, pz = -(x - player.x) * scale;
    if (px * px + pz * pz > (half - 8) ** 2) return;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, pz, r, 0, Math.PI * 2); ctx.fill();
  };
  for (const m of marks) {
    if (m.kind === 'friendly') dot(m.x, m.z, '#8fd0ff', 3.2);
    else if (m.kind === 'uav') dot(m.x, m.z, '#ff5a4a', 3.4);
    else dot(m.x, m.z, `rgba(255,70,60,${0.45 + 0.55 * Math.min(1, (m.life ?? 1) / 1.6)})`, 4.2);
  }
  ctx.restore();
  ctx.fillStyle = '#e7f6c8';
  ctx.beginPath(); ctx.moveTo(half, half - 7); ctx.lineTo(half - 5, half + 6); ctx.lineTo(half + 5, half + 6); ctx.fill();
  ctx.strokeStyle = '#cfe6b288'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(half, half, half - 2, 0, Math.PI * 2); ctx.stroke();
}
