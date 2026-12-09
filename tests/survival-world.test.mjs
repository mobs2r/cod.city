import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSurvivalWorld, damageIndicatorAngle, infantryClip, INFANTRY_MODELS, SHOP_CATEGORIES, BANNER_MS, SURVIVAL_BODY_CANDIDATES, resolveInfantryModels } from '../web/game/survival-world.mjs';
import { createPlaceableBox, chestPieceOffsets, placeChest } from '../web/game/mp-box.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createOffhand } from '../web/game/kino-buyables.mjs';
import { createMpAdapter, SURVIVAL_PREVIEW_STAGE, SURVIVAL_STAND_IN, survivalMapFor, chooseMpSpawn } from '../web/game/mp-adapter.mjs';
import { launchAvailability } from '../web/game/match-runtime.mjs';
import { createMatchConfig } from '../web/game/session.mjs';

// A fake actor service in the shape of kino-actors.mjs createActorService.
function fakeActors(bones = ['tag_origin', 'j_head']) {
  let next = 1; const spawned = [];
  return { spawned, async spawn({ model, origin, yaw }) {
    const h = { id: next++, model, origin: origin.slice(), yaw, poses: 0, visible: true, removed: false, skeleton: { names: bones, bind: bones.map(() => [0, 0, 0, 1, 0, 0, 0]) },
      setTransform(o, y) { h.origin = o.slice(); h.yaw = y; }, setPose() { h.poses++; }, setVisible(v) { h.visible = v; }, setRendered(v) { h.rendered = v; }, remove() { h.removed = true; },
      boneWorld(n) { return n === 'j_head' ? [h.origin[0], h.origin[1], h.origin[2] + 64] : null; } };
    spawned.push(h); return h;
  } };
}
const motion = names => ({ boneNames: ['tag_origin', 'j_head'], clips: new Map(names.map(n => [n, { name: n, speed: 200 }])), sample: () => new Float32Array(16) });

test('world.infantry.spawn returns the handle API on original multiplayer models', async () => {
  const actors = fakeActors(), w = createSurvivalWorld({ actors, motions: { player: motion(['pb_stand_alert', 'pb_combatrun_forward_loop', 'pb_death_flyback']), dog: motion(['german_shepherd_idle', 'german_shepherd_run']) }, random: () => 0 });
  const s = await w.infantry.spawn({ kind: 'soldier', classname: 'actor_enemy_so_ak47', weapon: 'ak47', origin: [1, 2, 3], yaw: 90 });
  assert.deepEqual(Object.keys(s).filter(k => typeof s[k] === 'function').sort(), ['eye', 'muzzle', 'remove', 'setAnim', 'setRendered', 'setTransform', 'setVisible']);
  assert.equal(s.model, INFANTRY_MODELS.soldier[0]); assert.equal(s.standIn, true); assert.deepEqual(s.eye(), [1, 2, 67]); assert.deepEqual(s.muzzle(), [1, 2, 67]);
  s.setTransform([10, 0, 0], 45); assert.deepEqual(actors.spawned[0].origin, [10, 0, 0]);
  s.setAnim({ move: [200, 0, 0], stance: 'stand' }); w.render(1 / 60); assert.equal(actors.spawned[0].poses, 1);
  s.setVisible(false); assert.equal(actors.spawned[0].visible, false);
  s.setRendered(false); assert.equal(actors.spawned[0].rendered, false);
  const dog = await w.infantry.spawn({ kind: 'dog', origin: [0, 0, 0] }); assert.equal(dog.model, 'german_shepherd');
  const jug = await w.infantry.spawn({ kind: 'juggernaut', origin: [0, 0, 0] }); assert.equal(jug.model, 'c_usa_cia_mp_body_armor');
  const heli = await w.infantry.spawn({ kind: 'chopper', origin: [0, 0, 500] }); assert.equal(heli.model, 'vehicle_cobra_helicopter_mp_dark');
  assert.equal(w.infantry.count, 4); s.remove(); assert.equal(w.infantry.count, 3); assert.equal(actors.spawned[0].removed, true);
  await assert.rejects(w.infantry.spawn({ kind: 'tank', origin: [0, 0, 0] }), /Unknown infantry kind/);
  await assert.rejects(w.infantry.spawn({ kind: 'soldier', origin: [0, NaN, 0] }), /origin/);
});

