import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMpBots } from '../web/game/ai/mp-bots.mjs';
import { createBotMatchHost, createBotMatchView, normalizeBotSettings, botsRun, objectiveText, humanSpawn, BOT_LOBBY_OPTIONS } from '../web/game/mp-bot-match.mjs';
import { createMpNetMatch } from '../web/game/mp-net-match.mjs';
import { MultiplayerRules, PLAYLISTS, createMatchConfig } from '../web/game/session.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { createSurvivalWorld } from '../web/game/survival-world.mjs';

// The arena from tests/ai-mp-bots.test.mjs: 9x9 nodes 128 apart, corner spawns.
function arena() {
  const nodes = [];
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) nodes.push({ origin: [x * 128, y * 128, 0], links: [] });
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) { const i = y * 9 + x; for (const [dx, dy] of [[1, 0], [0, 1]]) { if (x + dx > 8 || y + dy > 8) continue; const j = (y + dy) * 9 + x + dx; nodes[i].links.push([j, 128, 0]); nodes[j].links.push([i, 128, 0]); } }
  const spawns = [[0, 0], [1024, 0], [0, 1024], [1024, 1024], [512, 0], [512, 1024]].map(([x, y]) => ({ origin: [x, y, 0], angles: [0, 0, 0] }));
  return { pack: { paths: { nodes }, nodeGround: null, spawns } };
}
const sp = (classname, x, y) => ({ classname, origin: `${x} ${y} 0` });
const ents = [
  ...[[0, 0], [128, 0], [0, 128]].map(([x, y]) => sp('mp_sd_spawn_attacker', x, y)), ...[[1024, 1024], [896, 1024], [1024, 896]].map(([x, y]) => sp('mp_sd_spawn_defender', x, y)),
  { classname: 'script_model', targetname: 'sd_bomb', origin: '64 64 0' },
  { classname: 'trigger_use_touch', targetname: 'bombzone', script_gameobjectname: 'bombzone', script_label: '_a', origin: '896 640 0' },
  { classname: 'trigger_use_touch', targetname: 'bombzone', script_gameobjectname: 'bombzone', script_label: '_b', origin: '640 896 0' },
  ...[[0, 0], [128, 0], [0, 128]].map(([x, y]) => sp('mp_dom_spawn_allies_start', x, y)), ...[[1024, 1024], [896, 1024], [1024, 896]].map(([x, y]) => sp('mp_dom_spawn_axis_start', x, y)),
  ...[[0, 512], [1024, 512]].map(([x, y]) => sp('mp_dom_spawn', x, y)),
  { classname: 'trigger_radius', targetname: 'flag_primary', script_gameobjectname: 'dom', script_label: '_a', origin: '256 256 0', radius: '160', height: '128' },
  { classname: 'trigger_radius', targetname: 'flag_primary', script_gameobjectname: 'dom', script_label: '_b', origin: '512 512 0', radius: '160', height: '128' },
];
const seeded = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
const clear = () => ({ fraction: 1, startSolid: false });
const blind = () => ({ fraction: 0, startSolid: false });

// A local human: position, alive flag and damage like mp-net-match's damageLocal / forceRespawn.
function human(position) {
  const h = { position, alive: true, health: 100, respawns: [], hits: [] };
  h.local = {
    state: () => ({ position: h.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], alive: h.alive, health: h.health }),
    damage: (amount, killer) => { if (!h.alive) return { health: h.health, ignored: true }; h.hits.push(killer); h.health -= amount; if (h.health <= 0) { h.alive = false; return { health: 0, dead: true, killed: true }; } return { health: h.health }; },
    respawn: spawn => { h.alive = true; h.health = 100; h.respawns.push(spawn); if (spawn) h.position = spawn.origin.slice(); },
  };
  return h;
}

