// Trigger volumes from the original map data for AI scripts (world.triggers):
// a trigger entity (trigger_multiple / trigger_radius / trigger_use / ...)
// names its brush model "*N"; the bounds are that submodel's original mins /
// maxs from the GfxWorld brush-model table, placed at the entity origin (and
// yaw, when the entity is rotated). trigger_radius entities have no brush:
// their volume is the original radius/height keys.
const vec3 = s => { const v = String(s ?? '0 0 0').trim().split(/\s+/).map(Number); return v.length === 3 && v.every(Number.isFinite) ? v : [0, 0, 0]; };

export function createMapTriggers({ entities = [], brushModels = [] } = {}) {
  const list = [];
  entities.forEach((e, index) => {
    if (!/^trigger_/.test(e.classname ?? '')) return;
    const origin = vec3(e.origin), yaw = vec3(e.angles)[1];
    let mins = null, maxs = null, kind = 'brush', model = null;
    const m = /^\*(\d+)$/.exec(e.model ?? '');
    if (m && brushModels[Number(m[1])]) {
      model = Number(m[1]); const b = brushModels[model];
      // Rotated triggers: the axis-aligned box around the rotated local box.
      const r = yaw * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), xs = [], ys = [];
      for (const x of [b.mins[0], b.maxs[0]]) for (const y of [b.mins[1], b.maxs[1]]) { xs.push(origin[0] + x * c - y * s); ys.push(origin[1] + x * s + y * c); }
      mins = [Math.min(...xs), Math.min(...ys), origin[2] + b.mins[2]]; maxs = [Math.max(...xs), Math.max(...ys), origin[2] + b.maxs[2]];
    } else if (e.classname === 'trigger_radius' && Number.isFinite(Number(e.radius))) {
      kind = 'radius'; const radius = Number(e.radius), height = Number.isFinite(Number(e.height)) ? Number(e.height) : 0;
      mins = [origin[0] - radius, origin[1] - radius, origin[2]]; maxs = [origin[0] + radius, origin[1] + radius, origin[2] + height];
    } else return;
    list.push(Object.freeze({ index, entity: index, classname: e.classname, targetname: e.targetname ?? null, target: e.target ?? null, script_noteworthy: e.script_noteworthy ?? null, kind, model, origin, yaw, mins, maxs, radius: kind === 'radius' ? Number(e.radius) : null, height: kind === 'radius' ? Number(e.height ?? 0) : null }));
  });
  const byName = new Map(); for (const t of list) if (t.targetname) { if (!byName.has(t.targetname)) byName.set(t.targetname, []); byName.get(t.targetname).push(t); }
  const resolve = key => typeof key === 'number' ? list.filter(t => t.index === key) : byName.get(key) ?? [];
  const inside = (t, p) => {
    if (t.kind === 'radius') return Math.hypot(p[0] - t.origin[0], p[1] - t.origin[1]) <= t.radius && p[2] >= t.origin[2] && p[2] <= t.origin[2] + t.height;
    return p[0] >= t.mins[0] && p[0] <= t.maxs[0] && p[1] >= t.mins[1] && p[1] <= t.maxs[1] && p[2] >= t.mins[2] && p[2] <= t.maxs[2];
  };
  return {
    // get(targetname | entity index) -> the first matching trigger, or null.
    get(key) { return resolve(key)[0] ?? null; },
    // every trigger with that targetname (scripts often reuse one name).
    getAll(key) { return resolve(key); },
    all(classname = null) { return classname ? list.filter(t => t.classname === classname) : list.slice(); },
    // true when the point is inside any trigger with that targetname/index.
    containsPoint(key, point) { return Array.isArray(point) && point.length === 3 && resolve(key).some(t => inside(t, point)); },
    get count() { return list.length; },
  };
}
