// Ladder volumes for Nuketown, Firing Range, Array and Summit.
// Retail clip brushes with CONTENTS_LADDER / SURF_LADDER (0x8) are climbed by
// Pmove directly. This module adds volumes the clip map does not carry:
// ladder brush entities, ladder XModels, and the authored boxes below when a
// map's loaded data names none. Volumes are not solid; only a CONTENTS_LADDER
// probe overlaps them.

import { readNativeModelBounds } from '../runtime/native-xmodel.mjs';

export const LADDER_CONTENTS = 0x8;
export const LADDER_MAPS = Object.freeze(['mp_nuked', 'mp_firingrange', 'mp_array', 'mp_mountain']);

// Code-defined boxes, used only when the loaded map names no ladder.
// mins/maxs are world-space map units. Leave a list empty when the disc's
// clip brushes or ladder models supply the climbs — inventing a box would
// put an invisible ladder in the wrong place.
// mp_nuked (Nuketown) has no ladder entity in the retail set. Firing Range's
// watchtower, Array's dish towers and Summit's building climbs live in the
// clip map and in XModels named *ladder*, which detectLadderVolumes reads
// once those assets are loaded. This checkout has no MapEnts or static-model
// table, so those coordinates are not copied here.
export const AUTHORED_LADDERS = Object.freeze({
  mp_nuked: Object.freeze([]),
  mp_firingrange: Object.freeze([]),
  mp_array: Object.freeze([]),
  mp_mountain: Object.freeze([]),
});

const NAMED = /ladder/i;
const PAD = Object.freeze([16, 16, 8]);

const finite = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
export function vec3(value, fallback = [0, 0, 0]) {
  if (finite(value)) return value.slice();
  const v = String(value ?? '').trim().split(/\s+/).map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? v : fallback.slice();
}

function pad(box) {
  return { mins: box.mins.map((n, i) => n - PAD[i]), maxs: box.maxs.map((n, i) => n + PAD[i]) };
}

function sane(box) {
  if (!box || !finite(box.mins) || !finite(box.maxs)) return null;
  const size = box.maxs.map((n, i) => n - box.mins[i]);
  if (size.some(n => !(n > 1) || n > 640)) return null;
  if (size[2] < 48) return null;
  return box;
}

function yawBox(mins, maxs, origin, yawDeg) {
  const yaw = (yawDeg || 0) * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw), xs = [], ys = [];
  for (const x of [mins[0], maxs[0]]) for (const y of [mins[1], maxs[1]]) {
    xs.push(origin[0] + x * c - y * s);
    ys.push(origin[1] + x * s + y * c);
  }
  const z0 = origin[2] + Math.min(mins[2], maxs[2]), z1 = origin[2] + Math.max(mins[2], maxs[2]);
  return pad({ mins: [Math.min(...xs), Math.min(...ys), z0], maxs: [Math.max(...xs), Math.max(...ys), z1] });
}

function placedBox(origin, axis, scale, mins, maxs) {
  if (!axis || axis.length < 3 || !axis.every(row => finite(row))) return yawBox(mins, maxs, origin, 0);
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    const p = [(corner & 1 ? maxs[0] : mins[0]) * s, (corner & 2 ? maxs[1] : mins[1]) * s, (corner & 4 ? maxs[2] : mins[2]) * s];
    for (let i = 0; i < 3; i++) {
      const v = origin[i] + axis[0][i] * p[0] + axis[1][i] * p[1] + axis[2][i] * p[2];
      lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v);
    }
  }
  return pad({ mins: lo, maxs: hi });
}

function column(origin) {
  return pad({ mins: [origin[0], origin[1], origin[2]], maxs: [origin[0], origin[1], origin[2] + 160] });
}

function brushOf(brushModels, index) {
  if (!brushModels) return null;
  const direct = brushModels[index];
  if (direct?.mins && direct?.maxs) return direct;
  if (typeof brushModels.find === 'function') return brushModels.find(m => m?.index === index) ?? null;
  return null;
}

function textOf(entity) {
  return [entity?.classname, entity?.targetname, entity?.target, entity?.model, entity?.script_noteworthy, entity?.script_linkname].filter(Boolean).join(' ');
}