test('bot lobby option: normalized settings, menu data and match config', () => {
  assert.deepEqual(normalizeBotSettings(), { enabled: true, lobbySize: 6, difficulty: 'regular' });
  assert.deepEqual(normalizeBotSettings({ enabled: false, lobbySize: 40, difficulty: 'godlike' }), { enabled: false, lobbySize: 6, difficulty: 'regular' });
  assert.deepEqual(BOT_LOBBY_OPTIONS.modes, ['tdm', 'ffa', 'dom', 'sd', 'hq']);
  assert.ok(PLAYLISTS.some(p => p.id === 'hq'));
  assert.equal(botsRun('tdm', { enabled: false }), false); assert.equal(botsRun('sd', { enabled: false }), true, 'objective modes always run the bot authority');
  assert.equal(botsRun('ctf', {}), false);
  const config = createMatchConfig({ mode: 'multiplayer', mapId: 'mp_nuked', source: 'SC7E52', playlist: 'hq', bots: { lobbySize: 12, difficulty: 'mixed' } });
  assert.deepEqual(config.bots, { enabled: true, lobbySize: 12, difficulty: 'mixed' });
  assert.equal(createMatchConfig({ mode: 'zombies', mapId: 'zombie_theater', source: 'SC7E52' }).bots, undefined);
});

test('host TDM: bots fill the lobby, human kills score through the rules, bot kills feed once', async () => {
  const rules = new MultiplayerRules('tdm', [{ id: 'local', team: 0 }, { id: 'open-slot', team: 1 }]), feed = [], events = [], me = human([0, 512, 0]);
  const host = await createBotMatchHost({ mode: 'tdm', settings: { lobbySize: 6, difficulty: 'hardened' }, entities: ents, mapId: 'arena', data: arena(), trace: clear, random: seeded(5), localId: 'local', rules: () => rules, local: me.local, createBots: createMpBots, onFeed: f => feed.push(f), onEvent: e => events.push(e) });
  assert.equal(host.bots.bots.length, 5, 'the lobby minus the human');
  const enemy = host.bots.bots.find(b => b.team === 'axis');
  const r = host.damage('bot' + enemy.id, { damage: 200, weapon: 'm16_mp', actor: { hitLocation: 'head' } }, 'local', { m16_mp: { locHead: 1.4 } });
  assert.equal(r.killed, true);
  host.step(.2);
  assert.deepEqual(rules.scores, [1, 0], 'scores mirrored into MultiplayerRules');
  assert.equal(feed.length, 1); assert.equal(feed[0].killer, 'local');
  for (let i = 0; i < 60 * 40 && me.alive; i++) host.step(1 / 60);
  assert.ok(me.hits.every(k => /^bot\d+$/.test(k)) && me.hits.length > 0, 'bots shoot the human and name themselves');
  assert.ok(events.some(e => e.e === 'bot_fire' && e.start?.length === 3 && e.end?.length === 3), 'bot shots reach the sound and tracer event path');
  assert.equal(host.canRespawn(), true, 'TDM humans respawn');
  host.dispose();
});

test('host S&D: humans plant from the trigger, stay down in a round and return on round reset', async () => {
  const rules = new MultiplayerRules('sd', [{ id: 'local', team: 0 }, { id: 'open-slot', team: 1 }]), me = human([64, 64, 0]), events = [];
  const host = await createBotMatchHost({ mode: 'sd', settings: { lobbySize: 2 }, entities: ents, mapId: 'arena', data: arena(), trace: blind, random: seeded(2), localId: 'local', rules: () => rules, local: me.local, createBots: createMpBots, onEvent: e => events.push(e) });
  assert.equal(host.canRespawn(), false);
  assert.match(host.objectiveText(), /ROUND 1 · ATTACK/);
  host.step(1 / 60); // the human stands on the bomb: taken
  assert.equal(host.bots.objective.bomb.carrier, 'local');
  me.position = [896, 640, 0];
  for (let i = 0; i < 60 * 6; i++) host.step(1 / 60);
  assert.ok(events.some(e => e.e === 'objective' && e.type === 'sd_planted' && e.by === 'local'), events.map(e => e.type).join());
  for (let i = 0; i < 60 * 60 && !events.some(e => e.e === 'round_reset'); i++) host.step(1 / 60);
  assert.ok(events.some(e => e.e === 'round_reset'));
  const spawn = me.respawns.at(-1); assert.ok(spawn && ['mp_sd_spawn_attacker', 'mp_sd_spawn_defender'].includes(spawn.classname), 'reset moves the human to its side\'s spawn');
  host.dispose();
});

