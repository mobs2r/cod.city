import test from 'node:test';
import assert from 'node:assert/strict';
import { readLocal } from './local-fixtures.mjs';
import { zombieHealth, maxZombies, spawnDelay, moveSpeed, rollRunCycle, killPoints, damagePoints, roundUpScore, speedUpCycle } from '../web/game/ai/zombie-rules.mjs';
import { createPathGraph } from '../web/game/ai/path-graph.mjs';
import { createZoneManager, entranceCandidates, attackSpots } from '../web/game/ai/zone-manager.mjs';
import { applyBlockers, windowAllow, chaseAllow } from '../web/game/ai/kino-navigation.mjs';

const fixtureNames = ['build/kino-paths.json', 'build/kino-map.json', 'build/ai-kino-sources.json', 'build/ai-kino-blockers.json'];
const fixtureRaw = await Promise.all(fixtureNames.map(p => readLocal(new URL('../' + p, import.meta.url))));
const kinoReady = fixtureRaw.every(Boolean);
const [paths, map, sources, blockers] = kinoReady ? fixtureRaw.map(raw => JSON.parse(raw)) : [];
const skipKino = kinoReady ? false : 'Kino navigation data is not in this checkout.';

test('round sizes, health, spawn delay and speed follow the Wii round_think', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(r => maxZombies(r)), [6, 8, 13, 18, 24]);
  assert.equal(maxZombies(6), 27);
  assert.equal(maxZombies(10), 24 + Math.trunc(3 * 2 * 1.5));
  assert.deepEqual([1, 2, 5, 9, 10, 11].map(r => zombieHealth(r)), [150, 250, 550, 950, 1045, 1149]);
  assert.deepEqual([1, 2, 3, 4, 6].map(r => spawnDelay(r)), [3, 3, 3, 2, 2]);
  assert.ok(Math.abs(spawnDelay(7) - 1.9) < 1e-9);
  assert.ok(spawnDelay(200) >= .08 * .95 && spawnDelay(200) <= .08);
  assert.deepEqual([1, 2, 5].map(r => moveSpeed(r)), [1, 8, 32]);
  assert.equal(rollRunCycle(1, () => 0), 'walk');
  assert.equal(rollRunCycle(36, () => .99), 'run');
  assert.equal(rollRunCycle(72, () => 0), 'sprint');
  assert.equal(speedUpCycle(2), 'run'); assert.equal(speedUpCycle(5), 'sprint'); assert.equal(speedUpCycle(12), null);
});

test('points follow _zombiemode_score (solo)', () => {
  assert.equal(killPoints({ mod: 'MOD_PISTOL_BULLET', hitLocation: 'head' }), 100);
  assert.equal(killPoints({ mod: 'MOD_PISTOL_BULLET', hitLocation: 'neck' }), 70);
  assert.equal(killPoints({ mod: 'MOD_RIFLE_BULLET', hitLocation: 'torso_lower' }), 60);
  assert.equal(killPoints({ mod: 'MOD_RIFLE_BULLET', hitLocation: 'legs' }), 50);
  assert.equal(killPoints({ mod: 'MOD_MELEE', hitLocation: 'head' }), 130);
  assert.equal(killPoints({ mod: 'MOD_IMPACT', weapon: 'knife_ballistic_zm' }), 130);
  assert.equal(killPoints({ mod: 'MOD_PISTOL_BULLET', hitLocation: 'head', scalar: 2 }), 200);
  assert.equal(damagePoints(), 10); assert.equal(damagePoints({ scalar: 2 }), 20);
  assert.equal(roundUpScore(61), 65);
});

test('extracted sources match the Kino map', { skip: skipKino }, () => {
  assert.equal(sources.windows.length, map.windows.length);
  sources.windows.forEach((w, i) => { assert.equal(w.name, map.windows[i].name); assert.equal(paths.nodes[w.mantle.begin].animscript, 'zombie_mantle_over_40'); });
  assert.deepEqual(sources.initialZones, ['foyer_zone', 'foyer2_zone']);
  assert.equal(sources.zombieVars.zombie_spawn_delay, 2);
  assert.equal(Object.keys(sources.zones).length, 10);
});

test('zones open with door flags and feed spawners', { skip: skipKino }, () => {
  const zm = createZoneManager(sources);
  const foyer = sources.zones.foyer_zone.volumes[0], inFoyer = [(foyer.mins[0] + foyer.maxs[0]) / 2, (foyer.mins[1] + foyer.maxs[1]) / 2, foyer.mins[2] + 8];
  assert.equal(zm.zoneAt(inFoyer), 'foyer_zone');
  let list = zm.update([inFoyer]);
  assert.ok(list.enemy.length >= 4);
  assert.ok(list.enemy.every(s => s.zone === 'foyer_zone' || s.zone === 'foyer2_zone'));
  assert.ok(list.enemy.every(s => s.noteworthy === 'zombie_spawner'));
  assert.equal(zm.zones.get('vip_zone').enabled, false);
  zm.applyFlags(new Set(['always_on', 'magic_box_foyer1']));
  assert.equal(zm.zones.get('vip_zone').enabled, true);
  list = zm.update([inFoyer]);
  assert.ok(list.enemy.some(s => s.zone === 'vip_zone'));
});

test('the original graph needs door flags to cross doors and windows lead inside', { skip: skipKino }, () => {
  const graph = createPathGraph(paths);
  const nav = applyBlockers(graph, blockers, sources);
  nav.update(new Set());
  const foyer = sources.zones.foyer_zone.volumes[0];
  const start = graph.nearest([(foyer.mins[0] + foyer.maxs[0]) / 2, (foyer.mins[1] + foyer.maxs[1]) / 2, foyer.mins[2] + 32], { maxDist: 600 });
  assert.ok(start >= 0);
  const closed = graph.reachable(start, { allow: chaseAllow(graph, nav) }).reduce((n, v) => n + v, 0);
  nav.update(new Set(['magic_box_foyer1', 'vip_to_dining', 'magic_box_crematorium1', 'magic_box_alleyway1', 'dining_to_dressing', 'magic_box_dressing1', 'magic_box_west_balcony2', 'magic_box_west_balcony1', 'power_on']));
  const open = graph.reachable(start, { allow: chaseAllow(graph, nav) }).reduce((n, v) => n + v, 0);
  assert.ok(open > closed * 2, `${closed} -> ${open}`);
  nav.update(new Set());
  // Every regular window spawner can walk to an entrance without climbing in.
  const allowOut = windowAllow(graph, nav);
  for (const s of sources.spawners.filter(s => s.noteworthy === 'zombie_spawner' && !s.scriptString && s.zone)) {
    const from = graph.nearest(s.origin, { maxDist: 600 });
    const ok = entranceCandidates(s, sources.windows).some(w => graph.findPath(from, w.mantle.begin, { allow: allowOut }));
    assert.ok(ok, `spawner ${s.index} reaches an entrance`);
  }
  // Initial-zone windows climb into nodes the player area reaches.
  const inside = graph.reachable(start, { allow: chaseAllow(graph, nav) });
  const initialWindows = sources.windows.filter(w => inside[w.mantle.end]);
  assert.ok(initialWindows.length >= 4, `initial windows ${initialWindows.length}`);
  for (const w of sources.windows) assert.equal(attackSpots(map.windows[w.index]).length, 3);
});
