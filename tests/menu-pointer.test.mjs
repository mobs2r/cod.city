import test from 'node:test';
import assert from 'node:assert/strict';
import { POINTER_TIP_X, POINTER_TIP_Y, pointerTranslate } from '../web/menu-pointer.mjs';

const box = { width: 35, height: 46 };

function tip(client, origin) {
  const placed = pointerTranslate(client.x, client.y, origin, box);
  const sx = origin.width / box.width;
  const sy = origin.height / box.height;
  return {
    x: origin.left + (placed.x + POINTER_TIP_X * box.width) * sx,
    y: origin.top + (placed.y + POINTER_TIP_Y * box.height) * sy,
  };
}

test('the fingertip is the click point when the hand is on the page', () => {
  const point = tip({ x: 640, y: 360 }, { left: 0, top: 0, width: 35, height: 46 });
  assert.ok(Math.abs(point.x - 640) < 1e-6);
  assert.ok(Math.abs(point.y - 360) < 1e-6);
});

test('the fingertip stays on the cursor while a dialog is the containing block', () => {
  const point = tip({ x: 542.25, y: 294.2 }, { left: 123, top: 48, width: 35, height: 46 });
  assert.ok(Math.abs(point.x - 542.25) < 1e-6);
  assert.ok(Math.abs(point.y - 294.2) < 1e-6);
});

test('css zoom does not move the fingertip off the cursor', () => {
  const zoom = 1.25;
  const point = tip({ x: 400, y: 220 }, { left: 80, top: 40, width: 35 * zoom, height: 46 * zoom });
  assert.ok(Math.abs(point.x - 400) < 1e-6);
  assert.ok(Math.abs(point.y - 220) < 1e-6);
});

test('a dialog-relative placement misses once the dialog is no longer the containing block', () => {
  const placed = pointerTranslate(542, 294, { left: 123, top: 48, width: 35, height: 46 }, box);
  const dropped = { left: 0, top: 0, width: 35, height: 46 };
  const x = dropped.left + placed.x + POINTER_TIP_X * box.width;
  const y = dropped.top + placed.y + POINTER_TIP_Y * box.height;
  assert.ok(Math.abs(x - 542) > 100);
  assert.ok(Math.abs(y - 294) > 40);
});