test('view: draws relayed bots, sends its shots to the host, follows match events', async () => {
  const relays = new Map([['h', []], ['c', []]]), players = [{ id: 'h', host: true, team: 'a' }, { id: 'c', host: false, team: 'b' }];
  const link = you => ({ you, players, relay(kind, data) { for (const [id, fns] of relays) if (id !== you) for (const fn of fns) fn({ from: you, kind, data: structuredClone(data) }); }, onRelay(fn) { relays.get(you).push(fn); return () => {}; } });
  const hostRules = new MultiplayerRules('tdm', [{ id: 'h', team: 0 }, { id: 'c', team: 1 }]), viewRules = new MultiplayerRules('tdm', [{ id: 'h', team: 0 }, { id: 'c', team: 1 }]);
  const me = human([0, 512, 0]), them = human([1024, 512, 0]), spawned = [];
  let actorId = 100;
  const infantry = { spawn: async o => { spawned.push(o); const h = { id: actorId++, setTransform() {}, setAnim() {}, remove() {} }; return h; } };
  const host = await createBotMatchHost({ mode: 'tdm', settings: { lobbySize: 4 }, entities: ents, mapId: 'arena', data: arena(), trace: blind, random: seeded(7), net: link('h'), localId: 'h', rules: () => hostRules, local: me.local, createBots: createMpBots,
    remotes: () => [{ id: 'c', position: them.position, alive: them.alive, health: them.health }] });
  link('h').onRelay(m => host.onRelay(m));
  const feed = [];
  const view = createBotMatchView({ mode: 'tdm', entities: ents, net: link('c'), hostId: 'h', localId: 'c', rules: () => viewRules, local: them.local, infantry, onFeed: f => feed.push(f) });
  assert.equal(host.bots.bots.length, 2);
  host.step(.2); await new Promise(r => setTimeout(r, 0));
  assert.equal(spawned.length, 2); assert.ok(spawned.every(s => ['allies', 'axis'].includes(s.team) && s.name));
  view.render(1 / 60);
  const target = host.bots.bots.find(b => b.team === 'allies'), handle = [...Array(2).keys()].map(i => 100 + i).find(id => view.botOfActor(id) === target.id);
  view.damage(handle, { damage: 200, weapon: 'm16_mp', actor: { hitLocation: 'torso_upper' } }, 'c', {});
  assert.equal(target.state, 'dead', 'the host applied the relayed shot');
  host.step(.2);
  assert.deepEqual(viewRules.scores, [0, 1], 'scores reach the client');
  assert.equal(feed.at(-1).killer, 'c');
  view.dispose(); host.dispose();
});

