import { readFile } from 'node:fs/promises';
import { probeMpWorld } from './probe-mp-world.mjs';
import { createAI } from '../web/game/ai/survival-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { originalMultiplayerSpawns } from '../web/runtime/native-mp-ents.mjs';

// Survival waves 1-3 headless on a Black Ops multiplayer map with the ORIGINAL
// collision (CM_BoxTrace through the multiplayer REL database): the player
// stands at an original spawn and kills anything that closes within 500 after
// it has been alive 6 s; a watchdog flags enemies that stop moving while they
// should be closing in. Reports wave timings, kinds, hits taken and stuck AI.
//   node tools/ai-sim-mp-survival.mjs mp_mountain
const root = new URL('../', import.meta.url), map = process.argv[2] ?? 'mp_nuked';
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const [pack, tables, dogJson] = await Promise.all([json(`build/ai-survival-pack-${map}.json`), json('build/ai-mw3-survival-tables.json'), json('build/ai-dog-motion.json')]);
const dogBin = await readFile(new URL('build/ai-dog-motion.bin', root));
const dogMotion = createMotionLibrary(dogJson, dogBin.buffer.slice(dogBin.byteOffset, dogBin.byteOffset + dogBin.length));
const { entities, db, collision } = await probeMpWorld(map);
try {
  const spawn = originalMultiplayerSpawns(entities, 'ffa').respawn[0];
  const player = { position: spawn.origin.slice(), hits: 0, byKind: {} };
  let seed = 9; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const events = {}, waves = [];
  const world = { mapId: map, random, trace: r => collision.trace(r), emit: (e, d) => { events[e] = (events[e] ?? 0) + 1; if (e === 'wave_start' || e === 'wave_end') waves.push([e, d.wave, Math.round(t)]); },
    player: { state: () => ({ position: player.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }),
      damage: (a, info) => { player.hits++; const k = info.attacker.split(':')[0]; player.byKind[k] = (player.byKind[k] ?? 0) + 1; return { health: 100, downed: false }; } } };
  const ai = await createAI(world, { map, data: { pack, tables, blockers: null, dogMotion }, startDelay: 2, intermission: 3 });
  let t = 0; const born = new Map(), last = new Map(), stuck = new Set(), kinds = new Set();
  for (let i = 0; i < 60 * 600; i++) {
    ai.step(1 / 60); t += 1 / 60;
    const s = ai.state; if (s.wave > 3) break;
    if (process.env.TRACE_ID && i % 60 === 0) { const a = s.actors.find(x => x.id === Number(process.env.TRACE_ID)); if (a) console.log(Math.round(t), JSON.stringify(a), JSON.stringify(ai.debugActor?.(a.id) ?? null)); }
    for (const a of s.actors) {
      if (a.state === 'dead') continue;
      kinds.add(a.ref); if (!born.has(a.id)) born.set(a.id, t);
      const d = Math.hypot(a.pos[0] - player.position[0], a.pos[1] - player.position[1]);
      if (d < 500 && t - born.get(a.id) > 6) { ai.damageActor(a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); continue; }
      if (i % 600 === 0) { const p = last.get(a.id); if (p && d > 500 && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 16 && a.kind !== 'chopper') stuck.add(`${a.ref}#${a.id}@${a.pos.join(',')}:${a.state}`); last.set(a.id, a.pos.slice()); }
    }
    // Slow closers: after 40 s anything alive is killed so the run keeps moving (reported).
    for (const a of s.actors) if (a.state !== 'dead' && t - (born.get(a.id) ?? t) > 40) { ai.damageActor(a.id, { amount: 1e5, mod: 'MOD_RIFLE_BULLET' }); stuck.add(`slow ${a.ref}#${a.id}@${a.pos.join(',')}`); }
  }
  console.log(JSON.stringify({ map, spawn: spawn.origin.map(Math.round), seconds: Math.round(t), waves, kinds: [...kinds], hits: player.hits, hitBy: player.byKind, stuck: [...stuck].slice(0, 8), stuckCount: stuck.size, events }));
} finally { db.dispose(); }
