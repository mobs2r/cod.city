import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { createDirectorCore, TRAPS, directorKindFor, CHANNEL_REASON } from '../web/game/ai/director-core.mjs';
import { createAI, createDirectorChannel } from '../web/game/ai/director-ai.mjs';
import { validateDirectorMessage } from '../runtime/matchmaking.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';

function coreEnv(overrides = {}) {
  const s = { time: 0, players: [{ id: 'p1', position: [0, 0, 0] }], spawned: [], damage: [], events: [] };
  const env = { now: () => s.time, players: () => s.players, nav: p => p, spawn: (def, pos) => { s.spawned.push([def.type, pos]); return s.spawned.length; }, alive: () => s.spawned.length,
    damagePlayer: (id, amount, info) => s.damage.push([id, amount, info.attacker]), emit: (e, d) => s.events.push([e, d]), ...overrides };
  return { s, core: createDirectorCore(env) };
}

test('director commands are checked for budget, cooldown and placement', () => {
  const { s, core } = coreEnv();
  assert.equal(core.place({ what: 'zombie', pos: [100, 0, 0] }).reason, 'too_close');
  assert.equal(core.place({ what: 'nope', pos: [900, 0, 0] }).reason, 'unknown');
  assert.equal(core.place({ what: 'zombie', pos: [900, 0] }).reason, 'bad_position');
  assert.ok(core.place({ what: 'zombie', pos: [900, 0, 0] }).ok);
  assert.equal(core.place({ what: 'zombie', pos: [900, 50, 0] }).reason, 'cooldown');
  s.time = 1; assert.ok(core.place({ what: 'soldier', pos: [900, 90, 0] }).ok);
  assert.equal(core.place({ what: 'juggernaut', pos: [900, 200, 0] }).reason, 'budget');
  s.time = 120; assert.ok(core.place({ what: 'juggernaut', pos: [900, 200, 0] }).ok);
  assert.deepEqual(s.spawned.map(x => x[0]), ['zombie', 'regular', 'jug_regular']);
});

test('claymores fire on players in front after the grace; betties pop and explode', () => {
  const { s, core } = coreEnv();
  s.players[0].position = [0, 0, 0];
  assert.ok(core.place({ what: 'claymore', pos: [300, 0, 0], yaw: 180 }).ok); // facing -x, toward the player side
  s.time = 2; core.place({ what: 'betty', pos: [-300, 0, 0] });
  s.time = 3; core.step(); assert.equal(s.damage.length, 0);
  s.players[0].position = [180, 0, 0]; s.time = 3.1; core.step(); // in the claymore cone, 120 away
  s.time = 3.1 + TRAPS.claymore.grace + .01; core.step();
  assert.equal(s.damage.length, 1); assert.equal(s.damage[0][2], 'director:claymore'); assert.ok(s.damage[0][1] < 200 && s.damage[0][1] > 50);
  s.players[0].position = [-250, 0, 0]; s.time = 4; core.step(); s.time = 4.5; core.step();
  assert.equal(s.damage.length, 2); assert.equal(s.damage[1][2], 'director:betty');
  assert.equal(core.traps.length, 0);
});

