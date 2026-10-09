import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerUnlocks } from '../web/player-unlocks.mjs';
import { createMatchConfig } from '../web/game/session.mjs';

test('level four gates classes and customization, with verified progress taking precedence', () => {
  for (const level of [1, 2, 3]) assert.equal(playerUnlocks({ localLevel: level }).classes, false);
  assert.equal(playerUnlocks({ localLevel: 4 }).customization, true);
  assert.equal(playerUnlocks({ account: { verified: true }, localLevel: 55 }).classes, false);
  assert.equal(playerUnlocks({ account: { verified: true }, progress: { level: 3 }, localLevel: 55 }).classes, false);
  assert.equal(playerUnlocks({ account: { verified: true }, progress: { level: 4 }, localLevel: 1 }).classes, true);
});

test('locked match launches cannot reuse an old custom class or appearance', () => {
  const args = { mode: 'multiplayer', mapId: 'mp_nuked', source: 'SC7E52', profile: { xp: 1e9, classes: [{ primary: 'ray_gun_zm' }] }, appearance: { model: 'zombie', gloves: 'recon', skin: 'gold' }, account: { verified: true }, progress: { level: 3 } };
  const locked = createMatchConfig(args);
  assert.equal(locked.player.loadout.primary, 'mp5k_zm');
  assert.equal(locked.player.appearance.model, 'operator');
  assert.equal(locked.player.appearance.skin, 'standard');
  const unlocked = createMatchConfig({ ...args, progress: { level: 4 } });
  assert.equal(unlocked.player.loadout.primary, 'ray_gun_zm');
  assert.equal(unlocked.player.appearance.model, 'zombie');
});
