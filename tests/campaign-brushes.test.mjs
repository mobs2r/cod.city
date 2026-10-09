import test from 'node:test';
import assert from 'node:assert/strict';
import { createCampaignBrushes } from '../web/game/campaign-brushes.mjs';

function fixture(level = 'mak') {
  const collision = new Map(), visuals = [];
  const brushes = createCampaignBrushes({ level, brushModels: [{}, {}, {}],
    entities: [
      { classname: 'script_brushmodel', targetname: 'boat_preventer', model: '*1', origin: '2 3 4' },
      { classname: 'script_brushmodel', targetname: 'other_door', model: '*1', origin: '5 6 7' },
      { classname: 'trigger_multiple', model: '*2' },
      { classname: 'script_brushmodel', model: '*99' },
    ],
    clip: { add: (id, e) => collision.set(id, { ...e, solid: true }), set: (id, change) => Object.assign(collision.get(id), change) },
    renderer: { addBrushModel: () => { const v = { setPose(origin, angles, visible) { Object.assign(this, {origin, angles, visible}); } }; visuals.push(v); return v; } },
  });
  return { brushes, collision, visuals };
}

test('Makin escape barrier stays solid until both demolition flags are set', () => {
  for (const order of [['event5_player_charge_set', 'event5_charge_set'], ['event5_charge_set', 'event5_player_charge_set']]) {
    const f = fixture();
    assert.equal(f.brushes.count, 2);
    f.brushes.event('flag', {name: order[0]});
    assert.equal(f.collision.get('campaign-brush:0').solid, true);
    assert.equal(f.visuals[0].visible, true);
    f.brushes.event('flag', {name: order[1]});
    assert.equal(f.collision.get('campaign-brush:0').solid, false);
    assert.equal(f.visuals[0].visible, false);
    assert.equal(f.collision.get('campaign-brush:1').solid, true, 'shared models do not share entity state');
    assert.equal(f.visuals[1].visible, true);
    f.brushes.event('flag', {name: order[1]});
    assert.equal(f.visuals[0].visible, false);
  }
});

test('unrelated levels and events never remove campaign collision', () => {
  const f = fixture('other');
  for (const name of ['event5_player_charge_set', 'event5_charge_set']) f.brushes.event('flag', {name});
  assert.equal(f.visuals[0].visible, true);
  const m = fixture();
  m.brushes.event('use_complete', {name: 'event5_player_charge_set'});
  m.brushes.event('flag', {name: 'event5_charge_set'});
  assert.equal(m.visuals[0].visible, true);
});
