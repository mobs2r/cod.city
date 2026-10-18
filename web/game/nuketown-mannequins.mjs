import { characterAsProp } from './native-scene-props.mjs';

const vec = value => String(value ?? '0 0 0').trim().split(/\s+/).map(Number);
const idOf = e => `mannequin:${e.index}`;
const partsOf = name => {
  const base = name.replace(/_d0$/, '');
  const donor = base.endsWith('female_03') ? base.replace('female_03', 'female_02') : base;
  return ['head', 'arm_left', 'arm_right'].map(part => `${donor}_${part}`);
};

function intercept(start, end, origin) {
  const low = [origin[0] - 17, origin[1] - 17, origin[2]], high = [origin[0] + 17, origin[1] + 17, origin[2] + 83];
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
    id: idOf({ index }), name: e.model, origin: vec(e.origin), angles: vec(e.angles), visual: placed.get(e), broken: false,
  }));
  const byId = new Map(bodies.map(b => [b.id, b])), pieces = [], models = new Map();
  let disposed = false;
  async function breakApart(body, hit) {
    const direction = hit.normal ?? [1, 0, 0];
    for (const [index, name] of partsOf(body.name).entries()) {
      try {
        if (!models.has(name)) models.set(name, session.loadProp(name));
        const model = await models.get(name);
        if (disposed) return;
        const visual = renderer.addProp(characterAsProp(model));
        const origin = body.origin.map((n, i) => n + (i === 2 ? index === 0 ? 68 : 49 : i === 0 ? index === 1 ? -10 : index === 2 ? 10 : 0 : 0));
        pieces.push({ visual, origin, angles: body.angles.slice(), velocity: [direction[0] * 130 + (index - 1) * 65, direction[1] * 130 + (1 - index) * 45, 180 + index * 38], floor: body.origin[2] + 3, age: 0 });
      } catch { /* Some variants lack a separate resident part model. */ }
    }
  }
  return {
    get count() { return bodies.length; },
    trace(request, worldHit) {
      if (request.skipActors || worldHit?.startSolid) return worldHit;
      let best = worldHit;
      for (const body of bodies) {
        if (body.broken) continue;
        const hit = intercept(request.start, request.end, body.origin);
        if (hit && hit.fraction < (best?.fraction ?? 1)) best = { ...(worldHit ?? {}), ...hit, entity: body.id, material: 'plastic', surfaceFlags: 0x100, startSolid: false, allSolid: false };
      }
      return best;
    },
    hit(hit, remote = false) {
      const body = byId.get(hit?.entity);
      if (!body || body.broken || hit.cosmetic) return false;
      body.broken = true;
      body.visual.setPose(body.origin, body.angles, false);
      onBreak({ id: body.id, name: body.name, origin: body.origin.slice(), point: hit.point, remote });
      void breakApart(body, hit);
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
