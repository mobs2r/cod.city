import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectViewClaim, resolveThirdPersonPolicy, serverViewConfig, viewPolicyForMatch } from '../web/game/third-person-policy.mjs';
import { dedicatedInput } from '../runtime/dedicated/input.mjs';

test('third person is allowed for modes the server enables and can be forced first at each layer', () => {
  assert.equal(resolveThirdPersonPolicy({ playlist: 'tdm', mode: 'multiplayer' }).mode, 'allow');
  assert.equal(resolveThirdPersonPolicy({ playlist: 'zombies' }).mode, 'allow');
  assert.equal(resolveThirdPersonPolicy({ mode: 'custom-unlisted' }).mode, 'first');
  assert.equal(resolveThirdPersonPolicy({ server: { enabled: false }, playlist: 'tdm' }).mode, 'first');
  assert.equal(resolveThirdPersonPolicy({ server: { playlists: { sd: 'first' } }, playlist: 'sd' }).reason, 'playlist');
  assert.equal(resolveThirdPersonPolicy({ server: { playlists: { sd: 'first' } }, match: 'allow', playlist: 'sd' }).reason, 'match');
  assert.equal(resolveThirdPersonPolicy({ match: 'first', playlist: 'tdm' }).mode, 'first');
  assert.equal(viewPolicyForMatch({ mode: 'zombies', thirdPerson: 'first' }).mode, 'first');
  assert.deepEqual(serverViewConfig({ enabled: false, playlists: { tdm: 'firstperson', nope: 'fly' }, match: 'allow', camera: [1, 2, 3] }), {
    enabled: false, playlists: { tdm: 'first' }, match: 'allow',
  });
});

test('a client camera position is rejected and a forced third-person claim is ignored', () => {
  const denied = { mode: 'first' };
  const forced = inspectViewClaim({ seq: 1, view: 'third', moveY: 1 }, denied);
  assert.equal(forced.reject, false);
  assert.equal(forced.view, 'first');
  assert.equal(forced.flags[0].kind, 'forced_third_person');
  const camera = inspectViewClaim({ seq: 1, camera: [9, 9, 9], view: 'third' }, { mode: 'allow' });
  assert.equal(camera.reject, true);
  assert.equal(camera.flags.some(flag => flag.kind === 'camera_position'), true);
  const flags = [];
  assert.equal(dedicatedInput({ seq: 0, view: 'third', cameraPosition: [1, 2, 3] }, { policy: denied, flags }), null);
  assert.equal(flags.some(flag => flag.kind === 'camera_position'), true);
  const kept = [];
  const input = dedicatedInput({ seq: 3, view: 'third', moveY: 1, fire: true }, { policy: denied, flags: kept });
  assert.equal(input.view, 'first');
  assert.equal(input.moveY, 1);
  assert.equal(input.camera, undefined);
  assert.equal(kept[0].kind, 'forced_third_person');
  assert.equal(dedicatedInput({ seq: 4, view: 'third' }, { policy: { mode: 'allow' } }).view, 'third');
  assert.equal(dedicatedInput({ seq: 5, origin: [0, 0, 0] }), null);
});
