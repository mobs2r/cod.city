// Search & Destroy bomb-site boxes and clips. They stay in the map, and they
// are solid and visible only while the lobby is S&D. Every other gametype
// drops their collision and their draw at load. Identification uses the
// entity keys the map already ships, plus an optional per-map sidecar for
// brushes those keys do not name. Map, lighting, and campaign files are not
// edited here.

export const SND_GAMETYPES = Object.freeze(['sd', 'snd', 'search', 'searchanddestroy']);

// Extra brushes keyed by map id. A row is a model index, a targetname, or a
// world AABB the trace should ignore outside S&D. Leave a map out when its
// bomb-site brushes are already named in the entity string.
export const SND_BRUSH_TABLE = Object.freeze({
  // Example (no retail index is invented here):
  // mp_example: Object.freeze([
  //   { model: 12 },
  //   { targetname: 'site_a_clip' },
  //   { mins: [0, 0, 0], maxs: [64, 64, 64] },
  // ]),
});

const NAMED = /bombzone|sd_bomb|bomb_site|bombsite|search_and_destroy|snd_site|plant_site|site_clip/;

export function keepsBombSites(gametype) {
  return SND_GAMETYPES.includes(String(gametype ?? '').toLowerCase());
}

export function brushModelIndex(entity) {
  if (Number.isInteger(entity?.model) && entity.model > 0) return entity.model;
  const match = /^\*(\d+)$/.exec(String(entity?.model ?? ''));
  return match ? Number(match[1]) : null;
}

export function sndBrushText(entity) {
  return ['classname', 'targetname', 'target', 'script_gameobjectname', 'script_noteworthy', 'script_label']
    .map(key => String(entity?.[key] ?? '')).join(' ').toLowerCase();
}

function tableFor(map) {
  const rows = SND_BRUSH_TABLE[map];
  return Array.isArray(rows) ? rows : [];
}

export function isSndOnlyBrush(entity, { map = '', entities = [] } = {}) {
  if (!entity || typeof entity !== 'object') return false;
  if (NAMED.test(sndBrushText(entity))) return true;
  const model = brushModelIndex(entity);
  const rows = tableFor(map);
  if (rows.some(row => (row.model != null && row.model === model) || (row.targetname && row.targetname === entity.targetname))) return true;
  const siteNames = new Set();
  for (const other of entities) {
    if (other === entity) continue;
    if (/bombzone|sd_bomb|bombsite|bomb_site/.test(sndBrushText(other)) && other.targetname) siteNames.add(other.targetname);
  }
  if (entity.target && siteNames.has(entity.target)) return true;
  if (entity.targetname && siteNames.has(entity.targetname) && entity.classname === 'script_brushmodel') return true;
  return false;
}

export function sndVolumes(map) {
  return tableFor(map).filter(row => Array.isArray(row.mins) && Array.isArray(row.maxs) && row.mins.length === 3 && row.maxs.length === 3);
}

function inside(point, volume) {
  return point.every((n, i) => n >= volume.mins[i] && n <= volume.maxs[i]);
}

// Drop collision hits that land inside an S&D-only world volume.
export function rejectSndVolumes(trace, volumes) {
  if (typeof trace !== 'function' || !volumes?.length) return trace;
  return request => {
    const hit = trace(request);
    if (!hit) return hit;
    const start = request?.start, end = request?.end;
    if (!start || !end) return hit;
    if (hit.startSolid && volumes.some(volume => inside(start, volume))) return { ...hit, fraction: 1, startSolid: false, allSolid: false };
    if (!(hit.fraction < 1)) return hit;
    const point = start.map((n, i) => n + ((end[i] ?? n) - n) * hit.fraction);
    if (volumes.some(volume => inside(point, volume))) return { ...hit, fraction: 1, startSolid: false, allSolid: false, entity: null };
    return hit;
  };
}

// Split brush and site entities for one gametype. S&D keeps every row.
export function partitionSndBrushes(entities = [], { map = '', gametype = 'tdm' } = {}) {
  const list = Array.isArray(entities) ? entities : [];
  if (keepsBombSites(gametype)) return { kept: list.slice(), dropped: [], volumes: [] };
  const kept = [], dropped = [];
  for (const entity of list) (isSndOnlyBrush(entity, { map, entities: list }) ? dropped : kept).push(entity);
  return { kept, dropped, volumes: sndVolumes(map) };
}
