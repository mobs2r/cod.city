import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAYLISTS, MultiplayerRules, createMatchConfig } from '../web/game/session.mjs';
import { normalizeProfile } from '../web/profile.mjs';
import { launchAvailability, launchMatch } from '../web/game/match-runtime.mjs';
import { readFile } from 'node:fs/promises';

const profile = normalizeProfile({ name: 'Test', xp: 4500, classes: [{ name: 'Wonder', primary: 'thundergun_zm', secondary: 'ray_gun_zm' }] });
const players = () => [{ id: 'a', team: 0, loadout: profile.classes[0] }, { id: 'b', team: 1, loadout: profile.classes[0] }, { id: 'c', team: 0, loadout: profile.classes[0] }];
const config = mode => createMatchConfig({ mode, mapId: mode === 'zombies' ? 'zombie_theater' : 'mp_nuked', source: 'SC7E52', profile });

// The six original playlists, Headquarters (bot matches) and DiRECTOR, requested later as its own mode
// (one player directs enemies and traps; matchmaking playlist "director").
test('only the requested Multiplayer playlists are selectable', () => {
  assert.deepEqual(PLAYLISTS.map(entry => entry.id), ['tdm', 'ffa', 'dom', 'ctf', 'sd', 'hq', 'infected', 'director']);
  assert.equal(PLAYLISTS.find(p => p.id === 'director').teams, false);
  assert.throws(() => new MultiplayerRules('hardpoint', players()));
  assert.throws(() => new MultiplayerRules('tdm', [{ id: 'a', team: 0 }, { id: 'a', team: 1 }]));
  assert.throws(() => new MultiplayerRules('tdm', [{ id: 'a', team: 0 }, { id: 'b', team: 0 }]));
});

test('shared class becomes an independent MP/Campaign snapshot, never a Zombies/Survival loadout', () => {
  for (const mode of ['multiplayer', 'coop']) {
    const match = config(mode);
    assert.equal(match.player.loadout.primary, 'thundergun_zm');
    match.player.loadout.primary = 'm1911_zm';
    assert.equal(profile.classes[0].primary, 'thundergun_zm');
  }
  for (const mode of ['zombies', 'survival']) {
    assert.equal(config(mode).player.loadout, null);
    assert.equal(config(mode).progressionWeapons, true);
  }
  assert.throws(() => createMatchConfig({ ...config('multiplayer'), playlist: 'fake', profile }));
  assert.throws(() => createMatchConfig({ ...config('zombies'), players: 9, profile }));
  assert.throws(() => createMatchConfig({ ...config('zombies'), mapId: '../fake', profile }));
});

test('TDM scores only enemies; FFA scores individuals and ends at the limit', () => {
  const team = new MultiplayerRules('tdm', players());
  assert.equal(team.kill('a', 'c'), false);
  for (let index = 0; index < 75; index++) { assert.equal(team.kill('a', 'b'), true); team.respawn('b'); }
  assert.deepEqual(team.scores, [75, 0]); assert.equal(team.phase, 'ended'); assert.equal(team.winner, 0);
  const ffa = new MultiplayerRules('ffa', players());
  for (let index = 0; index < 30; index++) { assert.equal(ffa.kill('a', 'b'), true); ffa.respawn('b'); }
  assert.equal(ffa.winner, 'a'); assert.equal(ffa.phase, 'ended');
  assert.equal(ffa.kill('a', 'c'), false);
});

test('Infected converts killed survivors, strips firearms, uses zombie presentation and never alters saved classes', () => {
  const match = new MultiplayerRules('infected', players(), { initialInfected: 'b' });
  assert.equal(match.player('b').infected, true);
  assert.equal(match.canAttack('b', 'bullet'), false);
  assert.equal(match.canAttack('b', 'melee'), true);
  assert.equal(match.kill('b', 'a', 'bullet'), false);
  assert.equal(match.kill('b', 'a', 'melee'), true);
  assert.deepEqual(match.player('a').equipment, { meleeOnly: true, primary: null, secondary: null, grenades: 0, appearance: 'source-zombie', voice: 'source-zombie' });
  assert.equal(match.player('a').alive, true);
  assert.equal(match.kill('a', 'b', 'melee'), false);
  assert.equal(match.kill('a', 'c', 'melee'), true);
  assert.equal(match.phase, 'ended'); assert.equal(match.winner, 'infected');
  assert.equal(profile.classes[0].primary, 'thundergun_zm');
  const timed = new MultiplayerRules('infected', players());
  for (let index = 0; index < 5; index++) timed.tick(60);
  assert.equal(timed.winner, 'survivors');
  assert.throws(() => timed.tick(-1));
});

