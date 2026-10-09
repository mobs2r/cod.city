// Clip sizes and reload/ADS timings are read from locally decoded Wii headers.
// Damage, fire rates, recoil, reserve ammo and AI tuning are prototype values.
export const WEAPONS = [
  { id: 'm1911_zm', name: 'M1911', kind: 'pistol', clip: 8, reserve: 80, reload: 1.63, emptyReload: 1.8, ads: .1, damage: 34, interval: .19, recoil: .025, automatic: false, color: 0x555d5a },
  { id: 'ak47_zm', name: 'AK-47', kind: 'rifle', clip: 30, reserve: 210, reload: 2.5, emptyReload: 3.25, ads: .25, damage: 38, interval: .105, recoil: .022, automatic: true, color: 0x855338 },
  { id: 'mp5k_zm', name: 'MP5K', kind: 'smg', clip: 30, reserve: 180, reload: 2.9, emptyReload: 3.2, ads: .2, damage: 26, interval: .073, recoil: .014, automatic: true, color: 0x354443 },
  { id: 'ray_gun_zm', name: 'RAY GUN', kind: 'ray', clip: 20, reserve: 160, reload: 3, emptyReload: 2, ads: .245, damage: 180, interval: .28, recoil: .035, automatic: false, color: 0x61b684 },
  { id: 'thundergun_zm', name: 'THUNDER GUN', kind: 'thunder', clip: 2, reserve: 12, reload: 2.1, emptyReload: 2, ads: .4, damage: 2000, interval: .9, recoil: .09, automatic: false, color: 0x678995 },
];

export function makeWeapon(definition) {
  return { definition, ammo: definition.clip, reserve: definition.reserve, reloadLeft: 0, reloadDuration: 0, cooldown: 0 };
}

export function beginReload(weapon) {
  if (weapon.reloadLeft > 0 || weapon.ammo >= weapon.definition.clip || weapon.reserve <= 0) return false;
  weapon.reloadDuration = weapon.ammo ? weapon.definition.reload : weapon.definition.emptyReload;
  weapon.reloadLeft = weapon.reloadDuration;
  return true;
}

export function updateWeapon(weapon, dt) {
  weapon.cooldown = Math.max(0, weapon.cooldown - dt);
  if (weapon.reloadLeft <= 0) return;
  weapon.reloadLeft -= dt;
  if (weapon.reloadLeft <= 0) {
    const amount = Math.min(weapon.definition.clip - weapon.ammo, weapon.reserve);
    weapon.ammo += amount;
    weapon.reserve -= amount;
    weapon.reloadLeft = 0;
  }
}

export function consumeShot(weapon) {
  if (weapon.reloadLeft > 0 || weapon.cooldown > 0 || weapon.ammo <= 0) return false;
  weapon.ammo--;
  weapon.cooldown = weapon.definition.interval;
  return true;
}

export function zombieWave(round) {
  return { count: Math.min(45, 4 + round * 2), health: 100 + (round - 1) * 35, speed: Math.min(3.4, .8 + round * .14) };
}

export function canOccupy(x, z, radius, obstacles) {
  return obstacles.every(box => x + radius <= box.minX || x - radius >= box.maxX || z + radius <= box.minZ || z - radius >= box.maxZ);
}

// Four-neighbour breadth-first search; actors follow cell centres around cover.
export function findPath(start, goal, obstacles, radius = .38) {
  const size = 38, origin = -19;
  const cell = point => [Math.max(0, Math.min(size - 1, Math.floor(point.x - origin))), Math.max(0, Math.min(size - 1, Math.floor(point.z - origin)))];
  const [sx, sz] = cell(start), [gx, gz] = cell(goal);
  const key = (x, z) => z * size + x;
  const parent = new Int32Array(size * size).fill(-1);
  const first = key(sx, sz), last = key(gx, gz);
  parent[first] = first;
  const queue = [first];
  for (let head = 0; head < queue.length && parent[last] < 0; head++) {
    const current = queue[head], x = current % size, z = Math.floor(current / size);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= size || nz >= size) continue;
      const next = key(nx, nz);
      if (parent[next] >= 0 || !canOccupy(origin + nx + .5, origin + nz + .5, radius, obstacles)) continue;
      parent[next] = current; queue.push(next);
    }
  }
  if (parent[last] < 0) return [];
  const path = [];
  for (let current = last; current !== first; current = parent[current]) path.push({ x: origin + current % size + .5, z: origin + Math.floor(current / size) + .5 });
  return path.reverse();
}
