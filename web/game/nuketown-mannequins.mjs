import { characterAsProp } from './native-scene-props.mjs';

const vec = value => String(value ?? '0 0 0').trim().split(/\s+/).map(Number);
const idOf = e => `mannequin:${e.index}`;
const partsOf = name => {
  const base = name.replace(/_d0$/, '');
  const donor = base.endsWith('female_03') ? base.replace('female_03', 'female_02') : base;
  return Object.fromEntries(['head', 'arm_left', 'arm_right'].map(part => [part, `${donor}_${part}`]));
};

// The retail d0 XModel has four separate surfaces: the long torso/legs mesh,
// head and two arms. Keep the first in place and hide each detachable surface
// independently. Its part XModels are only the flying debris, not replacements.
export function mannequinSurfaces(visual) {
  const meshes = visual?.group?.children?.filter(child => child.geometry?.attributes?.position) ?? [];
  if (meshes.length < 4) return null;
  const bounds = meshes.map(mesh => { mesh.geometry.computeBoundingBox(); const { min, max } = mesh.geometry.boundingBox; return {
    mesh, low: [min.x, min.y, min.z], high: [max.x, max.y, max.z],
    center: [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2], height: max.z - min.z,
  }; });
  const body = bounds.reduce((best, entry) => entry.height > best.height ? entry : best);
  const detachable = bounds.filter(entry => entry !== body);
  const head = detachable.reduce((best, entry) => entry.center[2] > best.center[2] ? entry : best);
  const arms = detachable.filter(entry => entry !== head).sort((a, b) => b.center[1] - a.center[1]);
  return { body, head, arm_left: arms[0], arm_right: arms[1] };
}

const toLocal = (point, body) => {
  const yaw = body.angles[1] * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw), x = point[0] - body.origin[0], y = point[1] - body.origin[1];
  return [x * c + y * s, -x * s + y * c, point[2] - body.origin[2]];
};
const toWorld = (point, body) => {
  const yaw = body.angles[1] * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw);
  return [body.origin[0] + point[0] * c - point[1] * s, body.origin[1] + point[0] * s + point[1] * c, body.origin[2] + point[2]];
};
const normalToWorld = (normal, body) => {
  const yaw = body.angles[1] * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw);
  return [normal[0] * c - normal[1] * s, normal[0] * s + normal[1] * c, normal[2]];
};
const HITBOX = {
  head: { low: [-7, -7, 62], high: [7, 7, 75] },
  arm_left: { low: [-5, 3, 35], high: [19, 13, 62] },
  arm_right: { low: [-5, -13, 35], high: [19, -3, 62] },
  body: { low: [-8, -7, 0], high: [8, 7, 63] },
};
function intercept(start, end, low, high) {
  let enter = 0, leave = 1, axis = 2, sign = 1;
  for (let i = 0; i < 3; i++) {
    const delta = end[i] - start[i];
    if (Math.abs(delta) < 1e-9) { if (start[i] < low[i] || start[i] > high[i]) return null; continue; }
    const a = (low[i] - start[i]) / delta, b = (high[i] - start[i]) / delta, t = Math.min(a, b);
    if (t > enter) { enter = t; axis = i; sign = delta > 0 ? -1 : 1; }
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return null;
  }
  if (enter <= 0 || enter >= 1) return null;
  const normal = [0, 0, 0]; normal[axis] = sign;
  return { fraction: enter, normal };
}