export function detectLadderVolumes({ entities = [], staticModels = [], brushModels = [], modelBounds = null } = {}) {
  const volumes = [], seen = new Set();
  const push = (box, source) => {
    const ok = sane(box);
    if (!ok) return;
    const key = [...ok.mins, ...ok.maxs].map(n => Math.round(n)).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    volumes.push(Object.freeze({ mins: ok.mins.slice(), maxs: ok.maxs.slice(), source }));
  };
  for (const entity of entities) {
    if (!NAMED.test(textOf(entity))) continue;
    const origin = vec3(entity.origin);
    const brush = /^\*(\d+)$/.exec(entity.model ?? '');
    if (brush) {
      const model = brushOf(brushModels, Number(brush[1]));
      if (finite(model?.mins) && finite(model?.maxs)) {
        push(yawBox(model.mins, model.maxs, origin, vec3(entity.angles)[1]), 'brush');
        continue;
      }
    }
    const bounds = typeof entity.model === 'string' && !entity.model.startsWith('*') ? modelBounds?.(entity.model) : null;
    if (finite(bounds?.mins) && finite(bounds?.maxs)) push(yawBox(bounds.mins, bounds.maxs, origin, vec3(entity.angles)[1]), 'entity-model');
    else push(column(origin), 'entity');
  }
  for (const placement of staticModels) {
    if (!NAMED.test(placement?.name ?? '')) continue;
    const origin = finite(placement.origin) ? placement.origin : vec3(placement.origin);
    const bounds = modelBounds?.(placement.name);
    if (finite(bounds?.mins) && finite(bounds?.maxs)) push(placedBox(origin, placement.axis, placement.scale, bounds.mins, bounds.maxs), 'static-model');
    else push(column(origin), 'static-model');
  }
  return volumes;
}

export function resolveLadderVolumes({ map, entities, staticModels, brushModels, modelBounds } = {}) {
  const detected = detectLadderVolumes({ entities, staticModels, brushModels, modelBounds });
  if (detected.length) return { map, volumes: detected, source: 'map' };
  const authored = (AUTHORED_LADDERS[map] ?? []).map(box => Object.freeze({ mins: box.mins.slice(), maxs: box.maxs.slice(), source: 'authored' }));
  if (authored.length) return { map, volumes: authored, source: 'authored' };
  return { map, volumes: [], source: 'clip' };
}

export function ladderVolumesFromSession({ map, entities = [], staticModels = [], brushModels = [], database = null } = {}) {
  const modelBounds = name => {
    if (!database?.findAsset || typeof name !== 'string' || !name) return null;
    try {
      const asset = database.findAsset(5, name);
      return asset ? readNativeModelBounds(database.memory, asset.address) : null;
    } catch { return null; }
  };
  return resolveLadderVolumes({ map, entities, staticModels, brushModels, modelBounds });
}

function traceBox(start, end, mins, maxs, box) {
  const low = [0, 1, 2].map(i => box.mins[i] - (maxs?.[i] ?? 0));
  const high = [0, 1, 2].map(i => box.maxs[i] - (mins?.[i] ?? 0));
  const contains = p => p.every((n, i) => n >= low[i] && n <= high[i]);
  let enter = -Infinity, leave = Infinity, normal = [0, 0, 1], miss = false;
  for (let i = 0; i < 3; i++) {
    const d = end[i] - start[i];
    if (Math.abs(d) < 1e-8) { if (start[i] < low[i] || start[i] > high[i]) miss = true; continue; }
    const a = (low[i] - start[i]) / d, b = (high[i] - start[i]) / d;
    const near = Math.min(a, b), far = Math.max(a, b);
    if (near > enter) { enter = near; normal = [0, 0, 0]; normal[i] = d > 0 ? -1 : 1; }
    leave = Math.min(leave, far);
  }
  const startSolid = contains(start);
  if (miss || leave < Math.max(0, enter) || enter > 1 || leave < 0 || (!startSolid && enter < 0)) return null;
  return { fraction: startSolid ? 0 : Math.max(0, enter), normal, startSolid, allSolid: startSolid && contains(end) };
}

// Player traces ignore these boxes. A CONTENTS_LADDER probe (mask bit 0x8)
// reports them, and still keeps a nearer clip-map ladder hit.
export function withLadderVolumes(trace, volumes = []) {
  if (typeof trace !== 'function') throw new Error('Ladder volumes need a trace.');
  if (!volumes.length) return trace;
  return query => {
    const hit = trace(query);
    if (((query?.mask ?? 1) & LADDER_CONTENTS) === 0) return hit;
    let best = null;
    for (const box of volumes) {
      const found = traceBox(query.start, query.end, query.mins, query.maxs, box);
      if (!found) continue;
      if (!best || found.startSolid || found.fraction < best.fraction) best = found;
    }
    if (!best) return hit;
    const clipHit = !!(hit?.startSolid || hit?.allSolid || (hit?.contents & LADDER_CONTENTS));
    if (clipHit && (hit.startSolid || hit.allSolid || hit.fraction <= best.fraction)) return { ...hit, contents: (hit.contents ?? 0) | LADDER_CONTENTS };
    return {
      ...hit,
      fraction: best.fraction,
      normal: best.normal,
      startSolid: !!best.startSolid || !!hit?.startSolid,
      allSolid: !!best.allSolid || !!hit?.allSolid,
      contents: (hit?.contents ?? 0) | LADDER_CONTENTS,
      surfaceFlags: hit?.surfaceFlags ?? 0,
    };
  };
}
