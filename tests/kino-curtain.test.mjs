import test from 'node:test';
import assert from 'node:assert/strict';
import { CURTAIN_ANIM, CURTAIN_OPEN_SECONDS, createTheaterCurtain } from '../web/game/kino-curtain.mjs';

function stage() {
  const poses = [];
  const brushModels = [];
  brushModels[3] = { index: 3, mins: [0, 0, 0], maxs: [80, 20, 80] };
  const statics = [{ name: 'pent_art_curtains01', origin: [10, 20, 30], axis: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1, place: origin => poses.push(['static', origin.slice()]) }];
  const curtain = createTheaterCurtain({
    entities: [
      { classname: 'script_brushmodel', targetname: 'theater_curtains', model: '*3', origin: [1, 2, 3], angles: [0, 90, 0] },
      { classname: 'script_brushmodel', targetname: 'theater_curtains_clip', model: '*4', origin: [9, 9, 9] },
      { classname: 'script_model', targetname: 'curtain_model', model: 'pent_art_curtains', origin: '4 5 6', angles: '0 0 0' },
    ],
    statics,
    brushModels,
    poseBrush: (model, origin, angles, visible) => poses.push(['brush', model, origin.slice(), angles.slice(), visible]),
  });
  const prop = curtain.pieces.find(piece => piece.kind === 'prop');
  prop.instance = { setPose: (origin, angles, visible) => poses.push(['prop', origin.slice(), angles.slice(), visible]) };
  return { curtain, poses };
}

test('the theater curtain is visible immediately and opens on power for every peer', () => {
  assert.equal(CURTAIN_ANIM, 'o_zombie_theatre_curtain');
  assert.equal(CURTAIN_OPEN_SECONDS, 280 / 30);
  const { curtain, poses } = stage();
  assert.equal(curtain.pieces.some(piece => piece.key === 'theater_curtains_clip'), false);
  assert.equal(curtain.pieces.length, 3);
  curtain.present();
  const closed = poses.find(row => row[0] === 'brush');
  assert.deepEqual(closed[2], [1, 2, 3]);
  assert.equal(closed[4], true);
  assert.equal(curtain.state.phase, 'closed');
  curtain.powerOn();
  curtain.step(CURTAIN_OPEN_SECONDS / 2);
  poses.length = 0;
  curtain.present();
  const mid = poses.find(row => row[0] === 'brush');
  assert.ok(mid[2][2] > 3 && mid[2][2] < 3 + 80);
  for (let i = 0; i < 20; i++) curtain.step(CURTAIN_OPEN_SECONDS);
  poses.length = 0;
  curtain.present();
  const open = poses.find(row => row[0] === 'brush');
  assert.equal(curtain.state.phase, 'open');
  assert.equal(curtain.state.open, true);
  assert.deepEqual(open[2], [1, 2, 83]);
  assert.equal(poses.find(row => row[0] === 'prop')[1][2], 6 + 192);
  assert.equal(poses.find(row => row[0] === 'static')[1][2], 30 + 192);
  curtain.powerOn();
  assert.equal(curtain.state.phase, 'open');
  const models = [];
  models[3] = { index: 3, mins: [0, 0, 0], maxs: [80, 20, 80] };
  const late = createTheaterCurtain({ entities: [{ classname: 'script_brushmodel', targetname: 'theater_curtains', model: 3, origin: [1, 2, 3] }], brushModels: models });
  late.apply({ phase: 'open', progress: 1, elapsed: CURTAIN_OPEN_SECONDS });
  assert.deepEqual(late.poses()[0].origin, [1, 2, 83]);
  assert.equal(late.state.phase, 'open');
  const peer = createTheaterCurtain({ entities: [] });
  peer.apply(curtain.state);
  assert.equal(peer.state.phase, 'open');
  peer.reset();
  assert.equal(peer.state.phase, 'closed');
  peer.apply({ phase: 'opening', elapsed: 1, progress: 1 / CURTAIN_OPEN_SECONDS });
  peer.step(2);
  peer.apply({ phase: 'opening', elapsed: 1, progress: 1 / CURTAIN_OPEN_SECONDS });
  assert.ok(peer.state.elapsed >= 2.9);
  peer.apply({ phase: 'closed' });
  assert.equal(peer.state.phase, 'closed');
  peer.catchUp();
  assert.equal(peer.state.phase, 'open');
});
