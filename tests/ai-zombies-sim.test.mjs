import assert from 'node:assert/strict';
import { createAI } from '../web/game/ai/zombies-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { createBarriers } from '../web/game/kino-barriers.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';

// Headless Kino round loop: the real path graph, blockers, zones, motion pack
// and kino-barriers; a stand-in player in the foyer (no native traces).
const zombieNames = ['build/kino-paths.json', 'build/kino-map.json', 'build/ai-kino-sources.json', 'build/ai-kino-blockers.json', 'build/ai-zombie-motion.json'];
const zombieRaw = await Promise.all(zombieNames.map(p => readLocal(new URL('../' + p, import.meta.url))));
const bin = await readLocal(new URL('../build/ai-zombie-motion.bin', import.meta.url));
const zombieReady = zombieRaw.every(Boolean) && bin;
const [paths, map, sources, blockers, motionJson] = zombieReady ? zombieRaw.map(raw => JSON.parse(raw)) : [];
const motion = zombieReady ? createMotionLibrary(motionJson, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length)) : null;
const test = testsUnless(zombieReady, 'Kino zombie packs are not in this checkout.');

function makeWorld({ selfRevive = true } = {}) {
  let seed = 7; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const barriers = createBarriers({ windows: map.windows, random });
  const foyer = sources.zones.foyer_zone.volumes[0], c = [(foyer.mins[0] + foyer.maxs[0]) / 2, (foyer.mins[1] + foyer.maxs[1]) / 2, foyer.mins[2]];
  const node = paths.nodes.map((n, i) => ({ i, d: Math.hypot(n.origin[0] - c[0], n.origin[1] - c[1]) + Math.abs(n.origin[2] - c[2]) * 3 })).sort((a, b) => a.d - b.d)[0];
  const s = { position: paths.nodes[node.i].origin.slice(), health: 100, hits: 0, points: 0, downs: 0, events: [] }, listeners = {};
  const world = { paths, map, random, aiData: { sources, blockers, motion },
    barriers: { windows: barriers.windows, tear: (i, n) => barriers.tear(i, n) }, zoneFlags: () => new Set(), power: { on: false },
    player: { state: () => ({ position: s.position, eyeHeight: 60, health: s.health, maxHealth: 100, downed: false }),
      damage(amount) { s.hits++; s.health = Math.max(0, s.health - amount); const downed = s.health <= 0; if (downed) { s.downs++; (listeners.player_downed ?? []).forEach(f => f({ selfRevive })); s.health = 100; } return { health: s.health, downed }; } },
    economy: { add: p => { s.points += p; } }, emit: (e, d) => s.events.push([e, d?.round]), on: (e, f) => { (listeners[e] ??= []).push(f); } };
  return { world, barriers, s };
}

test('dedicated co-op scales rounds and remote damage points advance the shared drop threshold', async () => {
  const { world, s } = makeWorld(); world.awardPoints = () => {};
  world.players = () => [{ id: 'remote', position: s.position.slice(), downed: false }];
  const ai = await createAI(world, { startDelay: 0, players: 2 });
  ai.step(1 / 60);
  assert.equal(ai.state.powerups.scoreToDrop, 1000 + (sources.zombieVars.zombie_powerup_drop_increment ?? 2000));
  const before = ai.state.scoreTotal;
  const id = ai.spawnActor({ type: 'zombie', origin: s.position.map((n, i) => n + (i === 0 ? 300 : 0)) });
  const hit = ai.damageActor(id, { amount: 10000, playerId: 'remote', hitLocation: 'head', mod: 'MOD_PISTOL_BULLET' });
  assert.ok(hit.points > 0); assert.equal(ai.state.scoreTotal, before + hit.points);
  const solo = await createAI(makeWorld().world, { startDelay: 0 }); solo.step(1 / 60);
  assert.ok(ai.state.total > solo.state.total, 'co-op must not use solo wave population');
  ai.dispose(); solo.dispose();
});

