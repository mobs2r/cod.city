import test from 'node:test';
import assert from 'node:assert/strict';
import { createMpBots, BOT_DIFFICULTY } from '../web/game/ai/mp-bots.mjs';

// A 9x9 grid of path nodes 128 apart (open ground), spawns at the corners; a clear trace everywhere.
function arena() {
  const nodes = [];
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) nodes.push({ origin: [x * 128, y * 128, 0], links: [] });
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) { const i = y * 9 + x; for (const [dx, dy] of [[1, 0], [0, 1]]) { if (x + dx > 8 || y + dy > 8) continue; const j = (y + dy) * 9 + x + dx; nodes[i].links.push([j, 128, 0]); nodes[j].links.push([i, 128, 0]); } }
  const spawns = [[0, 0], [1024, 0], [0, 1024], [1024, 1024], [512, 0], [512, 1024]].map(([x, y]) => ({ origin: [x, y, 0], angles: [0, 0, 0] }));
  return { pack: { paths: { nodes }, nodeGround: null, spawns } };
}
const seeded = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
const clear = () => ({ fraction: 1, startSolid: false });

test('mp bots: TDM fills the lobby, splits teams, fights, scores and respawns', async () => {
  const events = [];
  const ai = await createMpBots({ random: seeded(5), trace: clear, emit: (e, p) => events.push([e, p]), players: () => [] }, { mode: 'tdm', lobbySize: 6, difficulty: 'hardened', data: arena(), rules: { scoreLimit: 1e9 } });
  assert.equal(ai.bots.length, 6);
  assert.deepEqual(ai.bots.map(b => b.team).sort(), ['allies', 'allies', 'allies', 'axis', 'axis', 'axis']);
  for (let i = 0; i < 60 * 60; i++) ai.step(1 / 60);
  const kills = events.filter(([e]) => e === 'mp_kill');
  assert.ok(kills.length >= 3, `kills ${kills.length}`);
  const team = id => ai.bots.find(b => 'bot' + b.id === id)?.team;
  assert.ok(kills.every(([, p]) => team(p.killer) !== team(p.victim)), 'no friendly kills');
  assert.equal(ai.state.scores.allies + ai.state.scores.axis, kills.length);
  assert.ok(events.some(([e]) => e === 'mp_bot_spawn'), 'dead bots respawn');
  const snap = ai.snapshot();
  assert.equal(snap.bots.length, 6);
  assert.ok(snap.bots.every(b => b.pos.length === 3 && typeof b.kills === 'number' && b.anim && ['allies', 'axis'].includes(b.team)));
});

test('mp bots: humans take bot slots; human kills score; bots shoot humans through damageRemotePlayer', async () => {
  const hits = [];
  const humans = [{ id: 'p2', position: [512, 512, 0], team: 'axis' }];
  const ai = await createMpBots({ random: seeded(9), trace: clear, players: () => humans, damageRemotePlayer: (id, amount) => { hits.push(id); return { health: 100 }; },
    player: { state: () => ({ position: [0, 512, 0], team: 'allies', health: 100 }), damage: () => ({ health: 100 }) } }, { mode: 'tdm', lobbySize: 4, data: arena(), rules: { scoreLimit: 1e9 } });
  assert.equal(ai.bots.length, 2);
  const enemy = ai.bots.find(b => b.team === 'axis');
  const r = ai.damageActor(enemy.id, { amount: 150, playerId: 'local', hitLocation: 'head' });
  assert.equal(r.killed, true); assert.equal(r.points, 100);
  assert.equal(ai.state.scores.allies, 1);
  const friend = ai.bots.find(b => b.team === 'allies');
  assert.equal(ai.damageActor(friend.id, { amount: 150, playerId: 'local' }).killed, false, 'no friendly fire from humans');
  for (let i = 0; i < 60 * 40; i++) ai.step(1 / 60);
  assert.ok(hits.includes('p2'), 'remote human was shot');
});

