// Wallbang: a hitscan stops on flesh, concrete, brick and thick metal.
// Thin wood and sheet metal are exited and the bullet continues at reduced damage.
// Exit probes pass skipActors so a player standing against the far side is not
// mistaken for the back face of the wall.

import { allowsSurface, classifySurface, penetrationPower } from './surface-materials.mjs';

const PEN_SCALE = 0.62;
const MAX_SURFACES = 2;

const length = v => Math.hypot(v[0], v[1], v[2]) || 1;
const norm = v => { const l = length(v); return [v[0] / l, v[1] / l, v[2] / l]; };
const add = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function measurePenetration({ trace, entry, dir, mask, budget }) {
  const direction = norm(dir);
  const eps = 0.25;
  const far = add(entry, direction, budget + eps);
  const backEnd = add(entry, direction, eps);
  const back = trace({ start: far, end: backEnd, mask, skipActors: true });
  if (!back || back.startSolid || back.allSolid || back.actor) return null;
  if (back.fraction < 1) {
    const hitPoint = lerp(far, backEnd, back.fraction);
    const thickness = dist(entry, hitPoint);
    if (!(thickness > 0.04) || thickness > budget + 0.08) return null;
    return { thickness, exit: add(hitPoint, direction, eps), thin: false };
  }
  // One face and clear air behind it: a sheet or a fence, not a filled brush.
  return { thickness: Math.min(0.25, budget), exit: add(entry, direction, eps * 2), thin: true };
}

export function tracePenetratingShot({ trace, start, dir, range, mask, weapon, stats = {} }) {
  const direction = norm(dir);
  const power = penetrationPower(weapon, stats);
  const impacts = [];
  let origin = start.slice();
  let remaining = range;
  let scale = 1;
  let penetrated = false;
  for (let layer = 0; layer <= MAX_SURFACES; layer++) {
    const end = add(origin, direction, remaining);
    const hit = trace({ start: origin, end, mask });
    if (!hit || hit.startSolid || !(hit.fraction < 1)) break;
    const traveled = remaining * hit.fraction;
    const point = lerp(origin, end, hit.fraction);
    const surface = classifySurface(hit);
    const distance = range - remaining + traveled;
    const stop = hit.actor || !allowsSurface(power, surface) || layer === MAX_SURFACES;
    if (stop) {
      impacts.push({ ...hit, point, normal: hit.normal?.slice?.() ?? [0, 0, 1], distance, damageScale: scale, penetrated, surface, cosmetic: false });
      break;
    }
    const exit = measurePenetration({ trace, entry: point, dir: direction, mask, budget: surface.budget });
    if (!exit || exit.thickness > surface.budget) {
      impacts.push({ ...hit, point, normal: hit.normal?.slice?.() ?? [0, 0, 1], distance, damageScale: scale, penetrated, surface, cosmetic: false });
      break;
    }
    impacts.push({ ...hit, point, normal: hit.normal?.slice?.() ?? [0, 0, 1], distance, damageScale: 0, penetrated, surface, cosmetic: true });
    const used = traveled + exit.thickness + 0.5;
    remaining -= used;
    if (remaining <= 1) break;
    origin = exit.exit;
    scale *= PEN_SCALE;
    penetrated = true;
  }
  return impacts;
}
