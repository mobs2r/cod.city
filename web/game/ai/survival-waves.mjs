// MW3 Survival waves from the Wii retail string tables
// (build/ai-mw3-survival-tables.json, tools/ai-extract-mw3-survival.mjs):
//  sp/survival_waves.csv (common_survival.ff) or the map's
//  sp/so_survival/<tier>.csv. Rows < 100: one wave each
//    [index, (flag), wave, squad type, squad size, special types, special
//     counts, boss AI types, boss non-AI (chopper), repeat, armory unlock].
//  Rows 100-199: enemy types
//    [index, ref, name, desc, classname, weapon, alt weapon, health, speed
//     scale, reward, boss, accuracy scale]. Column 11 is read as the accuracy
//     scale (label inferred; the MW3 Wii survival script is compiled into the REL).
//  Rows 1000+: the starting loadout (weapon/grenade/equipment/armor).
// The wave script itself is not on the disc in source form; behaviour that
// the tables do not encode is BORROWED from PC MW3 Survival and marked.
export const BORROWED = Object.freeze({
  intermission: 30, // PC MW3: countdown between waves (skippable)
  squadSize: 4, // PC MW3 _so_survival_ai: infantry arrive in squads of up to 4
  maxAliveInfantry: 12, // PC MW3: AI cap for solo survival
  repeatHealthScale: .1, // PC MW3: repeated waves get tougher; +10% health per cycle (estimate)
  firstSpawnDelay: 3, // seconds after the wave starts
  squadInterval: 4, // seconds between squads
});

const num = v => v === '' || v === undefined ? null : Number(v);
const list = v => (v ?? '').trim() ? v.trim().split(/\s+/) : [];

export function parseSurvivalTables(report, { waves = 'sp/survival_waves.csv' } = {}) {
  const t = report?.tables?.[waves]?.table, types = report?.tables?.['sp/survival_waves.csv']?.table;
  if (!t || !types) throw new Error(`Survival table ${waves} is missing.`);
  const rows = t.slice(1);
  const waveRows = rows.filter(r => num(r[0]) !== null && num(r[0]) < 100 && num(r[2]) !== null).map(r => ({
    wave: num(r[2]), flag: num(r[1]), squad: r[3] || null, squadSize: num(r[4]) ?? 0,
    specials: list(r[5]).map((type, i) => ({ type, count: Number(list(r[6])[i] ?? 0) })),
    bosses: list(r[7]), vehicles: list(r[8]), repeat: r[9] === '1', armory: r[10] || null,
  }));
  const enemyTypes = Object.fromEntries(types.slice(1).filter(r => num(r[0]) >= 100 && num(r[0]) < 200 && r[1]).map(r => [r[1], {
    ref: r[1], name: r[2], description: r[3], classname: r[4] || null, weapon: r[5] || null, altWeapon: r[6] || null,
    health: num(r[7]) ?? 100, speed: num(r[8]) ?? 1, reward: num(r[9]) ?? 0, boss: r[10] === '1', accuracy: num(r[11]) ?? 1,
    kind: r[1].startsWith('dog') ? 'dog' : r[1].startsWith('jug') ? 'juggernaut' : r[1] === 'chopper' ? 'chopper' : r[1].startsWith('friendly') ? 'friendly' : 'soldier',
  }]));
  const loadout = Object.fromEntries(t.slice(1).filter(r => num(r[0]) >= 1000 && r[2]).map(r => [r[1], { item: r[2], amount: r[3] }]));
  return { waves: waveRows.sort((a, b) => a.wave - b.wave), enemyTypes, loadout, source: waves };
}

// Wave n's composition. Past the table, the repeat-flagged waves cycle with a
// health scale per cycle (BORROWED).
export function waveComposition(parsed, n) {
  const { waves, enemyTypes } = parsed;
  let row = waves.find(w => w.wave === n), cycle = 0;
  if (!row) {
    const repeats = waves.filter(w => w.repeat), last = waves[waves.length - 1].wave;
    if (!repeats.length) row = waves[waves.length - 1];
    else { const k = n - last - 1; row = repeats[k % repeats.length]; cycle = Math.floor(k / repeats.length) + 1; }
  }
  const scale = 1 + cycle * BORROWED.repeatHealthScale;
  const enemies = [];
  const add = (type, count, role) => { const def = enemyTypes[type]; if (!def) throw new Error(`Unknown survival enemy type ${type}.`); for (let i = 0; i < count; i++) enemies.push({ ...def, role, health: Math.round(def.health * scale) }); };
  if (row.squad && row.squadSize) add(row.squad, row.squadSize, 'squad');
  for (const s of row.specials) add(s.type, s.count, 'special');
  for (const b of row.bosses) add(b, 1, 'boss');
  for (const v of row.vehicles) add(v, 1, 'boss');
  return { wave: n, cycle, armory: cycle ? null : row.armory, enemies };
}

// Squads in spawn order: infantry in groups of squadSize, specials and bosses
// as their own groups (bosses last).
export function waveSquads(composition, size = BORROWED.squadSize) {
  const groups = [], byRole = r => composition.enemies.filter(e => e.role === r);
  const squad = byRole('squad'); for (let i = 0; i < squad.length; i += size) groups.push(squad.slice(i, i + size));
  const specials = byRole('special'); for (let i = 0; i < specials.length; i += size) groups.push(specials.slice(i, i + size));
  for (const b of byRole('boss')) groups.push([b]);
  return groups;
}