test('infantry clip choice: locomotion by facing, deaths, dog states', () => {
  assert.equal(infantryClip('soldier', { move: [200, 0, 0] }, 0).clip, 'pb_combatrun_forward_loop');
  assert.equal(infantryClip('soldier', { move: [300, 0, 0] }, 0).clip, 'pb_sprint');
  assert.equal(infantryClip('soldier', { stance: 'crouch' }, 0).clip, 'pb_crouch_alert');
  assert.equal(infantryClip('soldier', { death: true }, 0).clip, 'pb_death_flyback');
  assert.equal(infantryClip('soldier', { death: 'pb_death_faceplant' }, 0).clip, 'pb_death_faceplant');
  const dogs = new Set(['german_shepherd_idle', 'german_shepherd_run', 'german_shepherd_run_attack', 'german_shepherd_walk']);
  assert.equal(infantryClip('dog', {}, 0, dogs).clip, 'german_shepherd_idle');
  assert.equal(infantryClip('dog', { move: [320, 0, 0] }, 0, dogs).clip, 'german_shepherd_run');
  assert.equal(infantryClip('dog', { move: [50, 0, 0] }, 0, dogs).clip, 'german_shepherd_walk');
  assert.equal(infantryClip('dog', { melee: true }, 0, dogs).clip, 'german_shepherd_run_attack');
});

test('world.shop unlocks categories once and world.waves drive the HUD state', () => {
  let t = 0; const states = [], w = createSurvivalWorld({ actors: fakeActors(), onHud: s => states.push(s), now: () => t });
  assert.deepEqual(SHOP_CATEGORIES, ['weapon', 'equipment', 'airsupport']);
  assert.equal(w.shop.isLocked('weapon'), true); assert.equal(w.shop.unlock('weapon'), true); assert.equal(w.shop.unlock('weapon'), false); assert.equal(w.shop.isLocked('weapon'), false);
  assert.equal(w.shop.unlock('tanks'), false); assert.deepEqual(states.at(-1).unlocked, ['weapon']);
  t += 10000; w.waves.show(3, { squads: 4, specials: 1, bosses: 0 }); assert.equal(states.at(-1).wave, 3); assert.equal(states.at(-1).banner.detail, '4 squads · 1 specials');
  t += 10000; w.waves.show(3, { squads: [{}, {}], bosses: [] }); assert.equal(states.at(-1).banner.detail, '2 squads', 'list counts');
  w.waves.countdown(9.2); assert.equal(states.at(-1).countdown, 10);
  w.waves.complete(3, { kills: 20, headshots: 5, reward: 800 }); assert.deepEqual(states.at(-1).summary, { wave: 3, kills: 20, headshots: 5, reward: 800 });
  w.onEvent('intermission', { seconds: 30 }); assert.equal(states.at(-1).intermission, 30);
  w.onEvent('wave_start', { wave: 4 }); assert.equal(states.at(-1).intermission, null);
  w.onEvent('game_over', { wave: 4 }); assert.deepEqual(states.at(-1).gameOver, { wave: 4 });
});

