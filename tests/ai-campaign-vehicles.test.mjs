import test from 'node:test';
import assert from 'node:assert/strict';
import { createVehicles, VEHICLE } from '../web/game/ai/campaign-vehicles.mjs';

// A tank on a 3-node path (speeds in mph), a flag set on the middle node, a flag wait on the last.
const ents = [
  { classname: 'script_vehicle', targetname: 'tank1', vehicletype: 'tiger', model: 'vehicle_ger_tracked_king_tiger', origin: '0 0 0', angles: '0 0 0', script_startinghealth: '5000', target: 'n1' },
  { classname: 'info_vehicle_node_rotate', targetname: 'n1', target: 'n2', origin: '176 0 0', speed: '10' },
  { classname: 'info_vehicle_node', targetname: 'n2', target: 'n3', origin: '352 0 0', script_flag_set: 'tank_halfway' },
  { classname: 'info_vehicle_node', targetname: 'n3', origin: '528 0 0', script_flag_wait: 'go_on' },
];
function rig() {
  let time = 0; const events = [], hits = [];
  const player = { position: [600, 0, 0], team: 'allies' };
  const v = createVehicles({ entities: ents, time: () => time, random: (() => { let s = 3; return () => (s = (s * 16807) % 2147483647) / 2147483647; })(), emit: (e, p) => events.push([e, p]), trace: null,
    enemiesOf: team => team === 'axis' ? [player] : [], damage: (t, amount) => hits.push(amount) });
  return { v, events, hits, advance: (s, flags = new Set()) => { for (let i = 0; i < s * 60; i++) { time += 1 / 60; v.step(1 / 60, flags); } } };
}

test('vehicle stand-in: follows its node chain at the node speed (mph), sets node flags, waits on flag_wait', () => {
  const r = rig(), tank = r.v.spawn('tank1');
  assert.equal(tank.team, 'axis'); assert.equal(tank.health, 5000); assert.equal(tank.nodes.length, 3);
  r.advance(1); // 10 mph = 176 units/s: at n1 after 1 s
  assert.ok(Math.abs(tank.pos[0] - 176) < 4, String(tank.pos));
  r.advance(2.2);
  assert.ok(r.events.some(([e, p]) => e === 'vehicle_node' && p.flagSet === 'tank_halfway'));
  assert.equal(tank.state, 'moving'); assert.equal(tank.waitFlag, 'go_on');
  r.advance(1, new Set(['go_on']));
  assert.equal(tank.state, 'arrived');
  assert.equal(VEHICLE.mph, 17.6);
});

test('vehicle stand-in: the tank turret fires at an enemy on its cadence; health and timed destroys kill it', () => {
  const r = rig(), tank = r.v.spawn('tank1');
  r.advance(40);
  assert.ok(r.events.filter(([e]) => e === 'vehicle_fire').length >= 3);
  assert.ok(r.hits.length >= 1, 'some shells land');
  assert.equal(r.v.damage(tank.id, 4000), false);
  assert.equal(r.v.damage(tank.id, 1500), true);
  assert.ok(r.events.some(([e, p]) => e === 'vehicle_death' && p.targetname === 'tank1'));
  const t2 = r.v.spawn('tank1'); r.v.destroyAfter(t2, 2); r.advance(2.5);
  assert.equal(t2.state, 'dead');
});