// Original-style gametype entities on the arena (same classnames / keys as the BO MP MapEnts).
const sp = (classname, x, y) => ({ classname, origin: `${x} ${y} 0` });
const ents = [
  ...[[0, 0], [128, 0], [0, 128]].map(([x, y]) => sp('mp_dom_spawn_allies_start', x, y)), ...[[1024, 1024], [896, 1024], [1024, 896]].map(([x, y]) => sp('mp_dom_spawn_axis_start', x, y)),
  ...[[0, 512], [1024, 512], [512, 0], [512, 1024]].map(([x, y]) => sp('mp_dom_spawn', x, y)),
  { classname: 'trigger_radius', targetname: 'flag_primary', script_gameobjectname: 'dom onslaught', script_label: '_a', origin: '256 256 0', radius: '160', height: '128' },
  { classname: 'trigger_radius', targetname: 'flag_primary', script_gameobjectname: 'dom onslaught', script_label: '_b', origin: '512 512 0', radius: '160', height: '128' },
  { classname: 'trigger_radius', targetname: 'flag_primary', script_gameobjectname: 'dom onslaught', script_label: '_c', origin: '768 768 0', radius: '160', height: '128' },
  ...[[0, 0], [128, 0], [0, 128]].map(([x, y]) => sp('mp_sd_spawn_attacker', x, y)), ...[[1024, 1024], [896, 1024], [1024, 896]].map(([x, y]) => sp('mp_sd_spawn_defender', x, y)),
  { classname: 'script_model', targetname: 'sd_bomb', origin: '64 64 0' },
  { classname: 'trigger_use_touch', targetname: 'bombzone', script_gameobjectname: 'bombzone', script_label: '_a', origin: '896 640 0' },
  { classname: 'trigger_use_touch', targetname: 'bombzone', script_gameobjectname: 'bombzone', script_label: '_b', origin: '640 896 0' },
  ...[[0, 0], [128, 0]].map(([x, y]) => sp('mp_tdm_spawn_allies_start', x, y)), ...[[1024, 1024], [896, 1024]].map(([x, y]) => sp('mp_tdm_spawn_axis_start', x, y)),
  ...[[0, 512], [1024, 512], [512, 0], [512, 1024]].map(([x, y]) => sp('mp_tdm_spawn', x, y)),
  { classname: 'script_model', targetname: 'hq_hardpoint', script_gameobjectname: 'hq', origin: '512 512 0' },
  { classname: 'script_model', targetname: 'hq_hardpoint', script_gameobjectname: 'hq', origin: '256 768 0' },
];
const peaceful = () => ({ fraction: 0, startSolid: false }); // nobody sees anybody: objectives only

test('mp bots: domination captures flags from the original flag_primary triggers', async () => {
  const ev = [];
  const ai = await createMpBots({ random: seeded(4), trace: clear, emit: (e, p) => e === 'mp_objective' && ev.push(p), players: () => [] }, { mode: 'dom', lobbySize: 6, entities: ents, data: arena() });
  for (let i = 0; i < 60 * 120; i++) ai.step(1 / 60);
  assert.ok(ev.filter(e => e.type === 'dom_captured').length >= 2, JSON.stringify(ai.objective.flags));
  assert.ok(ai.state.scores.allies + ai.state.scores.axis > 0, 'held flags score');
});

test('mp bots: search & destroy takes the bomb, plants, and rounds end without respawns', async () => {
  const ev = [];
  const ai = await createMpBots({ random: seeded(6), trace: peaceful, emit: (e, p) => e === 'mp_objective' && ev.push(p), players: () => [] }, { mode: 'sd', lobbySize: 6, entities: ents, data: arena() });
  for (let i = 0; i < 60 * 70 && !ev.some(e => e.type === 'sd_round_end'); i++) ai.step(1 / 60);
  const types = ev.map(e => e.type);
  assert.ok(types.includes('sd_bomb_taken') && types.includes('sd_planted'), types.join(','));
  assert.ok(types.includes('sd_round_end'), 'planted bomb detonates or is defused');
  // eliminated bots stay down for the round
  const victim = ai.bots.find(b => b.state !== 'dead'); ai.damageActor(victim.id, { amount: 500 });
  for (let i = 0; i < 60 * 6; i++) ai.step(1 / 60);
  assert.equal(victim.state === 'dead' || ev.filter(e => e.type === 'sd_round_start').length > 1, true);
});

test('mp bots: headquarters is captured from an hq_hardpoint and scores while held', async () => {
  const ev = [];
  const ai = await createMpBots({ random: seeded(8), trace: clear, emit: (e, p) => e === 'mp_objective' && ev.push(p), players: () => [] }, { mode: 'hq', lobbySize: 6, entities: ents, data: arena() });
  for (let i = 0; i < 60 * 60; i++) ai.step(1 / 60);
  assert.ok(ev.some(e => e.type === 'hq_captured'), ev.map(e => e.type).join(','));
  assert.ok(ai.state.scores.allies + ai.state.scores.axis > 0);
});

test('mp bots: FFA has one team per bot; difficulty tiers are ordered', async () => {
  const ai = await createMpBots({ random: seeded(3), trace: clear, players: () => [] }, { mode: 'ffa', lobbySize: 5, data: arena() });
  assert.equal(new Set(ai.bots.map(b => b.team)).size, 5);
  const { recruit, regular, hardened } = BOT_DIFFICULTY;
  assert.ok(recruit.reaction[0] > regular.reaction[0] && regular.reaction[0] > hardened.reaction[0]);
  assert.ok(recruit.accuracy < regular.accuracy && regular.accuracy < hardened.accuracy);
});
