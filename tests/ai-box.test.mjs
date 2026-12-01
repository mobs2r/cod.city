import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createAI as createSurvival } from '../web/game/ai/survival-ai.mjs';
import { createAI as createDirector } from '../web/game/ai/director-ai.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';

// The Mystery Box on every Survival map: the AI places it once, on wave 1, on a
// walkable node 300-900 from the player (world.box.place); in DiRECTOR it is a
// placement like the others (budget, cooldown, walkable spot, away from survivors).
const json = async p => JSON.parse(await readFile(new URL('../' + p, import.meta.url), 'utf8'));
const tablesRaw = await readLocal(new URL('../build/ai-mw3-survival-tables.json', import.meta.url));
const tables = tablesRaw ? JSON.parse(tablesRaw) : null;
const test = testsUnless(tables, 'Local survival tables are not in this checkout.');
const MAPS = ['mp_nuked', 'mp_mountain', 'mp_array', 'mp_cosmodrome', 'mp_firingrange'];

for (const map of MAPS) test(`${map}: Survival places the box once on wave 1, on a walkable node 300-900 away`, async () => {
  const pack = await json(`build/ai-survival-pack-${map}.json`), start = pack.spawns[0].origin, placed = [];
  const world = { mapId: map, random: (() => { let x = 3; return () => (x = (x * 16807) % 2147483647) / 2147483647; })(),
    player: { state: () => ({ position: start, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => ({}) },
    box: { place: (o, yaw) => placed.push({ o, yaw }), moves: 0, fireSaleActive: false } };
  const ai = await createSurvival(world, { map, data: { pack, tables, blockers: null, dogMotion: null }, startDelay: .1 });
  for (let i = 0; i < 60 * 3; i++) ai.step(1 / 60);
  assert.equal(placed.length, 1);
  const d = Math.hypot(placed[0].o[0] - start[0], placed[0].o[1] - start[1], placed[0].o[2] - start[2]);
  assert.ok(d >= 300 && d <= 900, `distance ${d}`);
  assert.ok(pack.paths.nodes.some(n => Math.hypot(n.origin[0] - placed[0].o[0], n.origin[1] - placed[0].o[1]) < 1), 'on a path node');
});

test('DiRECTOR: the box costs 500, has a 30 s cooldown, needs a walkable spot away from survivors, and calls world.box.place', async () => {
  const pack = await json('build/ai-survival-pack-mp_nuked.json'), survivor = pack.spawns[0].origin, placed = [];
  const far = pack.paths.nodes.map(n => n.origin).find(o => Math.hypot(o[0] - survivor[0], o[1] - survivor[1]) > 800);
  const world = { mapId: 'mp_nuked', random: Math.random, box: { place: (o, yaw) => placed.push(o) },
    player: { state: () => ({ position: [0, 0, -9999], role: 'director', targetable: false, stance: 'stand', velocity: [0, 0, 0], downed: false }), damage: () => ({}) },
    players: () => [{ id: 'p2', position: survivor, role: 'player' }] };
  const ai = await createDirector(world, { map: 'mp_nuked', survivalData: { pack, tables, blockers: null, dogMotion: null } });
  const ask = (req, origin) => ai.request({ req, kind: 'mysterybox', classname: 'treasure_chest', origin, yaw: 0, cost: 0 });
  assert.equal(ask('a', [1e5, 1e5, 0]).reason, 'invalid_position');
  assert.equal(ask('b', survivor).reason, 'invalid_position');
  const before = ai.budget, ok = ask('c', far);
  assert.ok(ok.ok, JSON.stringify(ok)); assert.equal(ok.cost, 500); assert.equal(before - ai.budget, 500);
  assert.equal(placed.length, 1);
  assert.equal(ask('d', far).reason, 'cooldown');
});
