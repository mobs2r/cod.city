import test from 'node:test';
import assert from 'node:assert/strict';
import { capeIsZombie, capeBranchVisible, mountLoadoutCape } from '../web/loadout-cape.mjs';
import { applySkinTone } from '../web/game/skin-tone.mjs';

test('zombies never receive a cape or a skin pass', () => {
  const rig = { root: { userData: { zombie: true } } };
  assert.equal(capeIsZombie(rig), true);
  assert.equal(mountLoadoutCape({}, rig, 'crimson'), null);
  let walked = false;
  applySkinTone({ userData: { kind: 'zombie' }, traverse() { walked = true; } }, '#c89b7b');
  assert.equal(walked, false);
});

test('a hidden cape branch is not solved', () => {
  const hidden = { visible: true, parent: { visible: false, parent: null } };
  const shown = { visible: true, parent: { visible: true, parent: null } };
  assert.equal(capeBranchVisible(hidden), false);
  assert.equal(capeBranchVisible(shown), true);
  assert.equal(capeBranchVisible(null), false);
});
