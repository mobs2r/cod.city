import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZOMBIES_MAPS, zombiesAdapterFor } from '../web/game/zombies-maps.mjs';

test('zombies maps list Kino and Asylum from their own discs', () => {
  assert.deepEqual(ZOMBIES_MAPS.map(m => m.id), ['SC7E52:zombie_theater', 'RVYE52:zm_asylum']);
  for (const m of ZOMBIES_MAPS) assert.equal(m.id, `${m.source}:${m.mapId}`);
  assert.ok(Object.isFrozen(ZOMBIES_MAPS) && ZOMBIES_MAPS.every(Object.isFrozen));
});

test('zombies adapter follows the chosen map', () => {
  const factories = { kino: () => 'kino', asylum: () => 'asylum' };
  assert.equal(zombiesAdapterFor(ZOMBIES_MAPS[0], factories), 'kino');
  assert.equal(zombiesAdapterFor(ZOMBIES_MAPS[1], factories), 'asylum');
  // Asylum only runs from the World at War disc; anything else falls back to Kino.
  assert.equal(zombiesAdapterFor({ mapId: 'zm_asylum', source: 'SC7E52' }, factories), 'kino');
  assert.equal(zombiesAdapterFor(null, factories), 'kino');
});
