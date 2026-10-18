import { test } from 'node:test';
import assert from 'node:assert/strict';
import { killerCard, playercardMarkup } from '../web/game/killcam.mjs';

test('killcam markup reuses the playercard and emblem renderer', () => {
  const card = killerCard({ name: 'Mason', clan: 'iLL', seed: 3 });
  const html = playercardMarkup(card, { prefix: 'killcam' });
  assert.match(html, /class="custom-playercard"/);
  assert.match(html, /class="playercard-emblem"/);
  assert.match(html, /<svg/);
  assert.match(html, /Mason/);
  assert.match(html, /\[iLL\]/);
  assert.doesNotMatch(html, /<script/);
});
