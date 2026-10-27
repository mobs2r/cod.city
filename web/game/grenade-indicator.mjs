// Screen-space grenade warning. A live grenade inside the radius gets an icon
// and an arrow aimed at it. Distance fades the mark. Low quality and the Wii
// pointer keep a large, high-contrast mark so it stays readable.

export const GRENADE_WARN_RADIUS = 880;

export function grenadeBearing(forward, right, from, to) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const flat = Math.hypot(dx, dy);
  if (flat < 1) return { angle: 0, distance: Math.hypot(dx, dy, (to[2] ?? 0) - (from[2] ?? 0)) };
  const fx = forward?.[0] ?? 1, fy = forward?.[1] ?? 0;
  const rx = right?.[0] ?? 0, ry = right?.[1] ?? -1;
  const ahead = (dx * fx + dy * fy) / flat;
  const side = (dx * rx + dy * ry) / flat;
  return { angle: Math.atan2(side, ahead), distance: Math.hypot(dx, dy, (to[2] ?? 0) - (from[2] ?? 0)) };
}

export function layoutGrenadeIndicators({ camera, grenades = [], width = 1280, height = 720, radius = GRENADE_WARN_RADIUS, lowQuality = false } = {}) {
  const eye = camera?.position ?? [0, 0, 0];
  const forward = camera?.forward ?? [1, 0, 0];
  const yaw = camera?.yaw ?? 0;
  const right = camera?.right ?? [Math.sin(yaw), -Math.cos(yaw), 0];
  const cx = width * 0.5, cy = height * 0.5;
  const ring = Math.max(72, Math.min(width, height) * (lowQuality ? 0.34 : 0.28));
  const marks = [];
  for (const grenade of grenades) {
    const pos = grenade.pos ?? grenade.position;
    if (!pos || pos.length < 3) continue;
    const bear = grenadeBearing(forward, right, eye, pos);
    if (!(bear.distance > 8) || bear.distance > radius) continue;
    const fade = 1 - bear.distance / radius;
    const alpha = lowQuality ? Math.max(0.78, Math.min(1, 0.55 + fade)) : Math.max(0.28, Math.min(1, fade));
    marks.push({
      id: grenade.id,
      name: grenade.name ?? 'Grenade',
      slot: grenade.slot ?? 'lethal',
      distance: bear.distance,
      angle: bear.angle,
      alpha,
      x: cx + Math.sin(bear.angle) * ring,
      y: cy - Math.cos(bear.angle) * ring,
      size: lowQuality ? 48 : 32,
      lowQuality,
    });
  }
  marks.sort((a, b) => a.distance - b.distance);
  return marks;
}
