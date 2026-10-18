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

export function createMapSnow({ THREE, scene, trace, random = Math.random, count = 210 }) {
  const flakes = Array.from({ length: count }, () => ({}));
  const positions = new Float32Array(count * 3), geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3);
  attribute.setUsage?.(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', attribute);
  const material = new THREE.PointsMaterial({ color: 0xd8e5e9, size: 2.6, transparent: true, opacity: .78, depthWrite: false, sizeAttenuation: true });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false; scene.add(points);
  let time = 0, ready = false;
  function respawn(f, player, initial = false) {
    f.x = player[0] + (random() - .5) * 1050;
    f.y = player[1] + (random() - .5) * 1050;
    f.z = player[2] + (initial ? random() * 500 - 80 : 390 + random() * 170);
    f.vx = -8 + random() * 16; f.vy = -12 + random() * 24; f.vz = -40 - random() * 45;
    const start = [f.x, f.y, player[2] + 650], end = [f.x, f.y, player[2] - 350];
    const hit = trace({ start, end, mask: 1 });
    f.floor = hit && !hit.startSolid && hit.fraction < 1 ? start[2] + (end[2] - start[2]) * hit.fraction : player[2] - 160;
    // A flake that spawned below a roof is placed above it, never indoors.
    if (f.z < f.floor + 4) f.z = f.floor + 4 + random() * 150;
  }
  return {
    step(dt, player, visible = true) {
      points.visible = visible;
      if (!visible || !player) return;
      dt = Math.max(0, Math.min(.1, dt)); time += dt;
      const gust = 17 + Math.sin(time * .43) * 13;
      for (let i = 0; i < count; i++) {
        const f = flakes[i];
        if (!ready || f.z <= f.floor + 3 || Math.abs(f.x - player[0]) > 680 || Math.abs(f.y - player[1]) > 680) respawn(f, player, !ready);
        advanceSnowflake(f, dt, gust);
        const k = i * 3; positions[k] = f.x; positions[k + 1] = f.y; positions[k + 2] = f.z;
      }
      ready = true; attribute.needsUpdate = true;
    },
    dispose() { scene.remove(points); geometry.dispose(); material.dispose(); },
  };
}