test('zombies spawn, tear boards, climb in, hit the player, die and rounds advance', async () => {
  const { world, barriers, s } = makeWorld();
  const ai = await createAI(world, { startDelay: 1 });
  const seen = new Set(); let torn = 0;
  for (let i = 0; i < 60 * 120; i++) {
    barriers.step(1 / 60, {}); ai.step(1 / 60); ai.render(1 / 60);
    for (const a of ai.state.actors) seen.add(a.state);
    torn = Math.max(torn, barriers.state.destroyed);
    if (i % 120 === 0 && i > 60 * 40) for (const a of ai.state.actors) if (a.state === 'chase' || a.state === 'melee') ai.damageActor(a.id, { amount: 10000, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET' });
  }
  for (const state of ['to_window', 'tear', 'traverse', 'chase', 'melee', 'dead']) assert.ok(seen.has(state), `saw ${state}`);
  assert.ok(torn >= 6, `boards torn ${torn}`);
  assert.ok(s.hits >= 1, 'player was hit');
  assert.deepEqual(s.events.slice(0, 1), [['round_start', 1]]);
  assert.ok(s.events.some(e => e[0] === 'round_end' && e[1] === 1));
  assert.ok(s.events.some(e => e[0] === 'round_start' && e[1] === 2));
  assert.ok(s.points >= 6 * 100, `points ${s.points}`);
});

test('a dog round spawns hellhounds that attack, drops Max Ammo on the last one and returns to zombies', async () => {
  const dogJson = await json('build/ai-dog-motion.json'), dogBin = await readFile(new URL('../build/ai-dog-motion.bin', import.meta.url));
  const dogMotion = createMotionLibrary(dogJson, dogBin.buffer.slice(dogBin.byteOffset, dogBin.byteOffset + dogBin.length));
  const { world, barriers, s } = makeWorld();
  world.aiData = { ...world.aiData, dogMotion };
  const ai = await createAI(world, { startDelay: .5, firstDogRound: 1 });
  let maxDogs = 0, dogHealth = 0, sawDrop = false;
  for (let i = 0; i < 60 * 90; i++) {
    barriers.step(1 / 60, {}); ai.step(1 / 60);
    const st = ai.state, dogs = st.actors.filter(a => a.state !== 'dead' && a.state !== 'dog_spawn');
    maxDogs = Math.max(maxDogs, st.actors.filter(a => a.state !== 'dead').length);
    if (st.round === 1) dogHealth = Math.max(dogHealth, st.health);
    if (st.powerups.active.some(p => p.name === 'full_ammo')) sawDrop = true;
    if (i % 60 === 0) for (const d of dogs) if (s.hits >= 2 || st.round > 1) ai.damageActor(d.id, { amount: 1e6, hitLocation: 'torso_upper', mod: 'MOD_RIFLE_BULLET' });
    if (st.round >= 2 && st.phase === 'spawning') break;
  }
  assert.equal(dogHealth, 1600, 'dog_health 400 x scr_dog_health_walk_multiplier 4');
  assert.ok(maxDogs <= 2, `at most 2 dogs alive (${maxDogs})`);
  assert.ok(s.hits >= 1, 'a dog bit the player');
  assert.ok(sawDrop, 'the last dog dropped Max Ammo');
  assert.ok(s.events.some(e => e[0] === 'round_end' && e[1] === 1));
  assert.ok(s.events.some(e => e[0] === 'round_start' && e[1] === 2), 'zombie round 2 followed');
});

test('after power and the curtains, quads come off the roof, attack and burst into gas on a bullet kill', async () => {
  const qJson = await json('build/ai-quad-motion.json'), qBin = await readFile(new URL('../build/ai-quad-motion.bin', import.meta.url));
  const quadMotion = createMotionLibrary(qJson, qBin.buffer.slice(qBin.byteOffset, qBin.byteOffset + qBin.length));
  const { world, barriers, s } = makeWorld();
  world.aiData = { ...world.aiData, quadMotion }; world.power = { on: true };
  const events = []; const emit = world.emit; world.emit = (e, d) => { events.push(e); emit(e, d); };
  const ai = await createAI(world, { startDelay: 1, dogRounds: false });
  const quadStates = new Set(); let curtains = false, killedQuad = false;
  for (let i = 0; i < 60 * 300 && !killedQuad; i++) {
    barriers.step(1 / 60, {}); ai.step(1 / 60);
    const st = ai.state; curtains ||= st.curtainsDone;
    for (const a of st.actors) if (a.kind === 'quad') quadStates.add(a.state);
    // Shoot zombies near the player; a quad that reached the player dies to a bullet.
    if (i % 60 === 0) for (const a of st.actors) if (a.state !== 'dead' && Math.hypot(a.pos[0] - s.position[0], a.pos[1] - s.position[1]) < 300 && (a.kind !== 'quad' || s.hits >= 1)) { const r = ai.damageActor(a.id, { amount: 1e6, hitLocation: 'torso_upper', mod: 'MOD_RIFLE_BULLET' }); if (r.killed && a.kind === 'quad') killedQuad = true; }
  }
  assert.ok(curtains, 'curtains_done after power');
  assert.ok(quadStates.has('traverse') && quadStates.has('chase'), [...quadStates].join());
  assert.ok(killedQuad, 'a quad was killed');
  assert.ok(events.includes('quad_explode'));
});

test('gibs follow zombie_gib_on_damage and blasts make crawlers that crawl, bite and bleed out', async () => {
  const { world, s } = makeWorld();
  const gibs = []; const emit = world.emit; world.emit = (e, d) => { if (e === 'zombie_gib') gibs.push(d.ref); emit(e, d); };
  const ai = await createAI(world, { startDelay: 999 });
  const spawn = dx => ai.spawnActor({ origin: s.position.map((v, i) => i === 0 ? v + dx : v), health: 1000 });
  // M1911 bullets never gib; a big rifle hit on an arm does.
  const a = spawn(400); ai.damageActor(a, { amount: 500, hitLocation: 'right_arm_upper', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' }); assert.deepEqual(gibs, []);
  ai.damageActor(a, { amount: 300, hitLocation: 'left_arm_lower', mod: 'MOD_RIFLE_BULLET', weapon: 'ak74u_zm' }); assert.deepEqual(gibs, ['left_arm']);
  // A grenade near the legs of a live zombie can make a crawler.
  let crawler = null;
  for (let i = 0; i < 40 && !crawler; i++) {
    const id = spawn(300 + i); ai.damageActor(id, { amount: 300, hitLocation: 'none', mod: 'MOD_GRENADE_SPLASH', weapon: 'frag_grenade_zm', point: [s.position[0] + 300 + i, s.position[1], s.position[2] + 10] });
    const z = ai.state.actors.find(x => x.id === id); if (z.cycle === 'crawl') crawler = id;
  }
  assert.ok(crawler, 'a crawler from a blast');
  assert.ok(/crawl|walk_on_hands/.test(ai.state.actors.find(x => x.id === crawler).anim));
  let hit = false; for (let i = 0; i < 60 * 70; i++) { ai.step(1 / 60); if (s.hits) hit = true; if (ai.state.actors.find(x => x.id === crawler)?.state === 'dead') break; }
  assert.ok(hit, 'the crawler reached and hit the player');
  assert.equal(ai.state.actors.find(x => x.id === crawler)?.state ?? 'dead', 'dead', 'crawlers bleed out within 50 s');
});

test('damage and kill points, and a down without Quick Revive ends the game', async () => {
  const { world, s } = makeWorld({ selfRevive: false });
  const ai = await createAI(world, { startDelay: 0 });
  const id = ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 0 ? v + 300 : v) });
  assert.deepEqual(ai.damageActor(id, { amount: 20, hitLocation: 'torso_upper', mod: 'MOD_PISTOL_BULLET' }), { accepted: true, killed: false, points: 10 });
  assert.deepEqual(ai.damageActor(id, { amount: 1000, hitLocation: 'neck', mod: 'MOD_PISTOL_BULLET' }), { accepted: true, killed: true, points: 70 });
  assert.equal(s.points, 80);
  world.player.damage(100); ai.onPlayerDowned();
  assert.ok(s.events.some(e => e[0] === 'game_over'));
});

test('game over (solo, no Quick Revive) is emitted once and stops the simulation', async () => {
  const { world, s } = makeWorld({ selfRevive: false });
  const ai = await createAI(world, { startDelay: 0 });
  const id = ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 0 ? v + 300 : v) });
  for (let i = 0; i < 30; i++) ai.step(1 / 60);
  world.player.damage(100); ai.onPlayerDowned(); ai.onPlayerDowned(); world.player.damage(100);
  assert.equal(s.events.filter(e => e[0] === 'game_over').length, 1);
  assert.equal(ai.state.phase, 'over');
  const before = JSON.stringify(ai.state.actors.map(a => [a.pos, a.state])), hits = s.hits, spawned = ai.state.spawned, events = s.events.length;
  for (let i = 0; i < 60 * 20; i++) ai.step(1 / 60);
  assert.equal(JSON.stringify(ai.state.actors.map(a => [a.pos, a.state])), before, 'nobody moves');
  assert.equal(s.hits, hits, 'no attacks'); assert.equal(ai.state.spawned, spawned, 'no spawns'); assert.equal(s.events.length, events, 'no round events');
  assert.deepEqual(ai.damageActor(id, { amount: 1000, mod: 'MOD_PISTOL_BULLET' }), { killed: false, points: 0 });
  // Restart: dispose, then a fresh instance starts clean.
  ai.dispose(); assert.equal(ai.state.actors.length, 0);
  const again = await createAI(makeWorld().world, { startDelay: 0 });
  assert.equal(again.state.phase === 'over', false); assert.equal(again.state.actors.length, 0);
});

