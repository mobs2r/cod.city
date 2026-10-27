// Fixed-step Verlet cloth in character-root space. The shoulder anchors move
// with the skeleton; the free hem retains inertia instead of following a sine.
export function createCapeCloth(rest, { columns = 24, rows = 32, pinnedRows = 7 } = {}) {
  const width = columns + 1, points = rest.map(p => p.slice()), previous = rest.map(p => p.slice()), links = [];
  const pinned = i => Math.floor(i / width) <= pinnedRows;
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= columns; c++) {
    const a = r * width + c;
    for (const [dr,dc,stiffness] of [[0,1,1],[1,0,1],[1,1,.7],[1,-1,.7],[2,0,.25],[0,2,.25]]) {
      if (r + dr > rows || c + dc < 0 || c + dc > columns) continue;
      const b = (r + dr) * width + c + dc;
      links.push([a,b,Math.hypot(...rest[a].map((v,k) => v-rest[b][k])),stiffness]);
    }
  }
  let accumulator = 0;
  const copy3 = (dst, src) => { dst[0] = src[0]; dst[1] = src[1]; dst[2] = src[2]; };
  const reset = anchors => { accumulator = 0; for (let i = 0; i < points.length; i++) { copy3(points[i], anchors[i]); copy3(previous[i], anchors[i]); } };
  return { points, reset,
    step(dt, anchors, { time = 0, collide = () => {}, iterations = 6 } = {}) {
      if (!Number.isFinite(dt) || dt < 0 || dt > .5) { reset(anchors); return points; }
      accumulator += dt;
      while (accumulator + 1e-10 >= 1 / 120) {
        accumulator -= 1 / 120;
        for (let i = 0; i < points.length; i++) {
          if (pinned(i)) { copy3(points[i], anchors[i]); copy3(previous[i], anchors[i]); continue; }
          const p = points[i], prev = previous[i], row = Math.floor(i/width)/rows, col = (i%width)/columns;
          const ox = p[0], oy = p[1], oz = p[2];
          const fx = -7-5*Math.sin(time*1.3-row*3+col*2), fy = 2.5*Math.sin(time*.9-row*2), fz = -120;
          p[0] += (ox - prev[0]) * .985 + fx / (120*120);
          p[1] += (oy - prev[1]) * .985 + fy / (120*120);
          p[2] += (oz - prev[2]) * .985 + fz / (120*120);
          prev[0] = ox; prev[1] = oy; prev[2] = oz;
        }
        const passes = Math.max(1, Math.min(8, iterations || 6));
        for (let pass = 0; pass < passes; pass++) {
          for (const [a,b,length,stiffness] of links) {
            const pa=points[a],pb=points[b],dx=pb[0]-pa[0],dy=pb[1]-pa[1],dz=pb[2]-pa[2],distance=Math.hypot(dx,dy,dz);
            if (distance < 1e-8) continue;
            const fixedA=pinned(a),fixedB=pinned(b),weight=(fixedA||fixedB)?1:.5,scale=(distance-length)/distance*stiffness*weight;
            if (!fixedA) {pa[0]+=dx*scale;pa[1]+=dy*scale;pa[2]+=dz*scale;}
            if (!fixedB) {pb[0]-=dx*scale;pb[1]-=dy*scale;pb[2]-=dz*scale;}
          }
          for(let i=0;i<points.length;i++) if(!pinned(i)) collide(points[i],i);
          // A broad pose-space tether bounds cloth during abrupt retargeted
          // pose changes without pinning the hem or removing ordinary inertia.
          for(let i=0;i<points.length;i++)if(!pinned(i)){const p=points[i],a=anchors[i],dx=p[0]-a[0],dy=p[1]-a[1],dz=p[2]-a[2],distance=Math.hypot(dx,dy,dz),limit=2+Math.floor(i/width)/rows*14;if(distance>limit){const f=limit/distance;p[0]=a[0]+dx*f;p[1]=a[1]+dy*f;p[2]=a[2]+dz*f;copy3(previous[i],p);}}
        }
      }
      for(let i=0;i<points.length;i++) if(pinned(i)) copy3(points[i], anchors[i]);
      return points;
    },
  };
}
