import { readFile } from 'node:fs/promises';
import { createAI } from '../web/game/ai/zombies-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { createBarriers } from '../web/game/kino-barriers.mjs';

// Kino soak, headless: rounds 1-N (dog rounds included) with a stand-in player
// in the foyer who kills zombies that close within 250 after 1.5 s (no native
// traces). A watchdog flags any zombie that makes no progress (moves < 24
// units) for 10 s while it should be moving, and prints its state.
//   node tools/ai-soak-kino.mjs [rounds=20] [seed=7] [players=1]
// players > 1: co-op on the host, the others are remote players (world.players()) spread around the foyer;
// zombies take the closest valid player, hits on them go through damageRemotePlayer, kill points through awardPoints.
const root = new URL('../', import.meta.url), rounds = Number(process.argv[2] ?? 20), seed0 = Number(process.argv[3] ?? 7), playerCount = Number(process.argv[4] ?? 1);
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const lib = async (j, b) => { const [m, bin] = await Promise.all([json(j), readFile(new URL(b, root))]); return createMotionLibrary(m, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length)); };
const [paths, map, sources, blockers] = await Promise.all(['build/kino-paths.json', 'build/kino-map.json', 'build/ai-kino-sources.json', 'build/ai-kino-blockers.json'].map(json));
const [motion, dogMotion, quadMotion] = await Promise.all([lib('build/ai-zombie-motion.json', 'build/ai-zombie-motion.bin'), lib('build/ai-dog-motion.json', 'build/ai-dog-motion.bin'), lib('build/ai-quad-motion.json', 'build/ai-quad-motion.bin')]);
let seed = seed0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const barriers = createBarriers({ windows: map.windows, random });
const foyer = sources.zones.foyer_zone.volumes[0], c = [(foyer.mins[0] + foyer.maxs[0]) / 2, (foyer.mins[1] + foyer.maxs[1]) / 2, foyer.mins[2]];
const start = paths.nodes.map((n, i) => ({ i, d: Math.hypot(n.origin[0] - c[0], n.origin[1] - c[1]) + Math.abs(n.origin[2] - c[2]) * 3 })).sort((a, b) => a.d - b.d)[0];
const player = { position: paths.nodes[start.i].origin.slice(), hits: 0 };
// Remote players: path nodes 150-400 from the host in the foyer.
const others = paths.nodes.filter(n => { const d = Math.hypot(n.origin[0] - player.position[0], n.origin[1] - player.position[1]); return d > 150 && d < 400 && Math.abs(n.origin[2] - player.position[2]) < 24; }).slice(0, Math.max(0, playerCount - 1)).map((n, k) => ({ id: 'p' + (k + 2), position: n.origin.slice(), hits: 0 }));
const hitsBy = { local: 0 }, pointsTo = {};
const world = { paths, map, random, aiData: { sources, blockers, motion, dogMotion, quadMotion },
  barriers: { windows: barriers.windows, tear: (i, n) => barriers.tear(i, n) }, zoneFlags: () => new Set(), power: { on: false },
  player: { state: () => ({ position: player.position, eyeHeight: 60, health: 100, maxHealth: 100, downed: false }), damage: () => { player.hits++; hitsBy.local++; return { health: 100, downed: false }; } },
  economy: { add(p) { pointsTo.local = (pointsTo.local ?? 0) + p; } }, emit: () => {}, on() {},
  players: () => others.map(o => ({ id: o.id, position: o.position, role: 'player', downed: false })),
  damageRemotePlayer: id => { hitsBy[id] = (hitsBy[id] ?? 0) + 1; }, awardPoints: (id, p) => { pointsTo[id] = (pointsTo[id] ?? 0) + p; } };
const ai = await createAI(world, { startDelay: 1 });
const dt = 1 / 60, seen = new Map(), track = new Map(), stuck = []; let t = 0, lastRound = 0, roundAt = 0;
const MOVING = new Set(['chase', 'to_window', 'mantle_in']);
const log = [], totals = [];
for (let i = 0; i < 60 * 60 * 90; i++) {
  barriers.step(dt, {}); ai.step(dt); t += dt;
  const s = ai.state;
  if (s.round !== lastRound) { totals.push(s.total); if (lastRound) log.push(`round ${lastRound}: ${Math.round(t - roundAt)} s`); lastRound = s.round; roundAt = t; }
  if (s.round > rounds) break;
  if (i % 12) continue;
  for (const a of s.actors) {
    if (a.state === 'dead') { track.delete(a.id); continue; }
    if (['chase', 'melee'].includes(a.state)) { if (!seen.has(a.id)) seen.set(a.id, t); const shooter = [{ id: 'local', position: player.position }, ...others].map(o => ({ o, d: Math.hypot(a.pos[0] - o.position[0], a.pos[1] - o.position[1]) })).sort((x, y) => x.d - y.d)[0]; if (shooter.d < 250 && t - seen.get(a.id) > 1.5) { ai.damageActor(a.id, { amount: 1e7, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm', playerId: shooter.o.id }); continue; } }
    const k = track.get(a.id);
    if (!k || !MOVING.has(a.state) || k.state !== a.state) { track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; }
    if (Math.hypot(a.pos[0] - k.pos[0], a.pos[1] - k.pos[1], a.pos[2] - k.pos[2]) > 24) { track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; }
    if (t - k.at > 10) { stuck.push({ round: s.round, id: a.id, kind: a.kind, state: a.state, cycle: a.cycle, anim: a.anim, pos: a.pos, window: a.window, debug: ai.debugZombie?.(a.id) }); track.set(a.id, { pos: a.pos, at: t, state: a.state }); }
  }
}
console.log(JSON.stringify({ rounds: lastRound, simulatedMinutes: Math.round(t / 60), roundTimes: log, hitsOnPlayer: player.hits, players: 1 + others.length, hitsBy, pointsTo, totals: totals, stuckCount: stuck.length, stuck: stuck.slice(0, 12) }, null, 1));
