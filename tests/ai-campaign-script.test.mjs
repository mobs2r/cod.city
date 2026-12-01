import assert from 'node:assert/strict';
import { createAI } from '../web/game/ai/campaign-ai.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';
import { BANZAI, resolveAiBanzai, createBanzaiPlayerSequence } from '../web/game/ai/waw-banzai.mjs';

// WaW Wii script behaviour on the Makin pack: banzai (animscripts/banzai.gsc),
// fallback (maps/_spawner.gsc) and goal volumes.
const packRaw = await readLocal(new URL('../build/ai-campaign-pack-mak.json', import.meta.url));
const pack = packRaw ? JSON.parse(packRaw) : null;
const test = testsUnless(pack, 'The Makin campaign pack is not in this checkout.');
const seeded = (x = 7) => () => (x = (x * 16807) % 2147483647) / 2147483647;
function makeWorld(position = pack.playerStart.origin.slice()) {
  const s = { position, health: 100, events: [], melee: false, shocks: [], damage: [] };
  const world = { random: seeded(), trace: () => ({ fraction: 1 }), emit: (e, d) => s.events.push([e, d]),
    player: { state: () => ({ position: s.position, stance: 'stand', velocity: [0, 0, 0], health: s.health, downed: s.health <= 0, melee: s.melee }),
      damage: (amount, info) => { s.health = Math.max(0, s.health - amount); s.damage.push([amount, info]); return { health: s.health, downed: s.health <= 0 }; },
      shellshock: (seconds, name) => s.shocks.push([name, seconds]) } };
  return { s, world };
}
const run = (ai, seconds, each) => { for (let i = 0; i < seconds * 60; i++) { ai.step(1 / 60); if (each?.(i) === false) break; } };

test('AI banzai: 60% from the front and rear, never from the sides, never against a shielded hero', () => {
  const random = seeded(3); let front = 0;
  for (let i = 0; i < 2000; i++) if (resolveAiBanzai({ attackerPos: [64, 0, 0], defenderPos: [0, 0, 0], defenderYaw: 0, random }).attackerWins) front++;
  assert.ok(Math.abs(front / 2000 - .6) < .04, `front win rate ${front / 2000}`);
  assert.equal(resolveAiBanzai({ attackerPos: [-64, 0, 0], defenderPos: [0, 0, 0], defenderYaw: 0, random }).side, 'rear');
  for (let i = 0; i < 50; i++) assert.equal(resolveAiBanzai({ attackerPos: [0, 64, 0], defenderPos: [0, 0, 0], defenderYaw: 0, random }).attackerWins, false);
  for (let i = 0; i < 50; i++) assert.equal(resolveAiBanzai({ attackerPos: [64, 0, 0], defenderPos: [0, 0, 0], defenderYaw: 0, defenderShielded: true, random }).attackerWins, false);
});

test('player banzai: impact, knockdown, then the melee counter or death', () => {
  const sim = (pressAt, { interruptAt = null, solo = true } = {}) => {
    let t = 0, health = 100; const out = { events: [], health: () => health, killed: false, ended: false };
    const a = { id: 9, pos: [0, 0, 0], state: 'alive' };
    const seq = createBanzaiPlayerSequence({ now: () => t, emit: e => out.events.push(e), playerHealth: () => health,
      damagePlayer: amount => { health = Math.max(0, health - amount); return { health }; }, shellshock: () => {},
      meleeHeld: () => pressAt !== null && t >= pressAt && t < pressAt + .1, solo: () => solo,
      killAttacker: x => { x.state = 'dead'; out.killed = true; }, endBanzai: () => { out.ended = true; } });
    seq.start(a);
    for (; t < 4; t += 1 / 60) { if (interruptAt !== null && Math.abs(t - interruptAt) < 1 / 120) seq.interrupt(a); seq.step(); }
    return out;
  };
  const counter = sim(BANZAI.knockdownDelay + BANZAI.introSeconds + .4);
  assert.deepEqual(counter.events, ['banzai_impact', 'banzai_knockdown', 'banzai_countered']); assert.equal(counter.health(), 100 - BANZAI.impactDamage); assert.ok(counter.killed);
  const none = sim(null);
  assert.deepEqual(none.events, ['banzai_impact', 'banzai_knockdown', 'banzai_player_killed']); assert.equal(none.health(), 0);
  const interrupted = sim(null, { interruptAt: .2 });
  assert.deepEqual(interrupted.events, ['banzai_impact', 'banzai_end']); assert.equal(interrupted.health(), 70); assert.ok(interrupted.ended);
  assert.deepEqual(sim(null, { solo: false }).events, ['banzai_impact', 'banzai_end']); // may_knockdown: solo only
});

test('fallback: the trigger sends group 305 to its own fallback nodes, one guy per node', async () => {
  const { world } = makeWorld([0, 0, -5000]);
  const ai = await createAI(world, { level: 'mak', data: { pack }, brushTriggerRadius: 0 });
  assert.ok(ai.fireTrigger(2866)); // spawns auto2173 (script_fallback 305)
  run(ai, 1);
  const group = ai.state.actors.filter(a => a.fallback === 305 && a.state !== 'dead');
  assert.ok(group.length >= 6, `fallbackers ${group.length}`);
  const g = ai.state.fallback.find(x => x.num === 305); assert.equal(g.initiated, false); assert.equal(g.nodes, 9);
  assert.ok(ai.fireTrigger(2865)); // trigger_radius with script_fallback 305
  const after = ai.state.actors.filter(a => a.fallback === 305 && a.state !== 'dead');
  const taken = after.map(a => a.fallbackNode).filter(n => n !== null);
  assert.equal(taken.length, Math.min(after.length, 9));
  assert.equal(new Set(taken).size, taken.length, 'one guy per node');
  for (const n of taken) assert.equal(pack.paths.nodes[n].fallback, 305);
});