test('zombies never share a spot: coincident and crowding zombies separate', async () => {
  const { world, s } = makeWorld();
  const ai = await createAI(world, { startDelay: 1e9 });
  const at = s.position.map((v, i) => i === 0 ? v + 200 : v);
  for (let i = 0; i < 6; i++) ai.spawnActor({ type: 'zombie', origin: at.slice() });
  let minSeen = Infinity;
  for (let i = 0; i < 60 * 6; i++) {
    ai.step(1 / 60);
    if (i < 60) continue;
    const live = ai.state.actors.filter(a => a.state !== 'dead');
    for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) if (Math.abs(live[a].pos[2] - live[b].pos[2]) < 48) minSeen = Math.min(minSeen, Math.hypot(live[a].pos[0] - live[b].pos[0], live[a].pos[1] - live[b].pos[1]));
  }
  assert.ok(minSeen >= 18, `closest pair ${minSeen.toFixed(1)}`);
});

test('DiRECTOR on Kino: zombies ignore the director and go for the other player', async () => {
  const { world, s } = makeWorld();
  const remote = { id: 'p2', position: s.position.map((v, i) => i === 0 ? v + 250 : v), role: 'player' }, hits = [];
  const base = world.player.state;
  world.player.state = () => ({ ...base(), role: 'director', targetable: false });
  world.players = () => [remote];
  world.damageRemotePlayer = id => hits.push(id);
  const ai = await createAI(world, { startDelay: 1e9 });
  ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 1 ? v + 40 : v), cycle: 'run' });
  for (let i = 0; i < 60 * 15; i++) ai.step(1 / 60);
  assert.equal(s.hits, 0, 'the director was never hit');
  assert.ok(hits.length > 0 && hits.every(h => h === 'p2'));
});

