import { readFile } from 'node:fs/promises';
import { probeMpWorld } from './probe-mp-world.mjs';
import { createAI } from '../web/game/ai/director-ai.mjs';
import { DIRECTOR_RULES } from '../web/game/ai/director-core.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { originalMultiplayerSpawns } from '../web/runtime/native-mp-ents.mjs';
import { validateDirectorMessage } from '../runtime/matchmaking.mjs';

// DiRECTOR host soak with the ORIGINAL multiplayer collision: random channel
// traffic (valid placements, malformed messages, out-of-bounds and in-wall
// origins, over-budget spam, cancels, requests from a non-director), checked
// for: no host exception, exactly one director_result per request carrying a
// req, every outgoing message valid per validateDirectorMessage, budget within
// [0, max] and refilling at its income, traps hurting the survivor and never
// the director.
//   node tools/ai-soak-director.mjs [map=mp_nuked] [seconds=600] [seed=7]
const root = new URL('../', import.meta.url), map = process.argv[2] ?? 'mp_nuked', seconds = Number(process.argv[3] ?? 600);
let seed = Number(process.argv[4] ?? 7); const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const [pack, tables, dogJson] = await Promise.all([json(`build/ai-survival-pack-${map}.json`), json('build/ai-mw3-survival-tables.json'), json('build/ai-dog-motion.json')]);
const dogBin = await readFile(new URL('build/ai-dog-motion.bin', root));
const dogMotion = createMotionLibrary(dogJson, dogBin.buffer.slice(dogBin.byteOffset, dogBin.byteOffset + dogBin.length));
const { entities, db, collision } = await probeMpWorld(map);
const pick = l => l[Math.floor(random() * l.length)];
try {
  const spawns = originalMultiplayerSpawns(entities, 'ffa').respawn;
  const director = { position: spawns[0].origin.slice() }, survivor = { id: 'p2', position: spawns[3].origin.slice(), health: 100 };
  const damage = { director: 0, survivor: [] }, sent = [], problems = [];
  let listener = null;
  const net = { you: 'me', players: [{ id: 'me', role: 'director' }, { id: 'p2', role: 'player' }, { id: 'p3', role: 'player' }],
    relay: (kind, data) => { if (!validateDirectorMessage(kind, data)) problems.push(['invalid outgoing', kind, data]); sent.push([kind, data]); }, onRelay: fn => { listener = fn; return () => {}; } };
  const world = { mapId: map, random, trace: r => collision.trace(r), emit: () => {},
    player: { state: () => ({ position: director.position, role: 'director', targetable: false, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => { damage.director++; return { health: 100, downed: false }; } },
    players: () => [{ id: 'p2', position: survivor.position, role: 'player', downed: false }, { id: 'me', position: director.position, role: 'director' }],
    damageRemotePlayer: (id, amount, info) => damage.survivor.push([id, amount, info?.attacker]) };
  const ai = await createAI(world, { map, survivalData: { pack, tables, blockers: null, dogMotion }, net });
  const KINDS = [['soldier', 'actor_enemy_so_regular'], ['soldier', 'actor_enemy_so_easy'], ['dog', 'actor_enemy_dog'], ['juggernaut', 'actor_enemy_juggernaut_so_survival'], ['trap', 'claymore'], ['trap', 'bouncing_betty'], ['chopper', 'heli'], ['mysterybox', 'treasure_chest'], ['zombie', 'actor_zombie']];
  const nodes = pack.paths.nodes, reqs = new Map(), cancelsFor = new Map(); let n = 0, rejectedAtRelay = 0, sentRequests = 0, t = 0;
  const near = (p, r) => [p[0] + (random() - .5) * 2 * r, p[1] + (random() - .5) * 2 * r, p[2]];
  const message = () => {
    const req = 'r' + (++n), [kind, classname] = pick(KINDS), node = pick(nodes).origin, roll = random();
    if (roll < .55) return { from: 'me', kind: 'director_place', data: { req, kind, classname, origin: near(node, 40), yaw: random() * 360, cost: 0 } }; // walkable
    if (roll < .62) return { from: 'me', kind: 'director_place', data: { req, kind, classname, origin: [1e6, -1e6, 5e5], yaw: 0, cost: 0 } }; // out of bounds
    if (roll < .70) return { from: 'me', kind: 'director_place', data: { req, kind, classname, origin: near(node, 2000).map((v, i) => i === 2 ? v + 900 : v), yaw: 0, cost: 0 } }; // in walls / the sky
    if (roll < .76) return { from: 'me', kind: 'director_place', data: { req, kind, classname, origin: near(survivor.position, 60), yaw: 0, cost: 0 } }; // on top of a survivor
    if (roll < .82) return { from: 'p2', kind: 'director_place', data: { req, kind, classname, origin: node, yaw: 0, cost: 0 } }; // not the director
    if (roll < .86) return { from: 'me', kind: 'director_cancel', data: { req: 'r' + Math.max(1, n - 1 - Math.floor(random() * 5)) } };
    // Malformed.
    return { from: 'me', kind: 'director_place', data: pick([{ req, kind: 'nuke', classname, origin: node, yaw: 0, cost: 0 }, { req, kind, classname, origin: [NaN, 0, 0], yaw: 0, cost: 0 }, { req, kind, classname, origin: [0, 0], yaw: 0, cost: 0 }, { req, kind, classname: '<script>', origin: node, yaw: 0, cost: 0 }, { req, kind, classname, origin: node, yaw: 'x', cost: -5 }, null, { kind, origin: node }]) };
  };
  let lastBudget = null, regenChecks = 0, regenBad = 0;
  for (let i = 0; i < seconds * 60; i++) {
    // Bursts of spam every 20 s, otherwise a request about every 1.5 s.
    const burst = Math.floor(t) % 20 === 0 && i % 6 === 0, every = i % 90 === 0;
    if (burst || every) {
      const m = message();
      if (m.kind === 'director_place' && m.data?.req) { reqs.set(m.data.req, 0); sentRequests++; }
      if (m.kind === 'director_cancel') cancelsFor.set(m.data.req, (cancelsFor.get(m.data.req) ?? 0) + 1);
      if (m.kind === 'director_place' && !validateDirectorMessage(m.kind, m.data)) rejectedAtRelay++;
      try { listener(m); } catch (error) { problems.push(['host threw', m, String(error)]); }
    }
    try { ai.step(1 / 60); } catch (error) { problems.push(['step threw', String(error)]); break; }
    t += 1 / 60;
    // Survivor walks a slow circle near its spawn so traps can catch it.
    survivor.position = [spawns[3].origin[0] + Math.cos(t / 7) * 260, spawns[3].origin[1] + Math.sin(t / 7) * 260, spawns[3].origin[2]];
    // Budget: never below 0 or above max; with no spend in a second it refills by the income.
    if (i % 60 === 0) { const b = ai.budget; if (b < 0 || b > DIRECTOR_RULES.budget.max) problems.push(['budget out of range', b]); if (lastBudget !== null && !burst && !every && lastBudget.b < DIRECTOR_RULES.budget.max - 30 && lastBudget.spent === sentRequests) { regenChecks++; if (Math.abs(b - lastBudget.b - DIRECTOR_RULES.budget.regen) > 2) regenBad++; } lastBudget = { b, spent: sentRequests }; }
  }
  // Directed trap check: clear the field, then the survivor walks straight onto a claymore (facing its
  // approach) and over a bouncing betty, both on path nodes 400+ from the director and with a clear
  // line between the approach node and the trap; a claymore at the director's feet must not hurt the director.
  for (const a of ai.state.survival.actors) ai.damageActor(a.handle ?? a.id, { amount: 1e7, mod: 'MOD_RIFLE_BULLET' });
  for (const tr of ai.state.traps) ai.cancelTrap?.(tr.id);
  for (let i = 0; i < 60 * 40; i++) { ai.step(1 / 60); t += 1 / 60; }
  const trapCountBefore = damage.survivor.filter(d => /claymore|betty/.test(d[2] ?? '')).length, dirBefore = damage.director;
  const clear = (a, b) => collision.trace({ start: [a[0], a[1], a[2] + 30], end: [b[0], b[1], b[2] + 30], mask: 1 }).fraction >= .99;
  const pairs = []; for (const n of nodes) { if (pairs.length >= 2) break; const o = n.origin; if (Math.hypot(o[0] - director.position[0], o[1] - director.position[1]) < 900 || pairs.some(p => Math.hypot(p.trap[0] - o[0], p.trap[1] - o[1]) < 900)) continue;
    const from = n.links.map(l => nodes[l[0]].origin).find(m => { const d = Math.hypot(m[0] - o[0], m[1] - o[1]); return d > 220 && d < 400 && Math.abs(m[2] - o[2]) < 24 && clear(m, o); }); if (from) pairs.push({ trap: o.slice(), from: from.slice() }); }
  const walk = async (from, to, seconds) => { for (let i = 0; i < 60 * seconds; i++) { const f = Math.min(1, i / (60 * seconds * .7)); survivor.position = from.map((v, k) => v + (to[k] - v) * f); ai.step(1 / 60); t += 1 / 60; } };
  const placedTraps = [];
  if (pairs[0]) { placedTraps.push(ai.request({ req: 'tc', kind: 'trap', classname: 'claymore', origin: pairs[0].trap, yaw: Math.atan2(pairs[0].from[1] - pairs[0].trap[1], pairs[0].from[0] - pairs[0].trap[0]) * 180 / Math.PI, cost: 0 })); survivor.position = pairs[0].from.slice(); await walk(pairs[0].from, pairs[0].trap, 6); }
  if (pairs[1]) { for (let i = 0; i < 60 * 3; i++) { ai.step(1 / 60); t += 1 / 60; } placedTraps.push(ai.request({ req: 'tb', kind: 'trap', classname: 'bouncing_betty', origin: pairs[1].trap, yaw: 0, cost: 0 })); survivor.position = pairs[1].from.slice(); await walk(pairs[1].from, pairs[1].trap, 6); }
  for (let i = 0; i < 60 * 3; i++) { ai.step(1 / 60); t += 1 / 60; }
  placedTraps.push(ai.request({ req: 'td', kind: 'trap', classname: 'claymore', origin: director.position.map((v, i) => i === 0 ? v + 140 : v), yaw: 180, cost: 0 }));
  for (let i = 0; i < 60 * 5; i++) { ai.step(1 / 60); t += 1 / 60; }
  const directed = { placed: placedTraps.map(r => r.ok ? 'ok' : r.reason), survivorTrapHits: damage.survivor.filter(d => /claymore|betty/.test(d[2] ?? '')).length - trapCountBefore, directorHits: damage.director - dirBefore };
  const cancelReqs = new Set(); // cancels answer with the placement's req (protocol), so they are not double answers
  for (const [kind, data] of sent) if (kind === 'director_result' && data.reason === 'cancelled') cancelReqs.add(data.req);
  for (const [kind, data] of sent) if (kind === 'director_result' && reqs.has(data.req)) reqs.set(data.req, reqs.get(data.req) + 1);
  // One answer per placement plus one per cancel sent for it (cancels answer with the placement's req).
  const unanswered = [...reqs.entries()].filter(([, c]) => c === 0).length, doubled = [...reqs.entries()].filter(([r, c]) => c > 1 + (cancelsFor.get(r) ?? 0)).length;
  const results = sent.filter(([k]) => k === 'director_result').map(([, d]) => d), reasons = {};
  for (const r of results) { const k = r.ok ? 'ok' : r.reason; reasons[k] = (reasons[k] ?? 0) + 1; }
  const trapHits = damage.survivor.filter(d => /claymore|betty/.test(d[2] ?? ''));
  console.log(JSON.stringify({ map, seconds, requests: sentRequests, rejectedAtRelayValidation: rejectedAtRelay, results: results.length, reasons, unanswered, answeredTwice: doubled,
    budgetBroadcasts: sent.filter(([k]) => k === 'director_budget').length, regenChecks, regenOff: regenBad, directorHits: damage.director, survivorHits: damage.survivor.length, survivorTrapHits: trapHits.length,
    alive: ai.state.survival.alive, traps: ai.state.traps.length, directed, problems: problems.length, firstProblems: problems.slice(0, 5) }, null, 1));
} finally { db.dispose(); }