test('fallback: script_percent of the group dead starts the retreat without a trigger (group 100: 50%)', async () => {
  const { s, world } = makeWorld([0, 0, -5000]);
  const ai = await createAI(world, { level: 'mak', data: { pack }, brushTriggerRadius: 0 });
  ai.fireTrigger(506); run(ai, .5); // auto1663 includes spawner 1894 (script_fallback 100, count 3)
  const g = () => ai.state.fallback.find(x => x.num === 100);
  assert.equal(g().percent, .5); assert.equal(g().max, 3);
  const group = ai.state.actors.filter(x => x.fallback === 100);
  assert.equal(group.length, 3);
  ai.damageActor(group[0].id, { amount: 1e5, mod: 'MOD_RIFLE_BULLET' });
  assert.equal(g().initiated, false);
  ai.damageActor(group[1].id, { amount: 1e5, mod: 'MOD_RIFLE_BULLET' });
  assert.equal(g().initiated, true, JSON.stringify(g()));
  assert.ok(s.events.some(e => e[0] === 'fallback' && e[1].num === 100));
  const last = ai.state.actors.find(a => a.id === group[2].id); assert.equal(pack.paths.nodes[last.fallbackNode].fallback, 100);
});

test('goal volumes: spawners with script_goalvolume take nodes near their volume', async () => {
  const { world } = makeWorld([0, 0, -5000]);
  const ai = await createAI(world, { level: 'mak', data: { pack }, brushTriggerRadius: 0 });
  // Level-script spawn of the volume-101 group (no target node: the volume is their goal).
  const ids = new Set(ai.spawnGroup('event1_after_beatdown_enemies'));
  const vol = pack.volumes.find(v => String(v.script_goalvolume) === '101');
  const guys = ai.state.actors.filter(a => ids.has(a.id) && a.goal !== null);
  assert.ok(vol, 'volume 101'); assert.ok(guys.length > 0, `spawned ${ids.size}`);
  const near = guys.filter(a => Math.hypot(pack.paths.nodes[a.goal].origin[0] - vol.origin[0], pack.paths.nodes[a.goal].origin[1] - vol.origin[1]) <= 384);
  assert.ok(near.length >= 1, `goals near the volume ${near.length}/${guys.length}`);
});

test("a 'player_fire' event during Makin's stealth intro wakes the script_ignoreall guys within 1500", async () => {
  const listeners = {}, start = pack.playerStart.origin.slice();
  const world = { random: seeded(), trace: () => ({ fraction: 1 }), emit: () => {}, on: (e, f) => { (listeners[e] ??= []).push(f); },
    player: { state: () => ({ position: start, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => ({}) } };
  const ai = await createAI(world, { level: 'mak', data: { pack } });
  const asleep = () => ai.state.actors.filter(a => a.ignoreall && Math.hypot(a.pos[0] - start[0], a.pos[1] - start[1]) <= 1500).length;
  const before = asleep();
  assert.ok(before > 0, 'the intro has ignoreall guys near the start');
  for (const f of listeners.player_fire ?? []) f({ origin: start, dir: [1, 0, 0], weapon: 'thompson' });
  assert.equal(asleep(), 0, `still asleep after the shot (was ${before})`);
});

test("Makin bomb plant: 'use_complete' at plant_charge sets the charge; the 1.5 s stand-in only applies when no use events come", async () => {
  const listeners = {}, at = pack.triggers.find(t => t.index === 2311).origin;
  const make = async () => { const s = { position: at.slice() }; for (const k of Object.keys(listeners)) delete listeners[k];
    const world = { random: seeded(), trace: () => ({ fraction: 1 }), emit: () => {}, on: (e, f) => { (listeners[e] ??= []).push(f); },
      player: { state: () => ({ position: s.position, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => ({}) } };
    return { ai: await createAI(world, { level: 'mak', data: { pack } }), s }; };
  // No use events: standing in the volume plants it after 1.5 s.
  let { ai } = await make();
  for (let i = 0; i < 60 * 2; i++) ai.step(1 / 60);
  assert.ok(ai.flags.includes('event5_player_charge_set'), 'stand-in planted');
  // With use events: standing alone does nothing until use_complete arrives.
  ({ ai } = await make());
  for (const f of listeners.use_hold ?? []) f({ target: 'plant_charge', progress: .3 });
  for (let i = 0; i < 60 * 3; i++) ai.step(1 / 60);
  assert.ok(!ai.flags.includes('event5_player_charge_set'), 'no plant without use_complete');
  for (const f of listeners.use_complete ?? []) f({ target: 'plant_charge' });
  assert.ok(ai.flags.includes('event5_player_charge_set') && ai.flags.includes('event5_charge_set'));
});