test('mp-net-match: host hits naming a bot, local bot damage, gated and forced respawns', () => {
  const handlers = { h: [], c: [] }, players = [{ id: 'h', host: true, team: 'a' }, { id: 'c', host: false, team: 'b' }];
  const link = you => ({ you, players, relay(kind, data) { for (const id of Object.keys(handlers)) if (id !== you) for (const fn of handlers[id]) fn({ from: you, kind, data: structuredClone(data) }); }, onRelay(fn) { handlers[you].push(fn); return () => {}; } });
  const rules = new MultiplayerRules('tdm', [{ id: 'h', team: 0 }, { id: 'c', team: 1 }]), deaths = [];
  let gate = false;
  const c = createMpNetMatch({ net: link('c'), localId: 'c', stats: {}, rules: () => rules, canRespawn: () => gate, onLocalDeath: d => deaths.push(d), onLocalRespawn: s => s ?? { origin: [0, 0, 0] } });
  link('h').relay('hit', { target: 'c', damage: 150, weapon: 'famas_mp', by: 'bot3' });
  assert.equal(c.alive, false); assert.equal(deaths[0].killer, 'bot3');
  c.step(10, { pos: [0, 0, 0] }); assert.equal(c.alive, false, 'respawn gate closed');
  gate = true; c.step(.1, { pos: [0, 0, 0] }); assert.equal(c.alive, true);
  // a non-host cannot pin a kill on a bot
  const h = createMpNetMatch({ net: link('h'), localId: 'h', stats: {}, rules: () => rules, onLocalDeath: d => deaths.push(d) });
  link('c').relay('hit', { target: 'h', damage: 150, by: 'bot1' }); assert.equal(deaths.at(-1).killer, 'c');
  const d = createMpNetMatch({ net: null, localId: 'local', stats: {}, rules: () => null, onLocalRespawn: s => s });
  assert.equal(d.damageLocal(60, 'bot2').health, 40);
  assert.equal(d.damageLocal(60, 'bot2').killed, true);
  assert.equal(d.damageLocal(60, 'bot2').ignored, true, 'no hits while dead');
  d.forceRespawn({ origin: [5, 5, 5] }); assert.equal(d.alive, true); assert.equal(d.health, 100);
  h.dispose(); c.dispose();
});

test('matchmaking routes the bot kinds: snapshots and events from the host only, hits to the host', () => {
  const conn = () => { const sent = []; return { sent, closed: false, send(m) { sent.push(m); } }; };
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const a = conn(), b = conn(); mm.connect(a, { local: true }); mm.connect(b, { local: true });
  mm.message(a, { type: 'search', playlist: { id: 'tdm' }, profile: { name: 'A' } }); mm.message(b, { type: 'search', playlist: { id: 'tdm' }, profile: { name: 'B' } });
  t = 20000; mm.tick();
  mm.message(b, { type: 'relay', kind: 'mpbots', data: { bots: [] } }); assert.equal(a.sent.filter(m => m.kind === 'mpbots').length, 0, 'clients cannot send bot snapshots');
  mm.message(a, { type: 'relay', kind: 'mpbots', data: { bots: [{ id: 1, name: 'x'.repeat(80) }] } }); assert.equal(b.sent.find(m => m.kind === 'mpbots').data.bots[0].name.length, 64);
  mm.message(b, { type: 'relay', kind: 'mpbot_hit', data: { bot: 1, damage: 40 } }); assert.equal(a.sent.at(-1).kind, 'mpbot_hit');
});

test('HUD objective lines and human round spawns', () => {
  assert.equal(objectiveText('dom', { flags: [{ label: 'a', owner: 'allies' }, { label: 'b', owner: null, capturing: 'axis', progress: .5 }] }, 'allies'), 'A■  B· 50%');
  assert.match(objectiveText('hq', { active: true, owner: 'axis', progress: 0 }, 'allies'), /DESTROY/);
  assert.equal(objectiveText('tdm', {}, 'allies'), null);
  assert.equal(humanSpawn(ents, 'sd', 'axis', { attackers: 'axis', random: () => 0 }).classname, 'mp_sd_spawn_attacker');
  assert.equal(humanSpawn(ents, 'dom', 'axis', { random: () => 0 }).classname, 'mp_dom_spawn_axis_start');
  assert.equal(humanSpawn(ents, 'tdm', 'axis'), null);
});

