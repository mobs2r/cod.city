import { readFile } from 'node:fs/promises';
import { probeMpWorld } from './probe-mp-world.mjs';
import { createAI } from '../web/game/ai/director-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { originalMultiplayerSpawns } from '../web/runtime/native-mp-ents.mjs';
import { validateDirectorMessage } from '../runtime/matchmaking.mjs';

// DiRECTOR host logic on a Black Ops multiplayer map with the ORIGINAL
// collision (CM_BoxTrace through the multiplayer REL database) in node:
// channel-shaped requests -> validation -> survival infantry / dogs / traps
// on the map's compiled path graph, the player standing at an original spawn.
//   node tools/ai-sim-mp-director.mjs mp_nuked
const root = new URL('../', import.meta.url), map = process.argv[2] ?? 'mp_nuked';
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const [pack, tables, dogJson] = await Promise.all([json(`build/ai-survival-pack-${map}.json`), json('build/ai-mw3-survival-tables.json'), json('build/ai-dog-motion.json')]);
const dogBin = await readFile(new URL('build/ai-dog-motion.bin', root));
const dogMotion = createMotionLibrary(dogJson, dogBin.buffer.slice(dogBin.byteOffset, dogBin.byteOffset + dogBin.length));
const { entities, db, collision } = await probeMpWorld(map);
try {
  const spawn = originalMultiplayerSpawns(entities, 'ffa').respawn[0];
  const player = { position: spawn.origin.slice(), health: 100, hits: [] };
  const sent = []; let listener = null;
  const net = { you: 'me', players: [{ id: 'me', role: 'director' }], relay: (kind, data) => { if (!validateDirectorMessage(kind, data)) throw new Error(`Invalid ${kind}: ${JSON.stringify(data)}`); sent.push([kind, data]); }, onRelay: fn => { listener = fn; return () => {}; } };
  const events = {};
  const world = { mapId: map, random: Math.random, trace: r => collision.trace(r), emit: e => { events[e] = (events[e] ?? 0) + 1; },
    player: { state: () => ({ position: player.position, stance: 'stand', velocity: [0, 0, 0], health: player.health, downed: player.health <= 0 }), damage: (a, info) => { player.hits.push([a, info.attacker, info.mod]); player.health = Math.max(0, player.health - a); return { health: player.health, downed: player.health <= 0 }; } } };
  const ai = await createAI(world, { map, survivalData: { pack, tables, blockers: null, dogMotion }, net });
  const req = (id, kind, classname, [dx, dy], yaw = 0) => listener({ from: 'me', kind: 'director_place', data: { req: id, kind, classname, origin: [player.position[0] + dx, player.position[1] + dy, player.position[2]], yaw, cost: 0 } });
  // Spread requests around the spawn; a few land on walkable nodes.
  const ring = [[700, 0], [0, 700], [-700, 0], [0, -700], [500, 500], [-500, 500], [500, -500], [-500, -500]];
  const kinds = [['soldier', 'actor_enemy_so_easy'], ['soldier', 'actor_enemy_so_regular'], ['dog', 'actor_enemy_dog'], ['soldier', 'actor_enemy_so_hardened'], ['zombie', 'actor_zombie'], ['juggernaut', 'actor_enemy_juggernaut_so_survival'], ['chopper', 'heli'], ['mysterybox', 'treasure_chest']];
  let t = 0;
  for (const [i, [kind, cls]] of kinds.entries()) { req('r' + i, kind, cls, ring[i]); for (let k = 0; k < 150; k++) { ai.step(1 / 60); t += 1 / 60; } } // 2.5 s apart (cooldowns, budget regen)
  req('trap', 'trap', 'claymore', [180, 0], 180);
  for (let k = 0; k < 60 * 30 && player.health > 0; k++) { ai.step(1 / 60); t += 1 / 60; }
  const results = sent.filter(([k]) => k === 'director_result').map(([, d]) => d.ok ? `${d.req}:ok#${d.handle} cost ${d.cost ?? '-'}` : `${d.req}:${d.reason}`);
  const s = ai.state;
  console.log(JSON.stringify({ map, spawn: spawn.origin.map(Math.round), results, budgetBroadcasts: sent.filter(([k]) => k === 'director_budget').length, lastBudget: sent.filter(([k]) => k === 'director_budget').pop()?.[1],
    actors: s.survival.actors.map(a => `${a.ref}:${a.state}`), playerHealth: player.health, hits: player.hits.length, hitBy: [...new Set(player.hits.map(h => h[1].split(':')[0] + '/' + h[2]))], events }, null, 1));
} finally { db.dispose(); }
