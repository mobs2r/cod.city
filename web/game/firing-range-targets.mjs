// The Firing Range pop-up targets are original script_brushmodels. Keep their
// draw and collision transforms together so a moving target can actually be hit.
const vec = value => String(value ?? '0 0 0').trim().split(/\s+/).map(Number);
const smooth = t => t * t * (3 - 2 * t);

export function createFiringRangeTargets({ entities, clip, visuals, THREE = null, scene = null, onHit = () => {} }) {
  const targets = (entities ?? []).filter(e => e.classname === 'script_brushmodel' && /target/i.test(e.targetname ?? '') && /^\*\d+$/.test(e.model ?? '')).map((e, index) => {
    const model = Number(e.model.slice(1)), origin = vec(e.origin), angles = vec(e.angles);
    return { id: `brush:${model}`, model, name: e.targetname, origin, angles, visual: visuals.get(model), phase: index * 1.37, down: 0 };
  }).filter(t => t.visual && t.origin.every(Number.isFinite) && t.angles.every(Number.isFinite));
  const byId = new Map(targets.map(t => [t.id, t]));
  const light = THREE && scene ? new THREE.PointLight(0xffdb9c, 0, 175, 2) : null;
  if (light) scene.add(light);
  let time = 0, flash = 0;
  function pose(t) {
    // A restrained left/right rail movement stays on the authored target lane.
    const sway = Math.sin(time * 1.2 + t.phase) * 7;
    const origin = [t.origin[0] + sway, t.origin[1], t.origin[2]];
    const fold = t.down > 0 ? 78 * smooth(Math.min(1, t.down / .16)) : 0;
    const angles = [t.angles[0] + fold, t.angles[1], t.angles[2]];
    t.visual.setPose(origin, angles, true);
    clip.set(t.id, { origin, angles, solid: t.down <= 0 });
  }
  return {
    get count() { return targets.length; },
    hit(hit, remote = false) {
      const t = byId.get(hit?.entity);
      if (!t || t.down > 0) return false;
      t.down = .9;
      clip.set(t.id, { solid: false });
      const point = hit.point ?? [t.origin[0], t.origin[1], t.origin[2] + 42], normal = hit.normal ?? [0, 0, 1];
      if (light) { light.position.set(...point); flash = .14; light.intensity = 7; }
      onHit({ id: t.id, name: t.name, model: t.model, point, normal, remote });
      return true;
    },
    step(dt) {
      time += Math.max(0, Math.min(dt, .1));
      if (flash > 0) { flash = Math.max(0, flash - dt); if (light) light.intensity = 7 * flash / .14; }
      for (const t of targets) {
        if (t.down > 0) t.down = Math.max(0, t.down - dt);
        pose(t);
      }
    },
    dispose() { if (light) scene.remove(light); },
  };
}
