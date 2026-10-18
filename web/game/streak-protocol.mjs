const ownerId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const vec = v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= 65536);

export function streakSnapshot(data, allowedOwner = () => true) {
  if (!Array.isArray(data?.vehicles) || data.vehicles.length > 16) return null;
  const vehicles = [], seen = new Set();
  for (const row of data.vehicles) {
    if (!['rcxd', 'predator'].includes(row?.kind) || !ownerId(row.owner) || !allowedOwner(row.owner) || row.id !== `${row.owner}:${row.kind}` || seen.has(row.id)) return null;
    if (!vec(row.pos) || !vec(row.vel) || !Number.isFinite(row.yaw) || !Number.isFinite(row.age) || row.age < 0 || row.age > 30 || typeof row.alive !== 'boolean') return null;
    if (row.health != null && (!Number.isFinite(row.health) || row.health < 0 || row.health > 150)) return null;
    if (row.team != null && !['allies', 'axis', 'ffa'].includes(row.team) && !/^bot\d{1,3}$/.test(String(row.team))) return null;
    seen.add(row.id);
    vehicles.push({ id: row.id, owner: row.owner, kind: row.kind, pos: row.pos.slice(), vel: row.vel.slice(), yaw: Math.atan2(Math.sin(row.yaw), Math.cos(row.yaw)), age: row.age, alive: row.alive, health: row.health ?? null, team: row.team ?? null });
  }
  return { vehicles };
}

export function streakHitMessage(data) {
  if (!ownerId(data?.owner) || data.id !== `${data.owner}:rcxd` || !Number.isFinite(data.damage) || data.damage <= 0) return null;
  return { id: data.id, owner: data.owner, damage: Math.min(200, data.damage) };
}