test('dedicated/co-op zones follow remote survivors even when there is no local host player', async () => {
  const { world } = makeWorld();
  const zone = sources.zones.dining_zone.volumes[0];
  const position = zone.mins.map((n, i) => (n + zone.maxs[i]) / 2);
  world.player.state = () => null;
  world.players = () => [{ id: 'server-survivor', position, downed: false }];
  world.zoneFlags = () => new Set(sources.zoneAdjacency.map(a => a.flag));
  const ai = await createAI(world, { startDelay: 999 });
  try {
    ai.step(1 / 60);
    assert.ok(ai.state.zones.includes('dining_zone'), 'the remote survivor activates dining spawners');
    assert.equal(ai.players[0].id, 'server-survivor');
  } finally { ai.dispose(); }
});

test('barriers: a chasing zombie outside never walks through a boarded window; it tears in', async () => {
  const { world, barriers, s } = makeWorld();
  const ai = await createAI(world, { startDelay: 1e9 });
  // The foyer windows' exterior side (the mantle's begin node), 60 units further out.
  const w = sources.windows.map(x => ({ x, d: Math.hypot(paths.nodes[x.mantle.begin].origin[0] - s.position[0], paths.nodes[x.mantle.begin].origin[1] - s.position[1]) })).sort((a, b) => a.d - b.d)[0].x;
  const o = paths.nodes[w.mantle.begin].origin;
  const id = ai.spawnActor({ type: 'zombie', origin: o.slice(), behavior: 'chase', cycle: 'run' });
  const states = []; let boardsLeftWhenInside = null;
  for (let i = 0; i < 60 * 60; i++) {
    barriers.step(1 / 60, {}); ai.step(1 / 60);
    const z = ai.state.actors.find(a => a.id === id); if (!z) break;
    if (states.at(-1) !== z.state) states.push(z.state);
    if (z.state === 'mantle_in' && boardsLeftWhenInside === null) boardsLeftWhenInside = barriers.windows[w.index].chunks.filter(c => c.state === 'repaired').length;
    if (z.state === 'melee') break;
  }
  assert.ok(states.includes('tear'), states.join(' > '));
  assert.ok(states.indexOf('tear') < states.lastIndexOf('melee') || !states.includes('melee'), states.join(' > '));
  assert.equal(boardsLeftWhenInside, 0, 'climbed in only after every board was gone');
});

