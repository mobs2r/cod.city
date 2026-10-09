import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staticPlacementMatrix } from '../web/game/kino-renderer.mjs';

test('static model axes retain authored scale exactly once', () => {
  assert.deepEqual(staticPlacementMatrix([1536, 448, 454.8], [[5, 0, 0], [0, 5, 0], [0, 0, 5]]),
    [5, 0, 0, 1536, 0, 5, 0, 448, 0, 0, 5, 454.8, 0, 0, 0, 1]);
});
test('rotated scaled axes remain columns and preserve translation', () => {
  assert.deepEqual(staticPlacementMatrix([10, 20, 30], [[0, 2, 0], [-2, 0, 0], [0, 0, 2]]),
    [0, -2, 0, 10, 2, 0, 0, 20, 0, 0, 2, 30, 0, 0, 0, 1]);
});