test('armory unlocks reach the live HUD state; a wave summary and an unlock both show, summary first', () => {
  let t = 0; const w = createSurvivalWorld({ actors: fakeActors(), now: () => t });
  // The AI completes wave 1 and unlocks the weapon armory in the same frame.
  w.waves.complete(1, { kills: 12, headshots: 3, reward: 600 }); w.shop.unlock('weapon');
  assert.deepEqual(w.hud.unlocked, ['weapon'], 'sw.hud.unlocked updates in place');
  assert.equal(w.currentBanner().text, 'Wave 1 complete'); assert.equal(w.currentBanner().detail, '12 kills · 3 headshots · +$600');
  t += BANNER_MS.summary - 1; assert.equal(w.currentBanner().kind, 'summary');
  t += 1; assert.equal(w.currentBanner().text, 'Armory unlocked');
  t += BANNER_MS.unlock; assert.equal(w.currentBanner(), null);
  w.shop.unlock('equipment'); w.shop.unlock('airsupport');
  assert.deepEqual(w.hud.unlocked, ['weapon', 'equipment', 'airsupport']);
  assert.equal(w.currentBanner().text, 'Equipment armory unlocked'); t += BANNER_MS.unlock; assert.equal(w.currentBanner().text, 'Air support armory unlocked');
});

test("'ai_fire' draws a tracer; malformed shots are ignored", () => {
  const tracers = [], shots = [], w = createSurvivalWorld({ actors: fakeActors(), effects: { tracer: (a, b) => tracers.push([a, b]) }, onGunshot: shot => shots.push(shot) });
  w.onEvent('ai_fire', { actorId: 1, start: [0, 0, 60], end: [500, 0, 40], hit: false }); w.onEvent('ai_fire', { start: [0, 0], end: [1, 1, 1] });
  assert.deepEqual(tracers, [[[0, 0, 60], [500, 0, 40]]]);
  assert.equal(shots.length, 1, 'only a valid shot reaches the spatial audio path');
  assert.deepEqual(shots[0].start, [0, 0, 60]);
});

test('damage-direction indicator: angle of the source around the crosshair', () => {
  assert.equal(damageIndicatorAngle([0, 0, 0], 0, { point: [100, 0, 0] }), 0);
  assert.equal(damageIndicatorAngle([0, 0, 0], 0, { point: [0, -100, 0] }), 90, 'source on the right (yaw 0 faces +x)');
  assert.equal(damageIndicatorAngle([0, 0, 0], 0, { point: [0, 100, 0] }), -90);
  assert.equal(Math.abs(damageIndicatorAngle([0, 0, 0], 0, { point: [-100, 0, 0] })), 180);
  assert.equal(damageIndicatorAngle([0, 0, 0], 90, { direction: [0, -1, 0] }), 0, 'travelling -y from a source at +y, facing +y');
  assert.equal(damageIndicatorAngle([0, 0, 0], 0, {}), null);
});

test('world.box.place puts the original box logic at a placement with the Kino chest offsets', async context => {
  let kino; try { kino = JSON.parse(await readFile(new URL('../build/kino-map.json', import.meta.url), 'utf8')); } catch { return context.skip('build/kino-map.json is not built.'); }
  const chest = kino.chests.find(c => c.name.includes('start_chest')) ?? kino.chests[0], offsets = chestPieceOffsets(chest);
  const again = placeChest('x', chest.origin, chest.org.angles[1], offsets);
  for (const k of ['lid', 'box', 'org']) assert.ok(Math.hypot(...again[k].origin.map((n, i) => n - chest[k].origin[i])) < .01, `${k} offset round-trips`);
  const gun = { clipSize: 30, fireTime: 80, damage: 40, startRounds: 120, maxRounds: 270, raiseTime: 0, dropTime: 0, reloadTime: 1000, weaponType: 0, rigStandIn: 'x' };
  const stats = { m16_mp: gun, ak47_mp: gun, galil_mp: gun, m1911_mp: gun, frag_grenade_mp: { ...gun, weaponType: 1 } };
  const box = createPlaceableBox({ stats, offsets, equippable: () => true, random: () => .5 });
  assert.deepEqual(box.pool.sort(), ['ak47_mp', 'galil_mp', 'm16_mp', 'm1911_mp'], 'bullet weapons only');
  assert.equal(box.active, false); assert.throws(() => box.place([0, 0], 0), /origin/);
  box.place([100, 200, 0], 90); assert.equal(box.active, true); assert.equal(box.interactables.length, 1);
  const inventory = createInventory({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1] }) }); inventory.give('m1911_mp');
  const ctx = { inventory, economy: createKinoEconomy({ start: 1000 }), offhand: createOffhand(stats) };
  { const { spin, ...r } = box.interactables[0].use(ctx); assert.deepEqual(r, { bought: true, kind: 'box', cost: 950 }); assert.equal(typeof spin.final, 'string'); }
  for (let t = 0; t < 4.5; t += 1 / 60) box.step(1 / 60, ctx);
  assert.equal(box.state.phase, 'offer'); assert.equal(box.interactables[0].use(ctx).bought, true); assert.equal(inventory.weapons.length, 2);
  box.place([0, 0, 0], 0); assert.equal(box.interactables.length, 1, 'a new placement replaces the old box');
});

