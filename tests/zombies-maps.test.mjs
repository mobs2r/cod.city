import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZOMBIES_MAPS, zombiesAdapterFor } from '../web/game/zombies-maps.mjs';

test('zombies maps list original Kino and the labelled BO1 Nuketown remix, not Asylum', () => {
  assert.deepEqual(ZOMBIES_MAPS.map(m => m.id), ['SC7E52:zombie_theater', 'SC7E52:zm_nuketown']);
  for (const m of ZOMBIES_MAPS) assert.equal(m.id, `${m.source}:${m.mapId}`);
  assert.ok(Object.isFrozen(ZOMBIES_MAPS) && ZOMBIES_MAPS.every(Object.isFrozen));
});

test('zombies adapter follows the chosen map', () => {
  const factories = { kino: () => 'kino', nuketown: () => 'nuketown' };
  assert.equal(zombiesAdapterFor(ZOMBIES_MAPS[0], factories), 'kino');
  assert.equal(zombiesAdapterFor(ZOMBIES_MAPS[1], factories), 'nuketown');
  // Removed/unknown entries cannot silently select the custom map adapter.
  assert.equal(zombiesAdapterFor({ mapId: 'zm_asylum', source: 'SC7E52' }, factories), 'kino');
  assert.equal(zombiesAdapterFor(null, factories), 'kino');
});
