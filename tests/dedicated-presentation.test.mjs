import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeaponPresentationEvents, dedicatedHudView, matchTime, weaponLabel } from '../web/game/dedicated-presentation.mjs';

const weapon = { weapon: 'm1911_zm', shots: 0, clip: 8, clipSize: 8, stock: 32, phase: 'ready' };
const player = { id: 'p1', team: 1, health: 100, maxHealth: 100, kills: 4, deaths: 2, weapon, stance: 'stand', dive: 'none' };
const snapshot = { mode: 'tdm', phase: 'active', remaining: 121, scores: [2, 4], players: [player] };

test('server weapon edges play once per change, never once per held input/render frame', () => {
  const cue = createWeaponPresentationEvents(weapon);
  assert.equal(cue.consume().fireAccepted, false);
  const fired = { ...weapon, shots: 1, clip: 7, phase: 'firing' };
  cue.observe(fired); cue.observe(fired);
  assert.equal(cue.consume().fireAccepted, true);
  assert.equal(cue.consume().fireAccepted, false);
  cue.observe({ ...fired, phase: 'reloading' });
  assert.equal(cue.consume().reloadAccepted, true);
  cue.observe({ ...fired, phase: 'reloading' });
  assert.equal(cue.consume().reloadAccepted, false);
});

test('weapon switches and respawns discard old action edges; empty reloads stay identifiable', () => {
  const cue = createWeaponPresentationEvents(weapon);
  cue.observe({ ...weapon, shots: 8, clip: 0, phase: 'reloading' });
  assert.deepEqual(cue.consume(), { fireAccepted: true, reloadAccepted: true, emptyReload: true });
  cue.observe({ ...weapon, shots: 9 }); cue.observe(weapon);
  assert.equal(cue.consume().fireAccepted, false);
  cue.observe({ ...weapon, shots: 1 }); cue.observe({ ...weapon, weapon: 'mp5k_mp', shots: 99 });
  assert.equal(cue.consume().fireAccepted, false);
});

test('HUD shows team-relative score, useful weapon name and minute clock', () => {
  const v = dedicatedHudView(snapshot, player);
  assert.equal(v.score, '4 — 2'); assert.equal(v.clock, '2:01');
  assert.equal(v.weapon, 'M1911'); assert.equal(v.healthRatio, 1); assert.equal(v.frags, null);
  assert.equal(matchTime(-10), '0:00'); assert.equal(matchTime(59.1), '1:00');
  assert.equal(weaponLabel('zombie_ak74u_zm'), 'AK74U');
});

test('Zombies health uses perk capacity, ammo warning uses the actual magazine, revive is normalized', () => {
  const v = dedicatedHudView({ ...snapshot, zombies: { round: 4, alive: 7 } }, { ...player, health: 40, maxHealth: 160, points: 2350, offhand: { frag_grenade_zm: 3 }, weapon: { ...weapon, clip: 1 }, reviveProgress: 1, reviveDuration: 2 });
  assert.equal(v.healthRatio, .25); assert.equal(v.points, '2,350'); assert.equal(v.clock, 'ROUND 4'); assert.equal(v.score, '7 ACTIVE');
  assert.equal(v.lowAmmo, true); assert.equal(v.ammoHint, 'RELOAD'); assert.equal(v.frags, '3'); assert.equal(v.revive, .5);
  assert.match(v.hint, /BEING REVIVED/);
});

test('death/interruption/results do not invent ranked rewards or show stale purchase prompts', () => {
  assert.match(dedicatedHudView(snapshot, { ...player, health: 0 }).hint, /awaiting respawn/);
  assert.match(dedicatedHudView(snapshot, player, { status: 'interrupted' }).hint, /Connection interrupted/);
  const v = dedicatedHudView({ ...snapshot, phase: 'aborted' }, { ...player, hint: 'Buy weapon' }, { result: { recorded: false } });
  assert.equal(v.title, 'MATCH INTERRUPTED'); assert.equal(v.hint, ''); assert.equal(v.over, true);
  assert.match(v.verification, /NOT ADDED TO LEADERBOARDS/);
  assert.equal(dedicatedHudView({ ...snapshot, phase: 'ended' }, player, { result: { recorded: true } }).verification, 'SERVER-VERIFIED RESULT');
});