test('survival-world infantry wears the bot team body and keeps its name', async () => {
  const models = [];
  const actors = { spawn: async ({ model }) => { models.push(model); return { id: models.length, skeleton: { names: [], parents: [], bind: [] }, origin: [0, 0, 0], setTransform() {}, setPose() {}, setVisible() {}, boneWorld: () => null, remove() {} }; } };
  const sw = createSurvivalWorld({ actors, models: { soldier: ['body_a'] }, teamModels: { allies: ['body_a'], axis: ['body_b'] } });
  const h = await sw.infantry.spawn({ kind: 'soldier', team: 'axis', name: 'Crow' });
  await sw.infantry.spawn({ kind: 'soldier', team: 'bot4' });
  assert.deepEqual(models, ['body_b', 'body_a']); assert.equal(h.name, 'Crow'); assert.equal(h.team, 'axis');
});

test('fillBots (local play hook): one bot set fills a split-screen match and hits each slot directly', async () => {
  const { fillBots } = await import('../web/game/mp-bot-match.mjs');
  const p1 = human([0, 512, 0]), p2 = human([1024, 512, 0]), feed = [];
  const host = await fillBots({ mode: 'tdm', lobbySize: 5, difficulty: 'hardened', humanSlots: [{ id: 'p1', team: 0, ...p1.local }, { id: 'p2', team: 1, ...p2.local }],
    entities: ents, mapId: 'arena', data: arena(), trace: clear, random: seeded(11), createBots: createMpBots, onFeed: f => feed.push(f) });
  assert.equal(host.bots.bots.length, 3, 'five slots minus two local humans');
  assert.deepEqual([host.sideOf('p1'), host.sideOf('p2')], ['allies', 'axis']);
  const axisBot = host.bots.bots.find(b => b.team === 'axis');
  assert.equal(host.damage('bot' + axisBot.id, { damage: 300, weapon: 'x', actor: { hitLocation: 'head' } }, 'p1').killed, true);
  for (let i = 0; i < 60 * 40 && (p1.alive || p2.alive); i++) host.step(1 / 60);
  assert.ok(p1.hits.length + p2.hits.length > 0 && [...p1.hits, ...p2.hits].every(k => /^bot\d+$/.test(k)), 'bots shoot both on-device humans');
  assert.equal(feed[0].killer, 'p1');
  await assert.rejects(() => fillBots({ mode: 'ctf', humanSlots: [{ id: 'a' }] }), /No bot mode/);
  host.dispose();
});

test('local split-screen: P1 hosts the bots over the local relay and the other seats draw them', async () => {
  const { createLocalRelay } = await import('../web/game/local-players.mjs');
  const relay = createLocalRelay({ playlist: 'tdm', players: [{ id: 'local-p1', team: 'a' }, { id: 'local-p2', team: 'b' }], schedule: fn => fn() });
  const rules = () => new MultiplayerRules('tdm', [{ id: 'local-p1', team: 0 }, { id: 'local-p2', team: 1 }]);
  const r1 = rules(), r2 = rules(), p1 = human([0, 512, 0]), p2 = human([1024, 512, 0]), spawned = [];
  const host = await createBotMatchHost({ mode: 'tdm', settings: { lobbySize: 4 }, entities: ents, mapId: 'arena', data: arena(), trace: blind, random: seeded(3), net: relay.link('local-p1'), localId: 'local-p1', rules: () => r1, local: p1.local, createBots: createMpBots,
    remotes: () => [{ id: 'local-p2', position: p2.position, alive: p2.alive, health: p2.health }] });
  const view = createBotMatchView({ mode: 'tdm', entities: ents, net: relay.link('local-p2'), hostId: 'local-p1', localId: 'local-p2', rules: () => r2, local: p2.local, infantry: { spawn: async o => { spawned.push(o.name); return { id: spawned.length, setTransform() {}, setAnim() {}, remove() {} }; } } });
  host.step(.2); await new Promise(r => setTimeout(r, 0));
  assert.equal(spawned.length, 2, 'seat 2 draws the two bots that fill the lobby');
  view.dispose(); host.dispose(); relay.dispose();
});