export function createNuketownMannequins({ entities, placed, session, renderer, onBreak = () => {} }) {
  const bodies = (entities ?? []).filter(e => e.classname === 'script_model' && /^dest_mp_nuked_(male|female)_\d+_d0$/.test(e.model ?? '') && placed.has(e)).map((e, index) => ({
    id: idOf({ index }), name: e.model, origin: vec(e.origin), angles: vec(e.angles), visual: placed.get(e), missing: new Set(), surfaces: mannequinSurfaces(placed.get(e)),
  }));
  const byId = new Map(bodies.map(b => [b.id, b])), pieces = [], models = new Map();
  let disposed = false;
  async function breakApart(body, part, hit) {
    const direction = hit.normal ?? [1, 0, 0];
    const name = partsOf(body.name)[part];
    try {
      if (!models.has(name)) models.set(name, session.loadProp(name));
      const model = await models.get(name);
      if (disposed) return;
      const visual = renderer.addProp(characterAsProp(model));
      const fallback = part === 'head' ? [0, 0, 67] : part === 'arm_left' ? [5, 7, 48] : [5, -8, 49];
      const origin = toWorld(body.surfaces?.[part]?.center ?? fallback, body);
      pieces.push({ visual, origin, angles: body.angles.slice(), velocity: [direction[0] * 130 + (part === 'arm_left' ? -65 : 65), direction[1] * 130 + (part === 'arm_right' ? -45 : 45), part === 'head' ? 220 : 180], floor: body.origin[2] + 3, age: 0 });
    } catch { /* Some variants lack a separate resident part model. */ }
  }
  return {
    get count() { return bodies.length; },
    trace(request, worldHit) {
      if (request.skipActors || worldHit?.startSolid) return worldHit;
      let best = worldHit;
      for (const body of bodies) {
        const start = toLocal(request.start, body), end = toLocal(request.end, body);
        // Each retail mannequin variant has different limb/head heights.
        // Trace its actual surface bounds, not one male-sized box for all 28.
        // A head/arm overlaps the broad torso bounds; prefer the detachable
        // surface whenever the ray intersects one. Torso/legs stay planted.
        let detachable = null, torso = null;
        for (const part of ['head', 'arm_left', 'arm_right', 'body']) {
          if (body.missing.has(part)) continue;
          const surface = body.surfaces?.[part], padding = surface ? 1.25 : 0;
          const low = (surface?.low ?? HITBOX[part].low).map(n => n - padding);
          const high = (surface?.high ?? HITBOX[part].high).map(n => n + padding);
          const hit = intercept(start, end, low, high);
          if (!hit) continue;
          const candidate = { ...hit, part };
          if (part === 'body') torso = candidate;
          else if (!detachable || hit.fraction < detachable.fraction) detachable = candidate;
        }
        const hit = detachable ?? torso;
        if (hit && hit.fraction < (best?.fraction ?? 1)) best = { ...(worldHit ?? {}), ...hit, normal: normalToWorld(hit.normal, body), entity: body.id, material: 'plastic', surfaceFlags: 0x100, startSolid: false, allSolid: false };
      }
      return best;
    },
    hit(hit, remote = false) {
      const body = byId.get(hit?.entity);
      const part = hit.part;
      if (!body || !['head', 'arm_left', 'arm_right'].includes(part) || body.missing.has(part) || hit.cosmetic) return false;
      body.missing.add(part);
      if (body.surfaces?.[part]) body.surfaces[part].mesh.visible = false;
      onBreak({ id: body.id, part, name: body.name, origin: body.origin.slice(), point: hit.point, remote });
      void breakApart(body, part, hit);
      return true;
    },
    step(dt) {
      dt = Math.max(0, Math.min(dt, .1));
      for (let i = pieces.length - 1; i >= 0; i--) {
        const p = pieces[i]; p.age += dt;
        if (p.age >= 5) { p.visual.remove(); pieces.splice(i, 1); continue; }
        p.velocity[2] -= 500 * dt;
        for (let k = 0; k < 3; k++) p.origin[k] += p.velocity[k] * dt;
        if (p.origin[2] < p.floor) { p.origin[2] = p.floor; p.velocity[2] = Math.abs(p.velocity[2]) * .22; p.velocity[0] *= .7; p.velocity[1] *= .7; }
        p.angles[0] += dt * 280; p.angles[1] += dt * 190;
        p.visual.setPose(p.origin, p.angles);
      }
    },
    dispose() { disposed = true; for (const p of pieces) p.visual.remove(); pieces.length = 0; },
  };
}
