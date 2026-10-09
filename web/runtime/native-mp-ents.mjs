// Original multiplayer spawn points from a map's entity string (MapEnts,
// asset type 16, text in the map's .pak). Spawn classnames follow the
// multiplayer gametype scripts (maps/mp/gametypes/_spawnlogic.gsc):
//   tdm: mp_tdm_spawn_allies_start / mp_tdm_spawn_axis_start, then mp_tdm_spawn
//   dm (ffa): mp_dm_spawn
// Nothing here invents positions; a gametype without its classes throws.
const vector3 = (value, name) => {
  const parts = String(value ?? '').trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) throw new Error(`Original ${name} is not a three-component vector.`);
  return parts;
};
const spawn = (e, order) => ({ order, classname: e.classname, origin: vector3(e.origin, 'spawn origin'), angles: e.angles === undefined ? [0, 0, 0] : vector3(e.angles, 'spawn angles') });

export const MP_SPAWN_CLASSES = Object.freeze({
  tdm: Object.freeze({ start: Object.freeze(['mp_tdm_spawn_allies_start', 'mp_tdm_spawn_axis_start']), respawn: 'mp_tdm_spawn' }),
  ffa: Object.freeze({ start: Object.freeze([]), respawn: 'mp_dm_spawn' }),
});

export function originalMultiplayerSpawns(entities, gametype = 'tdm') {
  if (!Array.isArray(entities)) throw new Error('Original entities are required.');
  const classes = MP_SPAWN_CLASSES[gametype];
  if (!classes) throw new Error(`No original spawn classes for ${gametype}.`);
  const of = name => entities.filter(e => e.classname === name).map(spawn);
  const result = { gametype, start: classes.start.map(of), respawn: of(classes.respawn) };
  if (!result.respawn.length) throw new Error(`Original ${classes.respawn} spawns are absent.`);
  if (classes.start.length && result.start.some(list => !list.length)) throw new Error('Original team start spawns are absent.');
  return result;
}

// Spawn-class census for diagnostics/manifest (which gametypes a map supports).
export function spawnCensus(entities) {
  const census = {};
  for (const e of entities) if (/^mp_.*spawn/.test(e.classname ?? '')) census[e.classname] = (census[e.classname] ?? 0) + 1;
  return census;
}
