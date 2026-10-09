import { readFile } from 'node:fs/promises';
import { probeMpWorld } from './probe-mp-world.mjs';
import { createMpBots } from '../web/game/ai/mp-bots.mjs';

// MP bots soak, headless on each map's ORIGINAL collision: a bots-only lobby (6v6 TDM by default)
// for N simulated minutes. Per map: kills per bot, team scores / spread, stuck bots (alive,
// no target, moved < 24 units in 10 s), ms per step. Hard wall-clock cap per map.
//   node tools/ai-soak-mp-bots.mjs [maps=mp_nuked,mp_cosmodrome,mp_array,mp_firingrange,mp_mountain] [minutes=5] [mode=tdm] [seed=7] [capSeconds=150]
const root = new URL('../', import.meta.url);
const maps = (process.argv[2] ?? 'mp_nuked,mp_cosmodrome,mp_array,mp_firingrange,mp_mountain').split(','), minutes = Number(process.argv[3] ?? 5), mode = process.argv[4] ?? 'tdm', seed0 = Number(process.argv[5] ?? 7), cap = Number(process.argv[6] ?? 150) * 1000;
const results = [];
for (const map of maps) {
  const pack = JSON.parse(await readFile(new URL(`build/ai-survival-pack-${map}.json`, root), 'utf8'));
  const { entities, db, collision } = await probeMpWorld(map);
  try {
    let seed = seed0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const objEvents = {}; const world = { mapId: map, random, trace: r => collision.trace(r), emit: (e, p) => { if (e === 'mp_objective') objEvents[p.type] = (objEvents[p.type] ?? 0) + 1; }, players: () => [] };
    const ai = await createMpBots(world, { map, mode, lobbySize: 12, difficulty: ['recruit', 'regular', 'hardened'], entities, data: { pack }, rules: { scoreLimit: 1e9, timeLimit: 1e9 }, objectiveRules: mode === 'sd' ? { roundsToWin: 1e9 } : undefined });
    const dt = 1 / 60, steps = Math.round(minutes * 60 / dt), track = new Map(), stuck = []; let t = 0, worst = 0, done = 0, over8 = 0; const times = [];
    const wall0 = performance.now();
    for (let i = 0; i < steps; i++) {
      const s0 = performance.now(); ai.step(dt); const ms = performance.now() - s0; worst = Math.max(worst, ms); if (ms > 8) over8++; times.push(ms); t += dt; done++;
      if (performance.now() - wall0 > cap) break;
      if (i % 15) continue;
      for (const b of ai.bots) {
        if (b.state === 'dead' || b.botTarget || b.atObjective) { track.delete(b.id); continue; }
        const k = track.get(b.id);
        if (!k || Math.hypot(b.pos[0] - k.pos[0], b.pos[1] - k.pos[1], b.pos[2] - k.pos[2]) > 24) { track.set(b.id, { pos: b.pos.slice(), at: t }); continue; }
        if (t - k.at > 10) { stuck.push({ id: b.id, pos: b.pos.map(Math.round), state: b.state, node: b.node, roam: b.roam, path: b.path?.length ?? null, move: b.anim.move }); track.set(b.id, { pos: b.pos.slice(), at: t }); }
      }
    }
    const wall = performance.now() - wall0, st = ai.state, perBot = st.bots.map(b => ({ id: b.id, team: b.team, diff: b.difficulty, k: st.stats['bot' + b.id]?.kills ?? 0, d: st.stats['bot' + b.id]?.deaths ?? 0 }));
    const kills = perBot.map(b => b.k), byDiff = {}; for (const b of perBot) { (byDiff[b.diff] ??= { k: 0, d: 0 }); byDiff[b.diff].k += b.k; byDiff[b.diff].d += b.d; }
    results.push({ map, mode, simMinutes: Math.round(t / 6) / 10, capped: done < steps, scores: st.scores, totalKills: kills.reduce((a, b) => a + b, 0), killsPerBot: perBot.map(b => `${b.team === 'axis' ? 'X' : 'A'}${b.id}:${b.k}/${b.d}`).join(' '), minMaxKills: [Math.min(...kills), Math.max(...kills)], byDifficulty: byDiff, objective: objEvents, objectiveState: ai.objective ? (({ events, ...s }) => s)(ai.objective) : null, stuck: stuck.length, firstStuck: stuck.slice(0, 3), msPerStep: Math.round(wall / done * 100) / 100, worstStepMs: Math.round(worst), p99Ms: Math.round(times.sort((a, b) => a - b)[Math.floor(times.length * .99)] * 100) / 100, stepsOver8ms: over8 });
    console.error(JSON.stringify(results.at(-1)));
  } finally { db.dispose(); }
}
console.log(JSON.stringify(results));
