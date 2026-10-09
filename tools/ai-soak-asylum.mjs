import { readFile } from 'node:fs/promises';
import { createAI } from '../web/game/ai/zombies-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { createBarriers } from '../web/game/kino-barriers.mjs';
import { asylumDoorOrder } from '../web/game/ai/levels/zm_asylum.mjs';

// zm_asylum soak, headless (tools/ai-build-asylum-zombies.mjs first): BO rounds 1-N on
// mp_asylum's path nodes with the Kino zombie AI. The stand-in player starts at the start
// box and buys one door per round (cheapest first), moving to the newest zone's centre; it
// kills zombies that close within 250 after 1.5 s. Watchdog: a zombie that should be moving
// and moves < 24 units in 10 s is reported. No collision (graph-only) until the T4 MP chain.
//   node tools/ai-soak-asylum.mjs [rounds=10] [seed=7] [players=1]
const root = new URL('../', import.meta.url), rounds = Number(process.argv[2] ?? 10), seed0 = Number(process.argv[3] ?? 7), playerCount = Number(process.argv[4] ?? 1);
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const lib = async (j, b) => { const [m, bin] = await Promise.all([json(j), readFile(new URL(b, root))]); return createMotionLibrary(m, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length)); };
const [paths, map, sources, blockers] = await Promise.all(['build/ai-asylum-paths.json', 'build/ai-asylum-map.json', 'build/ai-asylum-sources.json', 'build/ai-asylum-blockers.json'].map(json));
const [motion, dogMotion] = await Promise.all([lib('build/ai-zombie-motion.json', 'build/ai-zombie-motion.bin'), lib('build/ai-dog-motion.json', 'build/ai-dog-motion.bin')]);
let seed = seed0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const barriers = createBarriers({ windows: map.windows, random });
const startBox = sources.box.find(b => b.start), respawn = Object.fromEntries(sources.respawnPoints.map(r => [r.zone, r.origin]));
const player = { position: startBox.origin.slice(), hits: 0 };
const others = paths.nodes.filter(n => n.links.length && n.classname === 'node_pathnode').filter(n => { const d = Math.hypot(n.origin[0] - player.position[0], n.origin[1] - player.position[1]); return d > 150 && d < 400 && Math.abs(n.origin[2] - player.position[2]) < 24; }).slice(0, Math.max(0, playerCount - 1)).map((n, k) => ({ id: 'p' + (k + 2), position: n.origin.slice() }));
const doorOrder = asylumDoorOrder(sources), flags = new Set(); const opened = [];
const hitsBy = { local: 0 }, pointsTo = {};
const world = { paths, map, random, aiData: { sources, blockers, motion, dogMotion, quadMotion: null },
  barriers: { windows: barriers.windows, tear: (i, n) => barriers.tear(i, n) }, zoneFlags: () => flags, power: { on: false },
  player: { state: () => ({ position: player.position, eyeHeight: 60, health: 100, maxHealth: 100, downed: false }), damage: () => { player.hits++; hitsBy.local++; return { health: 100, downed: false }; } },
  economy: { add(p) { pointsTo.local = (pointsTo.local ?? 0) + p; } }, emit: () => {}, on() {},
  players: () => others.map(o => ({ id: o.id, position: o.position, role: 'player', downed: false })),
  damageRemotePlayer: id => { hitsBy[id] = (hitsBy[id] ?? 0) + 1; }, awardPoints: (id, p) => { pointsTo[id] = (pointsTo[id] ?? 0) + p; } };
const ai = await createAI(world, { startDelay: 1 });
const dt = 1 / 60, seen = new Map(), track = new Map(), stuck = []; let t = 0, lastRound = 0, roundAt = 0;
const MOVING = new Set(['chase', 'to_window', 'mantle_in']);
const log = [], totals = [], kills = {}, spawnedBy = {};
for (let i = 0; i < 60 * 60 * 60; i++) {
  barriers.step(dt, {}); ai.step(dt); t += dt;
  const s = ai.state;
  if (s.round !== lastRound) {
    totals.push(s.total); if (lastRound) log.push(`round ${lastRound}: ${Math.round(t - roundAt)} s, active ${s.zones.join(' ')}`);
    // buy the next door at the round start (from round 2) and stand in that zone
    if (s.round >= 2 && doorOrder.length) { const f = doorOrder.shift(); flags.add(f); opened.push(f); const z = f.replace(/^enter_/, ''); if (respawn[z]) player.position = respawn[z].slice(); }
    lastRound = s.round; roundAt = t;
  }
  if (s.round > rounds || s.phase === 'over') break;
  if (i % 12) continue;
  for (const a of s.actors) {
    if (a.state === 'dead') { track.delete(a.id); continue; }
    if (!spawnedBy[a.id]) spawnedBy[a.id] = a.window !== null ? 'window' : a.state === 'rise' ? 'riser' : a.kind;
    if (['chase', 'melee'].includes(a.state)) { if (!seen.has(a.id)) seen.set(a.id, t); const shooter = [{ id: 'local', position: player.position }, ...others].map(o => ({ o, d: Math.hypot(a.pos[0] - o.position[0], a.pos[1] - o.position[1]) })).sort((x, y) => x.d - y.d)[0]; if (shooter.d < 250 && t - seen.get(a.id) > 1.5) { ai.damageActor(a.id, { amount: 1e7, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm', playerId: shooter.o.id }); kills[s.round] = (kills[s.round] ?? 0) + 1; continue; } }
    const k = track.get(a.id);
    if (!k || !MOVING.has(a.state) || k.state !== a.state) { track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; }
    if (Math.hypot(a.pos[0] - k.pos[0], a.pos[1] - k.pos[1], a.pos[2] - k.pos[2]) > 24) { track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; }
    if (t - k.at > 10) { stuck.push({ round: s.round, id: a.id, kind: a.kind, state: a.state, anim: a.anim, pos: a.pos, window: a.window, debug: ai.debugZombie?.(a.id) }); track.set(a.id, { pos: a.pos, at: t, state: a.state }); }
  }
}
const s = ai.state, how = Object.values(spawnedBy).reduce((m, k) => (m[k] = (m[k] ?? 0) + 1, m), {});
console.log(JSON.stringify({ rounds: lastRound, phase: s.phase, simulatedMinutes: Math.round(t / 60), roundTimes: log, totals, kills, spawnedBy: how, doorsOpened: opened, hitsOnPlayer: player.hits, players: 1 + others.length, hitsBy, pointsTo, stuckCount: stuck.length, stuck: stuck.slice(0, 10) }, null, 1));