test('a downed player (solo Quick Revive) who crawls away: zombies leave for the POI, then track the new spot', async () => {
  const { world, s } = makeWorld({ selfRevive: true });
  const ai = await createAI(world, { startDelay: 1e9 });
  const id = ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 0 ? v + 120 : v), cycle: 'run' });
  for (let i = 0; i < 60; i++) ai.step(1 / 60);
  world.player.damage(100); ai.onPlayerDowned();
  assert.equal(ai.state.held, true);
  // Crawl 150 units while the zombies are drawn off.
  const crawlTo = s.position.map((v, i) => i === 1 ? v + 150 : v); s.position = crawlTo;
  for (let i = 0; i < 60 * 9; i++) ai.step(1 / 60);
  const during = ai.state.actors.find(a => a.id === id), dDuring = Math.hypot(during.pos[0] - crawlTo[0], during.pos[1] - crawlTo[1]);
  for (let i = 0; i < 60 * 8; i++) ai.step(1 / 60);
  assert.equal(ai.state.held, false);
  const after = ai.state.actors.find(a => a.id === id), dAfter = Math.hypot(after.pos[0] - crawlTo[0], after.pos[1] - crawlTo[1]);
  assert.ok(dAfter < dDuring - 100 || dAfter < 80, `held off at ${Math.round(dDuring)}, then closed to ${Math.round(dAfter)}`);
});