test('Survival adapter: stand-in stage, world members wired for the AI module', async () => {
  const a = createMpAdapter({ mode: 'survival' });
  assert.equal(a.previewStage, SURVIVAL_PREVIEW_STAGE); assert.equal(SURVIVAL_STAND_IN, 'mp_nuked'); assert.equal(a.capabilities.networked, true, 'Survival co-op (2 players) runs over the relay');
  assert.deepEqual(createMpAdapter().capabilities.playlists, ['tdm', 'ffa', 'dom', 'sd', 'hq', 'director'], 'the DiRECTOR playlist can launch');
  const src = await readFile(new URL('../web/game/mp-adapter.mjs', import.meta.url), 'utf8');
  for (const member of ['infantry: sw.infantry', 'shop: sw.shop', 'waves: sw.waves', ": damageSurvivor(amount, info)", "targetable: roleOf(localId) !== 'director'", "roleOf(r.id) !== 'director'",'place: (origin, yaw) => box.place(origin, yaw)', 'matchNet: net', 'damageRemotePlayer:', "loadAIModule(aiMode)", 'skipIntermission']) assert.ok(src.includes(member), member);
});

test('a new wave clears the intermission countdown ("WAVE 6 · 30" carried over)', () => {
  const huds = [], w = createSurvivalWorld({ actors: fakeActors(), motions: { player: motion(['pb_stand_alert']) }, onHud: h => huds.push(h) });
  w.waves.countdown(30); assert.equal(w.hud.countdown, 30);
  w.waves.show(6, { squads: 2 }); assert.equal(w.hud.countdown, null); assert.equal(huds.at(-1).countdown, null);
  w.waves.countdown(12); w.onEvent('wave_start', { wave: 7 }); assert.equal(w.hud.countdown, null);
});

test('the Cobra helicopter model faces +X, so setTransform yaw needs no offset', async context => {
  let heli;
  try { heli = JSON.parse(await readFile(new URL('../build/mp-actors.json', import.meta.url), 'utf8')).actors.vehicle_cobra_helicopter_mp_dark; }
  catch (error) { if (error?.code === 'ENOENT') return context.skip('build/mp-actors.json is not in this checkout.'); throw error; }
  const flash = heli.bind[heli.bones.indexOf('tag_flash')], body = heli.hitBoxes.find(Boolean);
  assert.ok(flash[4] > 150, 'the chin gun (tag_flash) is at the nose, +X');
  assert.ok(body.mins[0] < -300 && body.maxs[0] < 250, 'the tail boom runs toward -X');
});

test('every listed Survival map resolves a present, decodable soldier, juggernaut and dog body', async () => {
  const mp = JSON.parse(await readFile(new URL('../build/native-mp-status.json', import.meta.url), 'utf8'));
  for (const [mapId, r] of Object.entries(mp.maps)) {
    if (!r.survival?.ready) continue;
    for (const kind of ['soldier', 'juggernaut', 'dog']) assert.ok(r.survival[kind] && SURVIVAL_BODY_CANDIDATES[kind].includes(r.survival[kind]), `${mapId} ${kind}: ${r.survival[kind]}`);
    assert.equal(r.survival.spawnsLanding, r.survival.spawns >= r.survival.spawnsLanding ? r.survival.spawnsLanding : -1);
  }
  // Fallback chain: the first candidate the map carries wins; juggernauts fall back to the soldier body.
  const have = new Set(['c_usa_ciawin_mp_body_standard', 'german_shepherd_black']);
  const { models, missing } = resolveInfantryModels(n => have.has(n));
  assert.deepEqual([...models.soldier], ['c_usa_ciawin_mp_body_standard']); assert.deepEqual([...models.juggernaut], ['c_usa_ciawin_mp_body_standard']);
  assert.deepEqual([...models.dog], ['german_shepherd_black']); assert.deepEqual(missing, ['chopper']);
  const w = createSurvivalWorld({ actors: fakeActors(), motions: { player: motion(['pb_stand_alert']) }, models });
  await assert.rejects(w.infantry.spawn({ kind: 'chopper', origin: [0, 0, 0] }), /no decodable chopper body/);
});

