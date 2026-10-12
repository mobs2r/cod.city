import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createAI } from '../web/game/ai/campaign-ai.mjs';
import { createBoLite, USE_HOLD } from '../web/game/ai/levels/bo-lite.mjs';

// Black Ops level script lites (web/game/ai/levels/<level>.mjs on levels/bo-lite.mjs). The packs are
// local game data (tools/ai-build-bo-campaign-pack.mjs); a level without its pack is skipped.
const packOf = level => new URL(`../build/ai-campaign-pack-${level}.json`, import.meta.url);
const seeded = (x = 7) => () => (x = (x * 16807) % 2147483647) / 2147483647;

// A scripted api for the helper: a clock, flags, timers and one player position.
function mockApi() {
  const s = { t: 0, flags: new Set(), timers: [], hooks: new Map(), events: [], actors: [], player: [0, 0, 0], inside: new Set(), nextId: 1, spawned: [], warps: 0 };
  const api = {
    time: () => s.t, flag: n => s.flags.has(n), setFlag: n => s.flags.add(n), emit: (e, d) => s.events.push([e, d]),
    after: (sec, fn) => s.timers.push({ at: s.t + sec, fn }), onTrigger: (i, fn) => (s.hooks.get(i) ?? s.hooks.set(i, []).get(i)).push(fn), onWorldEvent() {},
    playerIn: i => s.inside.has(i), playerPos: () => s.player, actors: () => s.actors,
    spawnGroup: name => { const a = { id: s.nextId++, team: 'axis', state: 'alive', pos: [0, 0, 0], name }; s.actors.push(a); s.spawned.push(name); return [a.id]; },
    spawnOne: name => api.spawnGroup(name)[0], routeTo: () => false, warp: () => { s.warps++; return true; }, goTo: () => true,
  };
  const step = (seconds, L) => { for (let i = 0; i < Math.round(seconds * 60); i++) { s.t += 1 / 60; for (let k = s.timers.length - 1; k >= 0; k--) if (s.timers[k].at <= s.t) s.timers.splice(k, 1)[0].fn(); L.step(1 / 60); } };
  const fire = i => { for (const fn of s.hooks.get(i) ?? []) fn(); };
  return { s, api, step, fire };
}

test('bo-lite: a gated trigger crossed early fires once the player is back in it and the gate is open', () => {
  const { s, api, step, fire } = mockApi(), L = createBoLite(api, 'test'); let n = 0;
  L.gate(10, () => L.flag('ready'), () => n++);
  s.inside.add(10); fire(10); step(1, L); assert.equal(n, 0); // generic trigger fired before the gate opened
  s.inside.delete(10); s.flags.add('ready'); step(1, L); assert.equal(n, 0); // open, but the player left
  s.inside.add(10); step(.1, L); assert.equal(n, 1);
  step(1, L); fire(10); assert.equal(n, 1); // only once
});

test('bo-lite: use triggers need USE_HOLD s in the volume, timed beats are marked APPROXIMATED', () => {
  const { s, api, step } = mockApi(), L = createBoLite(api, 'test'); let used = 0;
  L.use(5, 'door', () => true, () => used++);
  s.inside.add(5); step(USE_HOLD - .2, L); s.inside.delete(5); step(.1, L); s.inside.add(5); step(USE_HOLD - .2, L); assert.equal(used, 0); // held resets on leaving
  step(.4, L); assert.equal(used, 1);
  let done = false; L.timed('igc', 3, () => { done = true; });
  assert.deepEqual(s.events.at(-1), ['script', { level: 'test', beat: 'igc', seconds: 3, approximated: true }]);
  step(2.9, L); assert.equal(done, false); step(.2, L); assert.equal(done, true);
});

