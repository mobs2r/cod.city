// Brush entity clipping for the Kino preview: the original world CM_BoxTrace,
// then every solid script_brushmodel whose world bounds overlap the sweep is
// traced with the original CM_TransformedBoxTrace at its current origin and
// angles. Results combine as SV_ClipMoveToEntities does: a nearer hit,
// startsolid or allsolid replaces the trace; startsolid is sticky. The brush
// contents (playerclip, monsterclip, solid...) are filtered by the original
// trace mask, so clips that only stop zombies do not stop the player.

function worldBounds(local, origin, angles, axisOf) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const { forward: f, right: r, up: u } = axisOf(angles), left = r.map(n => -n);
  for (let c = 0; c < 8; c++) {
    const p = [c & 1 ? local.maxs[0] : local.mins[0], c & 2 ? local.maxs[1] : local.mins[1], c & 4 ? local.maxs[2] : local.mins[2]];
    for (let i = 0; i < 3; i++) { const v = origin[i] + f[i] * p[0] + left[i] * p[1] + u[i] * p[2]; lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); }
  }
  return { mins: lo, maxs: hi };
}

export function createEntityCollision({ traceWorld, traceModel, brushModels = [], anglesToAxis }) {
  const local = new Map(brushModels.map(m => [m.index, m])), entities = new Map(), boxes=new Map();
  const place = e => {
    const m = local.get(e.model);
    // Surface-less clip submodels may carry empty gfx bounds: always test those.
    const empty = !m || m.mins.every((v, i) => v === 0 && m.maxs[i] === 0);
    e.bounds = empty ? null : worldBounds(m, e.origin, e.angles, anglesToAxis);
  };
  return {
    addBox(id,bounds){boxes.set(id,bounds);},
    remove(id){entities.delete(id);boxes.delete(id);},
    add(id, { model, origin, angles = [0, 0, 0], solid = true }) { const e = { id, model, origin: origin.slice(), angles: angles.slice(), solid }; place(e); entities.set(id, e); return e; },
    set(id, { origin, angles, solid }) {
      const e = entities.get(id); if (!e) return;
      if (origin) e.origin = origin.slice(); if (angles) e.angles = angles.slice(); if (solid !== undefined) e.solid = solid;
      if (origin || angles) place(e);
    },
    get(id) { return entities.get(id); },
    // IsTouching for a player box (used by door_solid_thread).
    touching(id, position, mins, maxs) {
      const e = entities.get(id); if (!e) return false;
      return traceModel({ model: e.model, start: position, end: position, mins, maxs, mask: 0xffffffff, origin: e.origin, angles: e.angles }).startSolid;
    },
    trace(request) {
      let best = { ...traceWorld(request), entity: null };
      const { start, end, mins = [0, 0, 0], maxs = [0, 0, 0] } = request;
      if((request.mask??1)&1)for(const [id,bounds] of boxes){
        const low=bounds.mins.map((n,i)=>n-maxs[i]),high=bounds.maxs.map((n,i)=>n-mins[i]);
        const inside=p=>p.every((n,i)=>n>low[i]&&n<high[i]);
        let enter=-Infinity,leave=Infinity,normal=[0,0,0],miss=false;
        for(let i=0;i<3;i++){const d=end[i]-start[i];if(Math.abs(d)<1e-9){if(start[i]<=low[i]||start[i]>=high[i])miss=true;continue;}
          const a=(low[i]-start[i])/d,b=(high[i]-start[i])/d,t=Math.min(a,b);if(t>enter){enter=t;normal=[0,0,0];normal[i]=d>0?-1:1;}leave=Math.min(leave,Math.max(a,b));}
        const startSolid=inside(start);
        if(miss||leave<Math.max(0,enter)||enter>1||leave<0||(!startSolid&&enter<0))continue;
        const fraction=startSolid?0:Math.max(0,enter-.0001);
        if(startSolid||fraction<best.fraction)best={...best,fraction,normal,startSolid:best.startSolid||startSolid,allSolid:startSolid&&inside(end),entity:id,endpos:start.map((n,i)=>n+(end[i]-n)*fraction)};
      }
      const lo = [0, 1, 2].map(i => Math.min(start[i], end[i]) + mins[i] - 1), hi = [0, 1, 2].map(i => Math.max(start[i], end[i]) + maxs[i] + 1);
      for (const e of entities.values()) {
        if (!e.solid) continue;
        if (e.bounds && (e.bounds.mins.some((v, i) => v > hi[i]) || e.bounds.maxs.some((v, i) => v < lo[i]))) continue;
        const r = traceModel({ ...request, model: e.model, origin: e.origin, angles: e.angles });
        if (r.allSolid || r.startSolid || r.fraction < best.fraction) {
          const sticky = best.startSolid;
          best = { ...r, entity: e.id };
          if (sticky) best.startSolid = true;
        } else if (r.startSolid) best.startSolid = true;
      }
      return best;
    },
    get count() { return entities.size; },
  };
}