test('spawn choice skips spawns whose hull does not land, then falls back to the respawn list', () => {
  const s = (x, ok) => ({ origin: [x, 0, 0], ok });
  const spawns = { tdm: { start: [[s(1, false), s(2, false)], [s(3, false)]], respawn: [s(4, false), s(5, true)] }, ffa: { respawn: [s(6, true)] } };
  assert.equal(chooseMpSpawn(spawns, { team: 0, lands: p => p.ok, random: () => 0 }).origin[0], 5);
  assert.throws(() => chooseMpSpawn({ tdm: { start: [[s(1, false)]], respawn: [s(2, false)] }, ffa: { respawn: [] } }, { lands: p => p.ok }), /land on its loaded collision/);
  assert.equal(chooseMpSpawn(spawns, { team: 0, random: () => 0 }).origin[0], 1, 'without a check the original start spawn is used');
});

test('Survival runs on any verified multiplayer map id (Summit, Array, Launch), Nuketown otherwise', async () => {
  assert.equal(survivalMapFor('mp_mountain'), 'mp_mountain'); assert.equal(survivalMapFor('mp_array'), 'mp_array'); assert.equal(survivalMapFor('mp_cosmodrome'), 'mp_cosmodrome');
  assert.equal(survivalMapFor('summit'), 'mp_mountain', 'slugs resolve too');
  assert.equal(survivalMapFor('mp_underground'), SURVIVAL_STAND_IN); assert.equal(survivalMapFor(undefined), SURVIVAL_STAND_IN);
  const registry = JSON.parse(await readFile(new URL('../build/playable-slices.json', import.meta.url), 'utf8'));
  const mp = JSON.parse(await readFile(new URL('../build/native-mp-status.json', import.meta.url), 'utf8'));
  const adapter = createMpAdapter({ mode: 'survival' });
  // Only maps whose verified Survival readiness holds are listed (bodies + landing spawns).
  const listed = registry.slices.filter(s => s.mode === 'survival' && s.standIn).map(s => s.mapId);
  assert.deepEqual(listed.sort(), Object.entries(mp.maps).filter(([, r]) => r.survival?.ready).map(([m]) => m).sort());
  assert.ok(listed.includes('mp_nuked') && listed.includes('mp_cosmodrome'));
  for (const [mapId, r] of Object.entries(mp.maps)) if (!r.survival?.ready) assert.ok(!listed.includes(mapId) && r.survival.reason, `${mapId} stays unlisted with a reason (${r.survival?.reason})`);
  for (const mapId of listed) {
    const slice = registry.slices.find(s => s.mode === 'survival' && s.mapId === mapId);
    assert.ok(slice?.standIn && slice.readiness.gameplayReady === false, `${mapId} is registered as a Survival stand-in`);
    const config = createMatchConfig({ mode: 'survival', mapId, source: 'SC7E52', players: 1 });
    const a = launchAvailability(config, { slices: registry.slices, adapter, preview: true });
    assert.equal(a.available, true, `${mapId} launches as a Survival preview (${a.missing.join(', ')})`); assert.equal(a.preview, true);
    assert.equal(launchAvailability(config, { slices: registry.slices, adapter, preview: false }).available, false, 'never without the preview unlock');
  }
});
