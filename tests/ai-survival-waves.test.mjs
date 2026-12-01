import assert from 'node:assert/strict';
import { parseSurvivalTables, waveComposition, waveSquads } from '../web/game/ai/survival-waves.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';

const reportRaw = await readLocal(new URL('../build/ai-mw3-survival-tables.json', import.meta.url));
const report = reportRaw ? JSON.parse(reportRaw) : null;
const test = testsUnless(report, 'Local survival tables are not in this checkout.');

test('MW3 Wii survival_waves.csv: waves and enemy types', () => {
  const p = parseSurvivalTables(report);
  assert.equal(p.waves.length, 21);
  assert.deepEqual(p.enemyTypes.regular && [p.enemyTypes.regular.classname, p.enemyTypes.regular.weapon, p.enemyTypes.regular.health, p.enemyTypes.regular.reward], ['actor_enemy_so_regular', 'iw5_mp5_mp', 86, 125]);
  assert.equal(p.enemyTypes.jug_regular.kind, 'juggernaut'); assert.equal(p.enemyTypes.jug_regular.health, 1000); assert.ok(p.enemyTypes.jug_regular.boss);
  assert.equal(p.enemyTypes.dog_reg.kind, 'dog');
  const w1 = waveComposition(p, 1); assert.equal(w1.enemies.length, 7); assert.equal(w1.armory, 'weapon');
  const w3 = waveComposition(p, 3); assert.deepEqual(w3.enemies.map(e => e.ref).filter(r => r === 'dog_reg').length, 2);
  const w6 = waveComposition(p, 6); assert.deepEqual(w6.enemies.map(e => e.ref), ['chopper', 'chopper']);
  const w9 = waveComposition(p, 9); assert.ok(w9.enemies.some(e => e.ref === 'jug_regular' && e.role === 'boss'));
  assert.deepEqual(waveSquads(w1).map(g => g.length), [4, 3]);
});

test('waves past the table repeat the flagged waves with more health', () => {
  const p = parseSurvivalTables(report), w22 = waveComposition(p, 22);
  assert.equal(w22.cycle, 1); assert.equal(w22.enemies[0].health, Math.round(p.enemyTypes.veteran.health * 1.1));
  const t = parseSurvivalTables(report, { waves: 'sp/so_survival/tier_1.csv' });
  assert.equal(t.waves.length, 26); assert.equal(waveComposition(t, 10).enemies[0].ref, 'jug_regular');
});

test('every Survival-launchable multiplayer map has an AI pack (fails loudly when one is missing)', async () => {
  const { access, readFile: rf } = await import('node:fs/promises');
  // Map ids the gameplay side makes launchable for Survival (world.mapId keys the pack).
  for (const map of ['mp_nuked', 'mp_mountain', 'mp_array', 'mp_cosmodrome', 'mp_firingrange']) {
    const file = new URL(`../build/ai-survival-pack-${map}.json`, import.meta.url);
    await access(file).catch(() => assert.fail(`build/ai-survival-pack-${map}.json is missing: node tools/ai-build-mp-survival-pack.mjs ${map}`));
    const pack = JSON.parse(await rf(file, 'utf8'));
    assert.equal(pack.map, map); assert.ok(pack.paths.count > 100 && pack.spawns.length > 0, map);
  }
});
