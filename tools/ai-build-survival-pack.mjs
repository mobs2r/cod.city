import { readFile, writeFile } from 'node:fs/promises';

// Survival map packs for web/game/ai/survival-ai.mjs: spawn points, node floor
// heights and (optionally) path blockers for one map.
//   node tools/ai-build-survival-pack.mjs zombie_theater
// zombie_theater (stand-in until a survival map loads): spawns are the zones'
// <zone>_dog structs (the hellhound spawn points, placed inside the playable
// area), blockers/floor heights from build/ai-kino-blockers.json, waves from
// the generic sp/survival_waves.csv.
const root = new URL('../', import.meta.url), map = process.argv[2] ?? 'zombie_theater';
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
let pack;
if (map === 'zombie_theater') {
  const [sources, blockers] = await Promise.all([json('build/ai-kino-sources.json'), json('build/ai-kino-blockers.json')]);
  const spawns = Object.entries(sources.zones).flatMap(([zone, z]) => z.dogLocations.map(d => ({ origin: d.origin, angles: d.angles, zone })));
  pack = { schemaVersion: 1, status: 'survival-pack', map, standIn: true, note: 'Kino der Toten stand-in until a survival map (MW3 Underground / BO MP) loads.',
    waves: 'sp/survival_waves.csv', spawns, blockers: '/build/ai-kino-blockers.json', sources: { windows: sources.windows.map(w => ({ index: w.index, mantle: w.mantle })) }, gameplayReady: false };
} else throw new Error(`No survival pack recipe for ${map} yet.`);
await writeFile(new URL(`build/ai-survival-pack-${map}.json`, root), JSON.stringify(pack) + '\n');
console.log(JSON.stringify({ map, spawns: pack.spawns.length }));
