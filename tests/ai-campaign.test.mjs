import assert from 'node:assert/strict';
import { createAI } from '../web/game/ai/campaign-ai.mjs';
import { createMapTriggers } from '../web/game/map-triggers.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';

// Makin (WaW Wii) campaign pack: the level's compiled path graph, spawners,
// triggers and color chains; a stand-in sight model (clear within 1500).
const packRaw = await readLocal(new URL('../build/ai-campaign-pack-mak.json', import.meta.url));
const pack = packRaw ? JSON.parse(packRaw) : null;
const test = testsUnless(pack, 'The Makin campaign pack is not in this checkout.');

test('late-loading campaign visuals are removed after leaving the mission', async () => {
  const pending = [], removed = [];
  const world = { trace: () => ({fraction:1}), infantry: {spawn: () => new Promise(resolve => pending.push(resolve))}, player: {state: () => null} };
  const ai = await createAI(world, {level:'mak', data:{pack}});
  assert.ok(pending.length > 0);
  ai.dispose();
  pending.forEach((resolve, id) => resolve({id, remove: () => removed.push(id)}));
  await Promise.resolve();
  assert.equal(removed.length, pending.length);
  assert.equal(ai.state.actors.length, 0);
});

test('campaign kill events preserve hit location for the mission report', async () => {
  const events = [];
  const ai = await createAI({trace: () => ({fraction:1}), emit: (name,data) => events.push([name,data]), player:{state:()=>null}}, {level:'mak', data:{pack}});
  const enemy = ai.state.actors.find(a => a.team === 'axis');
  assert.equal(ai.damageActor(enemy.id, {amount:10000, hitLocation:'head'}).killed, true);
  const death = events.find(([name,data]) => name === 'ai_death' && data.id === enemy.id)[1];
  assert.equal(death.by, 'player'); assert.equal(death.hitLocation, 'head');
  ai.dispose();
});

test('the Makin pack carries the original compiled graph and aitypes', () => {
  assert.equal(pack.paths.count, 2113); assert.equal(pack.paths.links, 18388);
  assert.equal(pack.aitypes.actor_axis_jap_makin_type99rifle.health, 150);
  assert.equal(pack.aitypes.actor_axis_jap_makin_type99rifle.accuracy, .2);
  assert.ok(pack.triggers.some(t => t.script_color_allies));
});

test('squad mates follow color orders, triggers spawn the axis and the teams fight', async () => {
  const s = { position: pack.playerStart.origin.slice(), hits: 0, events: [] };
  const world = { random: (() => { let x = 5; return () => (x = (x * 16807) % 2147483647) / 2147483647; })(),
    trace: r => ({ fraction: Math.hypot(r.end[0] - r.start[0], r.end[1] - r.start[1]) < 1500 ? 1 : .5, startSolid: false }),
    player: { state: () => ({ position: s.position, stance: 'stand', velocity: [0, 0, 0], downed: false }), damage: () => { s.hits++; return { downed: false }; } },
    emit: (e, d) => s.events.push([e, d]) };
  const ai = await createAI(world, { level: 'mak', data: { pack }, brushTriggerRadius: 0 });
  const placed = ai.state.actors.filter(a => a.team === 'allies');
  assert.ok(placed.length >= 10, `placed squad ${placed.length}`);
  const hero = placed.find(a => a.classname === 'actor_ally_us_raid_hero1'), start = hero.pos.slice();
  assert.ok(ai.fireTrigger(1106)); // color trigger "y0 r2 o1 g0" (Sullivan is forcecolor r)
  for (let i = 0; i < 60 * 8; i++) ai.step(1 / 60);
  const moved = ai.state.actors.find(a => a.id === hero.id);
  assert.equal(moved.color, 'r2'); assert.ok(Math.hypot(moved.pos[0] - start[0], moved.pos[1] - start[1]) > 50, 'Sullivan moved to his color node');
  // Spawn trigger 506 -> 7 Japanese spawners near the squad.
  assert.ok(ai.fireTrigger(506));
  const axis = ai.state.actors.filter(a => a.team === 'axis');
  assert.ok(axis.length >= 7, `axis spawned ${axis.length}`);
  let deaths = 0; for (let i = 0; i < 60 * 40; i++) { ai.step(1 / 60); deaths = s.events.filter(e => e[0] === 'ai_death').length; if (deaths >= 2) break; }
  assert.ok(deaths >= 1 || s.hits > 0, 'the fight happened');
  assert.ok(s.events.some(e => e[0] === 'ai_fire'));
});

test('brush triggers use world.triggers (map-triggers.mjs) when gameplay provides it', async () => {
  const t = pack.triggers.find(x => x.shape !== 'radius' && x.script_color_allies);
  const s = { position: [t.origin[0] + 5000, t.origin[1], t.origin[2]], events: [] };
  // The trigger entity at its map index, brush model *0 = a 128 x 128 x 192 box.
  const entities = Array.from({ length: t.index + 1 }, () => ({ classname: 'info_null' })); entities[t.index] = { classname: t.classname, origin: t.origin.join(' '), model: '*0', targetname: t.targetname ?? undefined };
  const triggers = createMapTriggers({ entities, brushModels: [{ mins: [-64, -64, -64], maxs: [64, 64, 128] }] });
  const world = { random: Math.random, trace: () => ({ fraction: 1 }), emit: (e, d) => s.events.push([e, d]),
    triggers,
    player: { state: () => ({ position: s.position, stance: 'stand', velocity: [0, 0, 0], downed: false }), damage: () => ({}) } };
  const ai = await createAI(world, { level: 'mak', data: { pack } });
  const fired = () => s.events.some(e => e[0] === 'trigger' && e[1].index === t.index);
  // 100 units off the edge: the 160 radius stand-in would fire here, the real box must not.
  s.position = [t.origin[0] + 150, t.origin[1], t.origin[2]]; ai.step(1 / 60);
  assert.equal(fired(), false);
  s.position = [t.origin[0], t.origin[1], t.origin[2]]; ai.step(1 / 60);
  assert.equal(fired(), true);
});
