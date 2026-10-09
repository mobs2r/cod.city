import { readFile } from 'node:fs/promises';
import { probeMpWorld } from './probe-mp-world.mjs';
import { createAI } from '../web/game/ai/survival-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { originalMultiplayerSpawns } from '../web/runtime/native-mp-ents.mjs';

// Survival soak, headless with each map's ORIGINAL collision: waves 1..N, the
// player at an original spawn kills enemies that close within 600 after 6 s
// or that engage him from range (choppers once they have been on station 8 s). Watchdog: an enemy that
// should be closing in (state move / chase / fly_in) and moves < 24 units in
// 10 s is reported; a wave that has not ended 300 s after it started is
// reported and cleared so the soak goes on.
//   node tools/ai-soak-survival.mjs [maps=mp_nuked,mp_cosmodrome,mp_array,mp_firingrange,mp_mountain] [waves=25] [seeds=7,31]
const root = new URL('../', import.meta.url);
const maps = (process.argv[2] ?? 'mp_nuked,mp_cosmodrome,mp_array,mp_firingrange,mp_mountain').split(','), waves = Number(process.argv[3] ?? 25), seeds = (process.argv[4] ?? '7,31').split(',').map(Number), playerCount = Number(process.argv[5] ?? 1);
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const tables = await json('build/ai-mw3-survival-tables.json'), dogJson = await json('build/ai-dog-motion.json'), dogBin = await readFile(new URL('build/ai-dog-motion.bin', root));
const dogMotion = createMotionLibrary(dogJson, dogBin.buffer.slice(dogBin.byteOffset, dogBin.byteOffset + dogBin.length));
const MOVING = new Set(['move', 'chase', 'fly_in']);
const results = [];
for (const map of maps) {
  const pack = await json(`build/ai-survival-pack-${map}.json`);
  const { entities, db, collision } = await probeMpWorld(map);
  try {
    for (const seed0 of seeds) {
      let seed = seed0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const spawn = originalMultiplayerSpawns(entities, 'ffa').respawn[seed0 % 7];
      const player = { position: spawn.origin.slice(), hits: 0 };
      // Co-op: the others stand at other original spawns 250-900 from the host.
      const others = originalMultiplayerSpawns(entities, 'ffa').respawn.filter(s => { const d = Math.hypot(s.origin[0] - player.position[0], s.origin[1] - player.position[1]); return d > 250 && d < 900; }).slice(0, playerCount - 1).map((s, k) => ({ id: 'p' + (k + 2), position: s.origin.slice() }));
      const hitsBy = { local: 0 }, cashTo = {};
      const world = { mapId: map, random, trace: r => collision.trace(r), emit: () => {},
        player: { state: () => ({ position: player.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => { player.hits++; hitsBy.local++; return { health: 100, downed: false }; } },
        economy: { add: p => { cashTo.local = (cashTo.local ?? 0) + p; } },
        players: () => others.map(o => ({ id: o.id, position: o.position, role: 'player', downed: false })),
        damageRemotePlayer: id => { hitsBy[id] = (hitsBy[id] ?? 0) + 1; }, awardPoints: (id, p) => { cashTo[id] = (cashTo[id] ?? 0) + p; } };
      const ai = await createAI(world, { map, data: { pack, tables, blockers: null, dogMotion }, startDelay: 1, intermission: 2 });
      const dt = 1 / 60; let t = 0, wave = 0, waveAt = 0; const born = new Map(), track = new Map(), stuck = [], stalled = [], waveTimes = [];
      for (let i = 0; i < 60 * 60 * 120; i++) {
        ai.step(dt); t += dt;
        const s = ai.state;
        if (s.wave !== wave) { if (wave) waveTimes.push(Math.round(t - waveAt)); wave = s.wave; waveAt = t; }
        if (s.wave > waves) break;
        if (i % 15) continue;
        if (s.phase === 'wave' && t - waveAt > 300) { stalled.push({ wave: s.wave, alive: s.alive, squadsLeft: s.squadsLeft, actors: s.actors.filter(a => a.state !== 'dead').map(a => `${a.ref}:${a.state}@${a.pos.join(',')}`).slice(0, 6) }); for (const a of s.actors) ai.damageActor(a.id, { amount: 1e7, mod: 'MOD_RIFLE_BULLET' }); waveAt = t; continue; }
        for (const a of s.actors) {
          if (a.state === 'dead') { track.delete(a.id); continue; }
          if (!born.has(a.id)) born.set(a.id, t);
          const shooter = [{ id: 'local', position: player.position }, ...others].map(o => ({ o, d: Math.hypot(a.pos[0] - o.position[0], a.pos[1] - o.position[1]) })).sort((x, y) => x.d - y.d)[0], d = shooter.d;
          const kill = a.kind === 'chopper' ? a.state === 'attack' && t - born.get(a.id) > 8 : (d < 600 || a.state === 'engage') && t - born.get(a.id) > 6; // a player shoots back at anyone engaging him
          if (kill) { ai.damageActor(a.id, { amount: 1e7, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET', playerId: shooter.o.id }); continue; }
          const k = track.get(a.id);
          if (!k || !MOVING.has(a.state) || k.state !== a.state || Math.hypot(a.pos[0] - k.pos[0], a.pos[1] - k.pos[1], a.pos[2] - k.pos[2]) > 24) { track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; }
          if (t - k.at > 10) { stuck.push({ wave: s.wave, ref: a.ref, kind: a.kind, state: a.state, pos: a.pos, dist: Math.round(d), dbg: ai.debugActor?.(a.id) }); track.set(a.id, { pos: a.pos, at: t, state: a.state }); }
        }
      }
      results.push({ map, seed: seed0, wavesDone: Math.min(wave, waves + 1) - 1, minutes: Math.round(t / 60), slowestWave: Math.max(...waveTimes), stuck: stuck.length, stalledWaves: stalled.length, hits: player.hits, players: 1 + others.length, hitsBy, cashTo, firstStuck: stuck.slice(0, 3), firstStalled: stalled.slice(0, 2) });
      console.error(JSON.stringify(results.at(-1)));
    }
  } finally { db.dispose(); }
}
console.log(JSON.stringify(results));
