import assert from 'node:assert/strict';
import { createTraps, TRAP_COST, TRAP_DURATION, TRAP_COOLDOWN, ELEC_JUGG_DAMAGE } from '../web/game/kino-traps.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';
import { createTeleporter } from '../web/game/kino-teleporter.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';

const mapRaw = await readLocal(new URL('../build/kino-map.json', import.meta.url));
const map = mapRaw ? JSON.parse(mapRaw) : null;
const test = testsUnless(map, 'Kino map data is not in this checkout.');
const power = (on = true) => ({ on });
const run = (f, seconds, step = 1 / 20) => { for (let t = 0; t < seconds; t += step) f(step); };

test('Kino has 4 electric and 1 fire trap from the original MapEnts, each with 2 buttons, handles and lights', () => {
  assert.equal(map.traps.length, 5); assert.deepEqual(map.traps.map(t => t.type).sort(), ['electric', 'electric', 'electric', 'electric', 'fire']);
  for (const t of map.traps) { assert.equal(t.cost, 1000); assert.equal(t.uses.length, 2); assert.equal(t.handles.length, 2); assert.equal(t.lights.length, 2); }
});

test('traps need power, cost 1000, run 40 s then cool down 60 s; active() reports the original volume', () => {
  const t = map.traps.find(x => x.name === 'e1'), brushModels = []; brushModels[t.volume.model] = { mins: [-50, -50, -10], maxs: [50, 50, 60] };
  const traps = createTraps({ map: { traps: [t] }, power: power(false), brushModels }), economy = createKinoEconomy({ start: 2000 });
  const button = traps.interactables[0];
  assert.equal(button.use({ economy }).reason, 'need_power'); assert.match(button.hint(), /power/);
  const p = power(true), live = createTraps({ map: { traps: [t] }, power: p, brushModels });
  assert.equal(live.interactables[0].use({ economy }).bought, true); assert.equal(economy.points, 2000 - TRAP_COST);
  assert.equal(live.interactables[1].use({ economy }).reason, 'busy');
  const active = live.active(); assert.equal(active.length, 1); assert.equal(active[0].type, 'electric');
  assert.equal(active[0].containsPoint(t.volume.origin), true); assert.equal(active[0].containsPoint([t.volume.origin[0] + 200, t.volume.origin[1], t.volume.origin[2]]), false);
  run(dt => live.step(dt), .6); assert.ok(live.view()[0].handlePitch >= 179, 'handles flipped 180 in 0.5 s'); assert.equal(live.view()[0].light, 'red');
  run(dt => live.step(dt), TRAP_DURATION); assert.equal(live.active().length, 0); assert.equal(live.state.traps[0].phase, 'cooldown');
  run(dt => live.step(dt), TRAP_COOLDOWN + .2); assert.equal(live.state.traps[0].phase, 'idle'); assert.equal(live.view()[0].light, 'green'); assert.ok(live.view()[0].handlePitch < 1);
});

test('players in an active electric trap: down without Juggernog, 50 with it; fire burns 3 per tick', () => {
  const e = map.traps.find(x => x.type === 'electric'), f = map.traps.find(x => x.type === 'fire'), brushModels = [];
  brushModels[e.volume.model] = { mins: [-50, -50, 0], maxs: [50, 50, 80] }; brushModels[f.volume.model] = { mins: [-50, -50, 0], maxs: [50, 50, 80] };
  const traps = createTraps({ map: { traps: [e, f] }, power: power(true), brushModels }), economy = createKinoEconomy({ start: 5000 });
  traps.interactables.find(i => i.trap === e.name).use({ economy }); traps.interactables.find(i => i.trap === f.name).use({ economy });
  const hits = [], hit = (amount, info) => hits.push({ amount, ...info });
  traps.step(.05, { player: { position: e.volume.origin, health: 100 }, perks: { has: () => false }, damagePlayer: hit });
  assert.equal(hits[0].amount, 200, 'health + 100 downs a player without Juggernog'); assert.equal(hits[0].shellshock.name, 'electrocution');
  hits.length = 0; run(dt => traps.step(dt, { player: { position: e.volume.origin, health: 160 }, perks: { has: p => p === 'specialty_armorvest' }, damagePlayer: hit }), 1.3);
  assert.ok(hits.length >= 1 && hits.every(h => h.amount === ELEC_JUGG_DAMAGE), 'Juggernog: 50 per electrification');
  hits.length = 0; run(dt => traps.step(dt, { player: { position: f.volume.origin, health: 100 }, perks: null, damagePlayer: hit }), 1);
  assert.ok(hits.length >= 18 && hits.every(h => h.amount === 3 && h.mod === 'MOD_BURNED'), `fire: 3 damage per 0.05 s (${hits.length})`);
});

test('the teleporter: core, then foyer pad link, then 1.8 s transport, projection room, back to the foyer and a 90 s cooldown with relink', () => {
  const p = power(false), tp = createTeleporter({ map, power: p, random: () => 0 }), [core, pad] = tp.interactables, moves = [];
  assert.equal(core.use().reason, 'need_power'); p.on = true;
  assert.equal(pad.enabled(), false, 'the pad links only after the core');
  assert.equal(core.use().step, 'core'); assert.equal(pad.use().step, 'link');
  const r = core.use(); assert.equal(r.step, 'teleport'); assert.equal(r.cost, 0, 'teleport_cost 0');
  const events = [], step = dt => events.push(...tp.step(dt, { teleportPlayer: o => moves.push(o) }));
  step(.05); assert.ok(events.some(e => e.name === 'teleport_start' && e.data.pad));
  run(step, 1.8); assert.deepEqual(moves[0], map.teleporter.projection[0].origin); assert.equal(tp.teleporting, true);
  run(step, 30.1); // random() 0 -> theater (randomint > 24 fails)
  assert.deepEqual(moves.at(-1), map.teleporter.theater[0].origin); assert.ok(events.some(e => e.name === 'teleport_end')); assert.equal(tp.teleporting, false);
  assert.equal(tp.state.phase, 'cooldown'); run(step, 90.1);
  assert.equal(tp.state.phase, 'idle'); assert.equal(tp.state.coreLinked, false, 'a relink is needed after each use');
});

test('the bonus room route: randomint(100) > 24 stops 4 s in the bonus room first', () => {
  const tp = createTeleporter({ map, power: power(true), random: () => .9 }), [core, pad] = tp.interactables, moves = [];
  core.use(); pad.use(); core.use();
  run(dt => tp.step(dt, { teleportPlayer: o => moves.push(o) }), 1.9 + 30.1 + 4.2);
  assert.deepEqual(moves.map(m => m.join()), [map.teleporter.projection[0], map.teleporter.bonus[0], map.teleporter.theater[0]].map(d => d.origin.join()));
});
