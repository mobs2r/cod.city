import test from 'node:test';
import assert from 'node:assert/strict';
import { decorationModelCandidates, placeNativeDecorations } from '../web/game/native-scene-props.mjs';

test('Nuketown vehicles resolve original whole models and retain every entity pose', async () => {
  const car = { classname: 'script_model', model: 't5_veh_civ_tiara', destructibledef: 't5_veh_tiara_destructible_green', origin: '-705.5 19.2 -57.2', angles: '0 340 0' };
  const jeep = { classname: 'script_model', model: 't5_veh_ultimate_jeep', destructibledef: 'veh_jeep_ultimate_destructible', origin: '33.9 -467.3 -68.1' };
  const calls = [], placed = [], renderer = { stats: {}, addProp(prop) { return { setPose(origin, angles) { placed.push({ model: prop.name, origin, angles }); } }; } };
  const session = { async loadProp(name) { calls.push(name); if (!name.endsWith('_whole')) throw Error('Placeholder absent'); return { name, surfaces: [], images: new Map() }; } };
  const report = await placeNativeDecorations({ renderer, session, entities: [car, { ...car, origin: '-59.5 804 -66' }, jeep] });
  assert.equal(report.count, 3); assert.deepEqual(report.missing, []);
  assert.equal(calls.filter(n => n === 't5_vehicle_tiara_whole').length, 1);
  assert.deepEqual(placed[0], { model: 't5_vehicle_tiara_whole', origin: [-705.5, 19.2, -57.2], angles: [0, 340, 0] });
  assert.deepEqual(placed[2].origin, [33.9, -467.3, -68.1]);
  assert.deepEqual(decorationModelCandidates({ model: car.model, destructibledef: 'unknown' }), [car.model]);
  assert.deepEqual(decorationModelCandidates({ model: 'unknown' }), ['unknown']);
});
