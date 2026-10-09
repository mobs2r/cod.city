import test from 'node:test';
import assert from 'node:assert/strict';
import { createCampaignObjectives } from '../web/game/campaign-objectives.mjs';
import createMakScript from '../web/game/ai/levels/mak.mjs';

function setup() {
  const events = [], triggers = { containsPoint: (id, p) => id === 2311 && p[0] === 10, get: id => ({ mins: [id, 0, 0], maxs: [id + 2, 0, 0] }) };
  return { events, objectives: createCampaignObjectives({ triggers, emit: (name, data) => events.push([name, data]) }) };
}
test('campaign objectives follow map triggers without emitting world mutations', () => {
  const { objectives, events } = setup();
  assert.equal(objectives.state.target[0], 1107);
  objectives.event('trigger', { index: 1113 });
  assert.equal(objectives.state.text, 'Fight through the village');
  objectives.event('trigger', { index: 2547 });
  assert.equal(objectives.state.text, 'Fight through the village', 'boat entry before the charge cannot skip objectives');
  assert.equal(events.length, 0);
  objectives.event('flag', { name: 'event5_player_charge_set' });
  assert.equal(objectives.state.text, 'Fall back to the extraction boats');
  objectives.event('mission_complete', {}); assert.equal(objectives.state.complete, true);
});
test('planting requires uninterrupted use in the original trigger and only completes once', () => {
  const { objectives, events } = setup();
  const step = (use, position = [10, 0, 0], blocked = false) => objectives.step({ use, position, blocked }, .05);
  for (let i = 0; i < 100; i++) step(false);
  assert.equal(objectives.state.planted, false);
  for (let i = 0; i < 15; i++) step(true);
  assert.equal(step(false).progress, 0);
  for (let i = 0; i < 15; i++) step(true);
  assert.equal(step(true, [0, 0, 0]).progress, 0);
  assert.equal(step(true, [10, 0, 0], true).available, false);
  for (let i = 0; i < 50; i++) step(true);
  assert.equal(objectives.state.planted, true);
  assert.equal(events.filter(e => e[0] === 'use_complete').length, 1);
});
test('interactive campaign never auto-plants just by standing in the charge volume', () => {
  const script = createMakScript(), flags = new Set(), callbacks = new Map();
  const api = { interactiveUse: true, time: () => 10, onPlayerFire() {}, onTrigger() {}, after() {}, onFlag() {}, flag: n => flags.has(n), setFlag: n => flags.add(n), playerIn: () => true, emit() {}, onWorldEvent: (n, cb) => callbacks.set(n, cb) };
  script.init(api);
  for (let i = 0; i < 200; i++) script.step(api, .05);
  assert.equal(flags.size, 0);
  callbacks.get('use_complete')({ target: 'plant_charge' });
  assert.equal(flags.has('event5_player_charge_set'), true);
  script.step(api, .05); assert.equal(script.complete, true);
});

test('charge interaction uses body overlap, respects stance and rejects other floors', () => {
  const triggers = {get: () => ({mins:[10, 0, 40], maxs:[20, 10, 80]}), containsPoint: (id,p) => p[0] >= 10 && p[0] <= 20 && p[1] >= 0 && p[1] <= 10 && p[2] >= 40 && p[2] <= 80};
  const objectives = createCampaignObjectives({triggers});
  const step = (position, height = 60) => objectives.step({position, height, use:false}, 1/60).available;
  assert.equal(step([15, 5, 0]), true, 'standing feet are below the trigger');
  assert.equal(step([15, 5, 0], 30), false, 'prone cannot reach the volume');
  assert.equal(step([15, 5, -100]), false);
  assert.equal(step([15, 5, 81]), false);
  assert.equal(step([100, 5, 40]), false);
});