test('bo-lite: flood spawners keep max alive, one per gap after a death, until the flag', () => {
  const { s, api, step } = mockApi(), L = createBoLite(api, 'test');
  L.flood('attackers', { max: 2, gap: 4, until: 'stop' });
  step(10, L); assert.equal(s.spawned.length, 2);
  s.actors[0].state = 'dead'; step(1, L); assert.equal(s.spawned.length, 3);
  s.flags.add('stop'); s.actors[1].state = 'dead'; step(10, L); assert.equal(s.spawned.length, 3);
});

test('bo-lite: the squad warps to the player across what the graph cannot route (jumps, ladders, dives)', () => {
  const { s, api, step } = mockApi(), L = createBoLite(api, 'test');
  L.spawn('hero', { hero: true, follow: true }); assert.equal(s.actors[0].shielded, true);
  s.player = [5000, 0, 0]; step(3, L); assert.ok(s.warps >= 1);
});

const FIRST = { // the opening set piece of each lite and the flag it sets
  kowloon: ['interrogation', 'event2', 61], underwaterbase_b: ['enter_subpen', 'moonpool_open_door', 5], vorkuta_a: ['intro_fight', 'flag_intro_fight_done', 51],
  rebirth_a: ['crate', 'crate_drop_done', 60], hue_city_a: ['rappel', 'repel_done', 36], wmd: ['snow_hide', 'patrol_done', 71],
};
for (const [level, [beat, flag, seconds]] of Object.entries(FIRST)) {
  test(`${level}: the lite is registered, spawns its heroes and plays its opening set piece`, { skip: !existsSync(packOf(level)) && 'no local pack' }, async () => {
    const pack = JSON.parse(await readFile(packOf(level), 'utf8')), events = [];
    const world = { random: seeded(), trace: () => ({ fraction: 1 }), emit: (e, d) => events.push([e, d]), player: { state: () => ({ position: [0, 0, -99999], health: 100, downed: false }), damage: () => ({}) } };
    const ai = await createAI(world, { level, data: { pack }, brushTriggerRadius: 0 });
    try {
      assert.ok(events.some(([e, d]) => e === 'script' && d.beat === beat && d.approximated === true), `${beat} beat`);
      assert.ok(ai.state.actors.some(a => a.team === 'allies'), 'heroes spawned');
      for (let i = 0; i < seconds * 60; i++) ai.step(1 / 60);
      assert.ok(ai.flags.includes(flag), `${flag} after ${seconds} s`);
      assert.equal(ai.state.missionComplete, false);
    } finally { ai.dispose(); }
  });
}

test('underwaterbase_b: Dragovich, the escape and the ascent movie end the mission', { skip: !existsSync(packOf('underwaterbase_b')) && 'no local pack' }, async () => {
  const pack = JSON.parse(await readFile(packOf('underwaterbase_b'), 'utf8')), events = [];
  const world = { random: seeded(), trace: () => ({ fraction: 1 }), emit: (e, d) => events.push([e, d]), player: { state: () => ({ position: [0, 0, -99999], health: 100, downed: false }), damage: () => ({}) } };
  const ai = await createAI(world, { level: 'underwaterbase_b', data: { pack }, brushTriggerRadius: 0 });
  const run = s => { for (let i = 0; i < s * 60; i++) ai.step(1 / 60); };
  try {
    ai.fireTrigger(1101); assert.ok(ai.flags.includes('broadcast_center_located'));
    ai.fireTrigger(619); assert.ok(ai.flags.includes('dragovich_fight_start'));
    assert.equal(ai.state.actors.filter(a => a.team === 'axis' && a.state !== 'dead').length, 0, 'the fight clears the room');
    run(40); assert.ok(ai.flags.includes('dragovich_fight_end'));
    ai.fireTrigger(621); assert.ok(ai.flags.includes('reached_escape_corridor'));
    run(19); assert.equal(ai.state.missionComplete, false);
    run(2); assert.equal(ai.state.missionComplete, true); assert.ok(events.some(([e]) => e === 'mission_complete'));
  } finally { ai.dispose(); }
});