test('the DiRECTOR channel adapter answers in the MATCHMAKING.md shapes', () => {
  const { core } = coreEnv(); const sent = []; let listener = null;
  const net = { you: 'host', players: [{ id: 'host', role: 'director' }, { id: 'p2', role: 'player' }], relay: (k, d) => sent.push([k, d]), onRelay: fn => { listener = fn; return () => {}; } };
  let n = 1;
  createDirectorChannel({ net, handle: d => { const what = directorKindFor(d); const r = core.place({ what, pos: d.origin, yaw: d.yaw }); return r.ok ? { ok: true, handle: n++, cost: core.cost(what), budget: r.budget } : { ok: false, reason: CHANNEL_REASON[r.reason] }; }, cancel: () => false, budget: () => ({ points: core.budget, income: core.income, max: core.max }) });
  listener({ from: 'p2', kind: 'director_place', data: { req: 'a1', kind: 'zombie', classname: 'actor_zombie', origin: [900, 0, 0], yaw: 0, cost: 100 } });
  listener({ from: 'host', kind: 'director_place', data: { req: 'a2', kind: 'soldier', classname: 'actor_enemy_so_elite', origin: [900, 0, 0], yaw: 0, cost: 350 } });
  listener({ from: 'host', kind: 'director_place', data: { req: 'a3', kind: 'soldier', classname: 'actor_enemy_so_elite', origin: [100, 0, 0], yaw: 0, cost: 350 } });
  for (const [kind, data] of sent) assert.ok(validateDirectorMessage(kind, data), `${kind} ${JSON.stringify(data)} passes the server validator`);
  const results = sent.filter(([k]) => k === 'director_result').map(([, d]) => [d.req, d.ok, d.reason ?? d.cost]);
  assert.deepEqual(results, [['a1', false, 'invalid'], ['a2', true, 350], ['a3', false, 'cooldown']]);
  assert.ok(sent.some(([k, d]) => k === 'director_budget' && d.points === 650 && d.max === 3000));
  assert.equal(directorKindFor({ kind: 'juggernaut', classname: 'actor_enemy_juggernaut_riotshield' }), 'jug_riotshield');
  assert.equal(directorKindFor({ kind: 'trap', classname: 'mine_bouncing_betty' }), 'betty');
});

test('DiRECTOR on Kino spawns zombies, quads, dogs and infantry through the two AIs', async context => {
  const needed = ['build/kino-paths.json', 'build/kino-map.json', 'build/ai-kino-sources.json', 'build/ai-kino-blockers.json', 'build/ai-survival-pack-zombie_theater.json', 'build/ai-mw3-survival-tables.json', 'build/ai-zombie-motion.json', 'build/ai-zombie-motion.bin', 'build/ai-dog-motion.json', 'build/ai-dog-motion.bin', 'build/ai-quad-motion.json', 'build/ai-quad-motion.bin'];
  for (const path of needed) {
    try { await access(new URL('../' + path, import.meta.url)); }
    catch (error) { if (error?.code === 'ENOENT') return context.skip('Kino and survival packs are not in this checkout.'); throw error; }
  }
  const json = async p => JSON.parse(await readFile(new URL('../' + p, import.meta.url), 'utf8'));
  const lib = async name => { const j = await json(`build/${name}.json`), b = await readFile(new URL(`../build/${name}.bin`, import.meta.url)); return createMotionLibrary(j, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
  const [paths, map, sources, blockers, pack, tables] = await Promise.all(['build/kino-paths.json', 'build/kino-map.json', 'build/ai-kino-sources.json', 'build/ai-kino-blockers.json', 'build/ai-survival-pack-zombie_theater.json', 'build/ai-mw3-survival-tables.json'].map(json));
  const [motion, dogMotion, quadMotion] = await Promise.all(['ai-zombie-motion', 'ai-dog-motion', 'ai-quad-motion'].map(lib));
  const player = [-101, -1256, 80];
  const world = { paths, map, player: { state: () => ({ position: player, stance: 'stand', velocity: [0, 0, 0] }), damage: () => ({ downed: false }) } };
  const ai = await createAI(world, { survivalData: { pack, tables, blockers, dogMotion }, zombieData: { sources, blockers, motion, dogMotion, quadMotion } });
  const results = ['zombie', 'quad', 'dog', 'regular', 'claymore'].map((what, i) => ai.place({ what, pos: [-101 + 700 * Math.cos(i), -1256 + 700 * Math.sin(i), 80] }));
  assert.ok(results.filter(r => r.ok).length >= 3, JSON.stringify(results));
  for (let i = 0; i < 60; i++) ai.step(1 / 60);
  assert.ok(ai.state.zombies.alive + ai.state.survival.alive >= 2);
});
