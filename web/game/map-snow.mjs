// Local weather for the two alpine BO maps. A downward map trace gives each
// flake its own roof/ground stop, so precipitation does not pass through rooms.
export function advanceSnowflake(flake, dt, gust) {
  flake.vx += (gust - flake.vx) * Math.min(1, dt * .5);
  flake.vz = Math.max(-100, flake.vz - 14 * dt);
  flake.x += flake.vx * dt;
  flake.y += flake.vy * dt;
  flake.z += flake.vz * dt;
  return flake;
}

export function snowProfile(map = '') {
  const name = String(map).toLowerCase();
  // Keep Array's exposed ridge visibly windier than Summit's sheltered lanes.
  if (/mp_array/.test(name)) return { count: 260, wind: 24, fall: 55, size: 3.2, opacity: .78 };
  if (/mp_mountain|summit/.test(name)) return { count: 215, wind: 14, fall: 48, size: 3.5, opacity: .82 };
  return { count: 210, wind: 17, fall: 50, size: 3.4, opacity: .82 };
}

export function createMapSnow({ THREE, scene, trace, random = Math.random, count = 210, traceBudget = 6, ceiling = null, wind = 17, fall = 50, size = 3.4, opacity = .82 }) {
  count = Math.max(1, Math.min(384, Math.floor(Number(count) || 210)));
  traceBudget = Math.max(1, Math.min(12, Math.floor(Number(traceBudget) || 6)));
  const flakes = Array.from({ length: count }, () => ({}));
  const positions = new Float32Array(count * 3), geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3);
  attribute.setUsage?.(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', attribute);
  // A soft radial flake, not a square point. Created once, not a downloaded asset.
  let sprite = null;
  if (THREE.DataTexture) {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 4, r = Math.hypot((x - 7.5) / 7.5, (y - 7.5) / 7.5);
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 255;
      rgba[i + 3] = Math.round(Math.max(0, 1 - r) ** 1.5 * 255);
    }
    sprite = new THREE.DataTexture(rgba, 16, 16, THREE.RGBAFormat); sprite.needsUpdate = true;
  }
  const material = new THREE.PointsMaterial({ color: 0xd8e5e9, map: sprite, size, transparent: true, opacity, depthWrite: false, sizeAttenuation: true });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false; scene.add(points);
  let time = 0, ready = false, cursor = 0, tick = 0;
  const stats = { particles: count, traceBudget, traces: 0, visible: 0, pending: 0 };
  function respawn(f, player, initial = false) {
    f.x = player[0] + (random() - .5) * 1050;
    f.y = player[1] + (random() - .5) * 1050;
    f.z = player[2] + (initial ? random() * 500 - 80 : 390 + random() * 170);
    f.vx = -8 + random() * 16; f.vy = -12 + random() * 24; f.vz = -fall * (.7 + random() * .7);
    f.pending = true; f.checked = false; f.floor = -Infinity;
  }
  return {
    stats,
    step(dt, player, visible = true) {
      points.visible = visible;
      if (!visible || !Array.isArray(player) || player.length !== 3 || !player.every(Number.isFinite)) return;
      dt = Number.isFinite(dt) ? Math.max(0, Math.min(.1, dt)) : 0; time += dt; tick++;
      const gust = wind + Math.sin(time * .43) * wind * .65;
      for (let i = 0; i < count; i++) {
        const f = flakes[i];
        if (!ready || f.z <= f.floor + 3 || Math.abs(f.x - player[0]) > 680 || Math.abs(f.y - player[1]) > 680) respawn(f, player, !ready);
        advanceSnowflake(f, dt, gust);
        // Wind changes a flake's roof column. Hide it until that new column
        // has been checked; do not reuse a roof height from across the room.
        if (f.checked && Math.hypot(f.x - f.sampleX, f.y - f.sampleY) > 12) f.pending = true;
      }
      stats.traces = stats.visible = stats.pending = 0;
      // Prioritize the player's nearby columns after a teleport, while still
      // filling the wider storm on later frames. Never exceed the trace budget.
      for (const radius of [240, Infinity]) {
        for (let n = 0; n < count && stats.traces < traceBudget; n++) {
          const f = flakes[cursor]; cursor = (cursor + 1) % count;
          if (!f.pending || f.attempted === tick || Math.hypot(f.x - player[0], f.y - player[1]) > radius) continue;
          const sky = Number.isFinite(ceiling) ? Math.max(player[2] + 650, ceiling + 96) : player[2] + 4096;
          const start = [f.x, f.y, sky], end = [f.x, f.y, player[2] - 350];
          let hit = null; stats.traces++; f.attempted = tick;
          try { hit = trace({ start, end, mask: 1 }); } catch { /* hide unknown columns */ }
          f.checked = !!hit && !hit.startSolid && !hit.allSolid && Number.isFinite(hit.fraction) && hit.fraction >= 0 && hit.fraction <= 1;
          if (!f.checked) continue;
          f.floor = hit.fraction < 1 ? start[2] + (end[2] - start[2]) * hit.fraction : player[2] - 350;
          f.sampleX = f.x; f.sampleY = f.y; f.pending = false;
          if (f.z < f.floor + 4) f.z = f.floor + 4 + random() * 150;
        }
      }
      for (let i = 0; i < count; i++) {
        const f = flakes[i], show = f.checked && !f.pending;
        if (show) stats.visible++; else stats.pending++;
        const k = i * 3; positions[k] = f.x; positions[k + 1] = f.y; positions[k + 2] = show ? f.z : -1e6;
      }
      ready = true; attribute.needsUpdate = true;
    },
    dispose() { scene.remove(points); geometry.dispose(); material.dispose(); sprite?.dispose(); },
  };
}
