// Original Kino map entities and string tables from the resolved Wii DB.
// MapEnts (asset type 16) keeps its name and numEntityChars resident while the
// entityString pointer is NULL: the text is the zombie_theater.pak entry whose
// size equals numEntityChars exactly. Nothing here invents spawn positions.

const view = (memory, address, length) => { const b = memory.view(address, length); return new DataView(b.buffer, b.byteOffset, length); };
function cString(memory, address, limit = 1024) {
  if (!address) return null;
  const bytes = memory.view(address, limit), end = bytes.indexOf(0);
  if (end < 0) throw new Error('Unterminated native string.');
  return new TextDecoder().decode(bytes.subarray(0, end));
}

export function readNativeMapEntsHeader(memory, address) {
  const v = view(memory, address, 12);
  return { name: cString(memory, v.getUint32(0)), entityStringAddress: v.getUint32(4), numEntityChars: v.getUint32(8) };
}

// World at War Wii (T4): no MapEnts asset of its own. The clipMap_t (asset
// type 12, maps/<level>.d3dbsp) holds the MapEnts pointer at +180; the
// struct is the same {name, entityString, numEntityChars} with a NULL string,
// and the text is the loose DVD file files/<level>/<level>.mapEnts of exactly
// numEntityChars bytes (mak: 388304).
export const T4_MAP_ENTS = Object.freeze({ clipMapType: 12, field: 180, looseFile: level => `${level}/${level}.mapEnts` });
// multiplayer: WaW MP maps live under maps/mp/ (cod5mp REL).
export function findT4MapEnts(database, level, { multiplayer = false } = {}) {
  if (!/^[a-z0-9_]+$/.test(level)) throw new Error('Invalid WaW level name.');
  const name = `maps/${multiplayer ? 'mp/' : ''}${level}.d3dbsp`, clip = database.findAsset(T4_MAP_ENTS.clipMapType, name);
  if (!clip) throw new Error(`WaW clip map ${name} is not registered.`);
  const address = view(database.memory, clip.address + T4_MAP_ENTS.field, 4).getUint32(0), header = readNativeMapEntsHeader(database.memory, address);
  if (header.name !== name || !header.numEntityChars || header.numEntityChars > 4 * 1024 * 1024) throw new Error(`WaW MapEnts for ${level} is not where the clip map points.`);
  return { address, ...header, resident: header.entityStringAddress !== 0, looseFile: T4_MAP_ENTS.looseFile(level) };
}

// Radiant/Q3 entity text: { "key" "value" ... } blocks. Strict: unbalanced
// braces, stray tokens or oversized input fail instead of being skipped.
export function parseEntityString(text) {
  if (typeof text !== 'string' || text.length > 4 * 1024 * 1024) throw new Error('Invalid original entity text.');
  const entities = []; let i = 0, current = null;
  const skip = () => { while (i < text.length && /[\s\0]/.test(text[i])) i++; };
  while (true) {
    skip(); if (i >= text.length) break;
    const c = text[i];
    if (c === '{') { if (current) throw new Error('Nested original entity.'); current = {}; i++; continue; }
    if (c === '}') { if (!current) throw new Error('Unbalanced original entity text.'); entities.push(current); current = null; i++; continue; }
    if (c !== '"' || !current) throw new Error(`Unexpected original entity token at ${i}.`);
    const read = () => { if (text[i] !== '"') throw new Error(`Expected original entity string at ${i}.`); const end = text.indexOf('"', i + 1); if (end < 0) throw new Error('Unterminated original entity string.'); const value = text.slice(i + 1, end); i = end + 1; return value; };
    const key = read(); skip(); current[key] = read();
  }
  if (current) throw new Error('Unterminated original entity.');
  return entities;
}

const vector3 = (value, name) => {
  const parts = String(value ?? '').trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) throw new Error(`Original ${name} is not a three-component vector.`);
  return parts;
};

// _zombiemode.gsc coop_player_spawn_placement(): players[i] take
// getstructarray("initial_spawn_points", "targetname")[i] origin and angles,
// after placeSpawnpoint() drops each origin to the floor. Entity order is the
// struct-array order; script_int is retained for diagnostics only.
export function originalZombiesSpawns(entities) {
  if (!Array.isArray(entities)) throw new Error('Original entities are required.');
  const spawns = entities.filter(e => e.classname === 'script_struct' && e.targetname === 'initial_spawn_points').map((e, order) => ({
    order, origin: vector3(e.origin, 'spawn origin'), angles: e.angles === undefined ? [0, 0, 0] : vector3(e.angles, 'spawn angles'),
    scriptInt: e.script_int === undefined ? null : Number(e.script_int), source: 'initial_spawn_points',
  }));
  if (!spawns.length) throw new Error('Original initial_spawn_points are absent.');
  return spawns;
}

export function worldspawnSettings(entities) {
  const world = entities.find(e => e.classname === 'worldspawn');
  if (!world) throw new Error('Original worldspawn is absent.');
  const optional = (key, fallback = null) => world[key] === undefined ? fallback : vector3(world[key], key);
  return { sunDirection: optional('sundirection'), sunColor: optional('suncolor'), ambientColor: optional('_ambientcolor'), sunLight: Number(world.sunlight ?? NaN), ambientIntensity: Number(world.ambientintensity ?? NaN), skyboxModel: world.skyboxmodel ?? null };
}

// Wii StringTable (asset type 38): name, columnCount, rowCount, 8-byte cells
// whose first word is the string pointer. Layout verified against
// mp/zombiemode.csv (5 x 106, header NAME,EASY,MEDIUM,HARD,VETERAN).
export function readNativeStringTable(memory, address) {
  const v = view(memory, address, 16), columns = v.getInt32(4), rows = v.getInt32(8), cells = v.getUint32(12);
  if (columns < 1 || columns > 64 || rows < 1 || rows > 10000 || !cells) throw new Error('Invalid native string table.');
  const values = view(memory, cells, columns * rows * 8), table = [];
  for (let r = 0; r < rows; r++) table.push(Array.from({ length: columns }, (_, c) => cString(memory, values.getUint32((r * columns + c) * 8)) ?? ''));
  return { name: cString(memory, v.getUint32(0)), columns, rows, table };
}

// maps/_zombiemode.gsc difficulty_init(): difficulty = 1, column = 2, value =
// set_zombie_var("zombie_score_start_" + players + "p", ...) from the table.
export function zombieStartingPoints(table, players = 1, difficulty = 1) {
  if (table?.table?.[0]?.join(',') !== 'NAME,EASY,MEDIUM,HARD,VETERAN') throw new Error('Unexpected original zombiemode table.');
  if (!Number.isInteger(players) || players < 1 || players > 4) throw new Error('Original table covers one to four players.');
  const row = table.table.find(r => r[0] === `zombie_score_start_${players}p`), value = Number(row?.[difficulty + 1]);
  if (!Number.isInteger(value) || value < 0) throw new Error('Original starting points are absent.');
  return value;
}