test('Domination ticks held objectives; CTF requires your own flag at home and drops carried flags on death', () => {
  const dom = new MultiplayerRules('dom', players());
  assert.equal(dom.capturePoint('D', 'a'), false);
  assert.equal(dom.capturePoint('A', 'a'), true); dom.capturePoint('B', 'a'); dom.capturePoint('C', 'b');
  dom.tick(4.9); assert.deepEqual(dom.scores, [0, 0]);
  dom.tick(.1); assert.deepEqual(dom.scores, [2, 1]);
  dom.capturePoint('C', 'a');
  for (let index = 0; index < 6; index++) dom.tick(60);
  assert.equal(dom.phase, 'ended'); assert.equal(dom.winner, 0);
  const ctf = new MultiplayerRules('ctf', players());
  ctf.takeFlag(1, 'a'); ctf.takeFlag(0, 'b');
  assert.equal(ctf.captureFlag('a'), false);
  ctf.kill('a', 'b'); assert.equal(ctf.flags[0].home, false); assert.equal(ctf.flags[0].carrier, null);
  ctf.takeFlag(0, 'a'); assert.equal(ctf.captureFlag('a'), true);
  for (let index = 0; index < 2; index++) { ctf.takeFlag(1, 'a'); ctf.captureFlag('a'); }
  assert.equal(ctf.winner, 0); assert.equal(ctf.phase, 'ended');
});

test('Search N’ Destroy blocks respawn, handles planted bombs after attacker deaths, defuse and round reset', () => {
  const sd = new MultiplayerRules('sd', players());
  assert.equal(sd.plantBomb('b', 'A'), false); assert.equal(sd.plantBomb('a', 'A'), true);
  sd.kill('b', 'a'); sd.kill('b', 'c');
  assert.equal(sd.phase, 'active'); assert.equal(sd.respawn('a'), false);
  sd.tick(45); assert.equal(sd.phase, 'round-ended'); assert.equal(sd.winner, 0);
  assert.equal(sd.nextRound(), true); assert.equal(sd.attackers, 1); assert.equal(sd.player('a').alive, true);
  sd.plantBomb('b', 'B'); assert.equal(sd.defuseBomb('a'), true); assert.equal(sd.scores[0], 2);
  sd.nextRound(); sd.tick(60); sd.tick(60); assert.equal(sd.winner, 1);
  sd.nextRound(); sd.tick(60); sd.tick(60); assert.equal(sd.winner, 0);
  sd.nextRound(); sd.plantBomb('a', 'A'); sd.kill('a', 'b');
  assert.equal(sd.phase, 'ended'); assert.equal(sd.winner, 0);
  assert.equal(sd.nextRound(), false);
});

test('constructor/asset readiness can never launch a match or execute the old procedural game', async () => {
  const match = config('zombies');
  const slices = [{ mode: 'zombies', mapId: 'zombie_theater', discId: 'SC7E52', readiness: { gameplayReady: false }, trace: { status: 'entry-returned' } }];
  assert.equal(launchAvailability(match, { slices }).available, false);
  await assert.rejects(launchMatch(match, { slices }), /not available/);
  let initialized = false;
  const adapter = { capabilities: { originalWorldRendered: true }, initialize() { initialized = true; }, step() {}, render() {}, dispose() {} };
  await assert.rejects(launchMatch(match, { slices, adapter }), /not available/);
  assert.equal(initialized, false);
  const readySlice={...slices[0],readiness:{gameplayReady:true}},worldAdapter={...adapter,capabilities:Object.fromEntries(['originalWorldRendered','materialsBound','animatedViewmodel','playerCollision','combatLoop','originalActorsRendered'].map(k=>[k,true]))};
  assert.ok(launchAvailability(match,{slices:[readySlice],adapter:worldAdapter}).missing.includes('movementRuntime'));
  const app = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /launchAssetInspection|bootPlayableSlice|launchPrototype|slice\/trace|CONSTRUCTOR TEST/);
  assert.match(app, /launchMatch\(matchConfig\(mode\)/);
});