test('electric traps (zombie_trap_death): touched zombies die within 1.25 s with no points, walkers outside unharmed', async () => {
  const { world, s } = makeWorld();
  let active = false; const trapAt = s.position.map((v, i) => i === 0 ? v + 200 : v);
  world.traps = { active: () => active ? [{ type: 'electric', containsPoint: p => Math.hypot(p[0] - trapAt[0], p[1] - trapAt[1]) < 120 }] : [] };
  const ai = await createAI(world, { startDelay: 1e9 });
  const inTrap = [0, 1, 2, 3, 4, 5].map(k => ai.spawnActor({ type: 'zombie', origin: trapAt.map((v, i) => i === 1 ? v + (k - 2.5) * 15 : v), cycle: 'walk' }));
  const outside = ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 0 ? v - 400 : v), cycle: 'walk' });
  for (let i = 0; i < 30; i++) ai.step(1 / 60);
  const points = s.points; active = true;
  for (let i = 0; i < 80; i++) ai.step(1 / 60);
  assert.ok(inTrap.every(id => ai.state.actors.find(a => a.id === id)?.state === 'dead'), 'all dead within 1.25 s');
  assert.equal(s.points, points, 'trap kills give no points');
  assert.notEqual(ai.state.actors.find(a => a.id === outside)?.state, 'dead');
  assert.ok(s.events.some(e => e[0] === 'trap_kill'));
});

test('cymbal monkey: zombies within 1536 go to its attractor spots, never melee meanwhile, and take the player again after it explodes', async () => {
  const { world, s } = makeWorld();
  const ai = await createAI(world, { startDelay: 1e9 });
  const ids = [0, 1, 2, 3].map(k => ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 1 ? v + 60 + k * 30 : v), cycle: 'run' }));
  // Across the foyer (open floor, where the trap test's zombies walk).
  const monkey = s.position.map((v, i) => i === 0 ? v + 350 : v);
  ai.monkeyLanded({ id: 1, origin: monkey });
  const hits = s.hits; for (let i = 0; i < 60 * 15; i++) ai.step(1 / 60);
  assert.equal(s.hits, hits, 'no melee while lured');
  const near = ids.map(id => ai.state.actors.find(a => a.id === id)).filter(a => Math.hypot(a.pos[0] - monkey[0], a.pos[1] - monkey[1]) < 220).length;
  assert.ok(near >= 3, `zombies at the monkey: ${near}`);
  assert.equal(ai.pois[0].held, 4);
  ai.monkeyExploded({ id: 1 }); assert.equal(ai.pois.length, 0);
  for (let i = 0; i < 60 * 8; i++) ai.step(1 / 60);
  assert.ok(s.hits > hits, 'back on the player after the blast');
});

test('teleporter: both POIs while teleporting (poi2 only within 256), and teleport_nuke kills within 300 of the pad', async () => {
  const { world, s } = makeWorld();
  const ai = await createAI(world, { startDelay: 1e9 });
  const pad = s.position.map((v, i) => i === 0 ? v + 600 : v);
  const close = ai.spawnActor({ type: 'zombie', origin: pad.map((v, i) => i === 1 ? v + 120 : v) });
  const far = ai.spawnActor({ type: 'zombie', origin: s.position.map((v, i) => i === 0 ? v - 300 : v) });
  ai.setTeleporting(true, { pad });
  assert.equal(ai.pois.filter(q => q.kind === 'teleporter').length, 2);
  for (let i = 0; i < 60; i++) ai.step(1 / 60);
  assert.equal(ai.state.actors.find(a => a.id === close).state, 'dead');
  assert.notEqual(ai.state.actors.find(a => a.id === far).state, 'dead');
  ai.setTeleporting(false); assert.equal(ai.pois.length, 0);
});

