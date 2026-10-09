import { readFile, writeFile } from 'node:fs/promises';
import { parseEntityString } from '../web/runtime/native-map-ents.mjs';
import { buildAsylumZombies } from '../web/game/ai/levels/zm_asylum.mjs';

// zm_asylum data from mp_asylum.mapEnts (web/game/ai/levels/zm_asylum.mjs) with the BO1 rules
// of build/ai-kino-sources.json. Writes build/ai-asylum-{paths,sources,blockers,map}.json.
// No collision yet (the T4 MP zone chain is gameplay's): links are distance/slope only.
//   node tools/ai-build-asylum-zombies.mjs
const root = new URL('../', import.meta.url);
const text = new TextDecoder('latin1').decode(await readFile(new URL('.runtime/host/RVYE52/DATA/files/mp_asylum/mp_asylum.mapEnts', root))).replace(/\0+$/, '');
const kino = JSON.parse(await readFile(new URL('build/ai-kino-sources.json', root), 'utf8'));
const rules = { sources: { mapEnts: 'mp_asylum/mp_asylum.mapEnts', rules: 'build/ai-kino-sources.json (BO1 _zombiemode)' }, zombieVars: kino.zombieVars, zombieVarSources: kino.zombieVarSources, rounds: kino.rounds, powerups: kino.powerups.filter(p => p !== 'fire_sale'), melee: kino.melee };
const out = buildAsylumZombies(parseEntityString(text), { rules });
for (const [k, v] of Object.entries(out)) await writeFile(new URL(`build/ai-asylum-${k}.json`, root), JSON.stringify(v) + '\n');
const s = out.sources;
console.log(JSON.stringify({ nodes: out.paths.count, links: out.paths.links, isolated: out.paths.nodes.filter(n => !n.links.length).length, zones: Object.fromEntries(Object.entries(s.zones).map(([k, z]) => [k, { nodes: z.volumes.length, spawners: z.spawners.length, rise: z.riseLocations.length, dogs: z.dogLocations.length }])),
  windows: s.windows.length, doors: s.doors.map(d => `${d.flag} ${d.cost} (${d.links} links)`), adjacency: s.zoneAdjacency.length, box: s.box.map(b => b.zone), unreachable: s.unreachableAreas }, null, 1));
