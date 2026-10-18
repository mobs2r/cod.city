import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLayout, moveChannel, nextChannelSlot, channelFocusSlot,channelGeometry } from '../web/channels.mjs';

test('saved channel layouts recover unknown and duplicate entries without losing modes', () => {
  const slots = normalizeLayout(['zombies', 'zombies', 'unknown', null, 'multiplayer']);
  assert.equal(slots.length, 12);
  assert.equal(slots[4], 'multiplayer');
  assert.equal(slots[0], 'zombies');
  assert.deepEqual(slots.filter(Boolean).sort(), ['coop', 'customize', 'director', 'info', 'licenses', 'multiplayer', 'survival', 'zombies']);
});

test('moves preserve holes, refuse occupied slots, and persist through normalization', () => {
  const initial = normalizeLayout(null);
  const moved = moveChannel(initial, 0, 10);
  assert.equal(moved[0], null);
  assert.equal(moved[10], 'multiplayer');
  assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(moved))), moved);
  assert.deepEqual(moveChannel(moved, 10, 1), moved);
  assert.deepEqual(moveChannel(moved, 10, -1), moved);
  assert.equal(initial[0], 'multiplayer');
});

test('horizontal keyboard navigation stays in its desktop or responsive row', () => {
  assert.equal(nextChannelSlot(3, 'ArrowRight', 4), 3);
  assert.equal(nextChannelSlot(4, 'ArrowLeft', 4), 4);
  assert.equal(nextChannelSlot(2, 'ArrowRight', 4), 3);
  assert.equal(nextChannelSlot(5, 'ArrowLeft', 4), 4);
  assert.equal(nextChannelSlot(1, 'ArrowRight', 2), 1);
  assert.equal(nextChannelSlot(2, 'ArrowLeft', 2), 2);
  assert.equal(nextChannelSlot(10, 'ArrowRight', 2), 11);
});

test('vertical navigation retains its column, including incomplete last rows', () => {
  assert.equal(nextChannelSlot(3, 'ArrowDown', 4), 7);
  assert.equal(nextChannelSlot(7, 'ArrowDown', 4), 11);
  assert.equal(nextChannelSlot(11, 'ArrowDown', 4), 11);
  assert.equal(nextChannelSlot(4, 'ArrowUp', 4), 0);
  assert.equal(nextChannelSlot(2, 'ArrowUp', 4), 2);
  assert.equal(nextChannelSlot(6, 'ArrowDown', 4, 10), 6);
  assert.equal(nextChannelSlot(9, 'ArrowRight', 4, 10), 9);
});

test('Home and End reach the whole grid without changing layout', () => {
  assert.equal(nextChannelSlot(7, 'Home', 4), 0);
  assert.equal(nextChannelSlot(7, 'End', 2), 11);
  assert.equal(nextChannelSlot(2, 'End', 4, 5), 4);
  assert.equal(nextChannelSlot(7, 'Enter', 4), 7);
  assert.equal(nextChannelSlot(7, 'ArrowDown', 0), 7);
});

test('rerender focus follows a moved channel, preserves an empty slot, and ignores outside focus', () => {
  const slots = normalizeLayout(null), moved = moveChannel(slots, 0, 10);
  assert.equal(channelFocusSlot(moved, 0, 'multiplayer'), 10);
  assert.equal(channelFocusSlot(moved, 9), 9);
  assert.equal(channelFocusSlot(moved, 1, 'zombies'), 1);
  assert.equal(channelFocusSlot(moved, NaN), null);
  assert.equal(channelFocusSlot(moved, -1, 'multiplayer'), null);
  assert.equal(channelFocusSlot(moved, 12), null);
});

test('wide and short shelves use the available width without fixed 1380px caps',()=>{
  assert.deepEqual(channelGeometry(1760,780),{columns:6,rows:5,capacity:30});
  assert.deepEqual(channelGeometry(1760,400),{columns:6,rows:2,capacity:12});
  assert.equal(channelGeometry(340,510).columns,2);
  for(const [w,h] of [[1920,1080],[3440,1440],[390,844],[1304,400]]){
    const g=channelGeometry(w,h);assert.ok(g.columns>=2&&g.columns<=8&&g.rows>=1&&g.rows<=6);
  }
});

test('1080p shelves gain a fourth row instead of leaving nearly a tile-height of dead space',()=>{
  assert.deepEqual(channelGeometry(1709,774),{columns:5,rows:4,capacity:20});
  const layout=moveChannel(normalizeLayout(null,192),0,175);
  assert.equal(normalizeLayout(layout,192)[175],'multiplayer');
});

test('legacy shelves migrate to multiple pages and cross-page moves survive a reload',()=>{
  const old=normalizeLayout(['zombies']);const pages=normalizeLayout(old,72);
  const moved=moveChannel(pages,0,35);
  assert.equal(moved[35],'zombies');assert.equal(moved[0],null);
  assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(moved)),72),moved);
  assert.equal(moved.filter(Boolean).length,8);
});