test('co-op: counts scale with players, zombies take the closest valid player, downed players are skipped, points go to the killer, all-down ends the game', async () => {
  const { world, s } = makeWorld();
  const p2 = { id: 'p2', position: s.position.map((v, i) => i === 0 ? v + 600 : v), role: 'player', downed: false }, hits = {}, points = {};
  world.players = () => [p2]; world.damageRemotePlayer = id => { hits[id] = (hits[id] ?? 0) + 1; }; world.awardPoints = (id, n) => { points[id] = (points[id] ?? 0) + n; };
  const ai = await createAI(world, { startDelay: .1 });
  for (let i = 0; i < 30; i++) ai.step(1 / 60);
  assert.equal(ai.state.total, 7, 'round 1 with 2 players: 24 + 6 = 30 x .25');
  // A zombie right next to p2 goes for p2, not the host.
  const z = ai.spawnActor({ type: 'zombie', origin: p2.position.map((v, i) => i === 1 ? v + 50 : v), cycle: 'run' });
  for (let i = 0; i < 60 * 4; i++) ai.step(1 / 60);
  assert.ok((hits.p2 ?? 0) > 0 && s.hits === 0, `p2 ${hits.p2}, host ${s.hits}`);
  // p2 goes down: the zombie turns to the host.
  p2.downed = true; for (let i = 0; i < 60 * 12; i++) ai.step(1 / 60);
  assert.ok(s.hits > 0, 'the host is attacked once p2 is down');
  // Kill points go to whoever shot.
  ai.damageActor(z, { amount: 1e6, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm', playerId: 'p2' });
  assert.equal(points.p2, 100);
  // The host down with p2 standing again: not over; both down: over.
  p2.downed = false; ai.onPlayerDowned(); for (let i = 0; i < 10; i++) ai.step(1 / 60);
  assert.notEqual(ai.state.phase, 'over');
  const base = world.player.state; world.player.state = () => ({ ...base(), downed: true }); p2.downed = true;
  for (let i = 0; i < 10; i++) ai.step(1 / 60);
  assert.equal(ai.state.phase, 'over');
});

test('dedicated AI damages remote survivors without a local player damage callback', async () => {
  const { world, s } = makeWorld(), hits = [];
  const survivor = { id: 'dedicated', position: s.position.slice(), downed: false };
  world.player = { state: () => null };
  world.players = () => [survivor];
  world.damageRemotePlayer = (id, amount) => hits.push({ id, amount });
  const ai = await createAI(world, { startDelay: 1e9, manageGameOver: false });
  try {
    ai.spawnActor({ type: 'zombie', origin: survivor.position.map((v, i) => i === 1 ? v + 50 : v), cycle: 'run' });
    for (let i = 0; i < 60 * 5; i++) ai.step(1 / 60);
    assert.ok(hits.length > 0, 'melee reaches the authoritative survivor');
    assert.ok(hits.every(h => h.id === survivor.id && h.amount > 0));
    survivor.downed = true; const count = hits.length;
    for (let i = 0; i < 60 * 3; i++) ai.step(1 / 60);
    assert.equal(hits.length, count, 'downed survivor is no longer attacked');
  } finally { ai.dispose(); }
});

test('co-op: any player standing on a powerup drop grabs it, not only the host', async () => {
  const { world, s } = makeWorld(), far = s.position.map((n, i) => n + (i === 0 ? 3000 : 0)), grabs = [];
  const mate = { id: 'c1', position: s.position.slice(), downed: false };
  s.position = far;
  world.players = () => [mate]; const emit = world.emit; world.emit = (e, d) => { if (e === 'powerup') grabs.push(d.name); emit(e, d); };
  const ai = await createAI(world, { startDelay: 1e9 });
  ai.debugDropPowerup('double_points', [mate.position[0] + 300, mate.position[1], mate.position[2] - 40]);
  for (let i = 0; i < 10; i++) ai.step(1 / 60);
  assert.deepEqual(grabs, [], 'nobody is on it yet');
  mate.position = [mate.position[0] + 300, mate.position[1], mate.position[2]];
  for (let i = 0; i < 10; i++) ai.step(1 / 60);
  assert.deepEqual(grabs, ['double_points'], 'the teammate grabbed it');
  mate.downed = true; ai.debugDropPowerup('insta_kill', [mate.position[0], mate.position[1], mate.position[2] - 40]);
  for (let i = 0; i < 10; i++) ai.step(1 / 60);
  assert.deepEqual(grabs, ['double_points'], 'a downed player cannot grab');
  ai.dispose();
});
