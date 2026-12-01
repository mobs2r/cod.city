import assert from 'node:assert/strict';
import { createAI } from '../web/game/ai/survival-ai.mjs';
import { createMotionLibrary } from '../web/game/ai/zombie-motion.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';

// Headless Survival on the Kino stand-in pack: MW3 Wii wave tables, the
// infantry core, dogs; a stand-in player in the foyer with every door open
// and an always-clear trace.
const survivalNames = ['build/kino-paths.json', 'build/ai-survival-pack-zombie_theater.json', 'build/ai-mw3-survival-tables.json', 'build/ai-kino-blockers.json', 'build/ai-dog-motion.json'];
const survivalRaw = await Promise.all(survivalNames.map(p => readLocal(new URL('../' + p, import.meta.url))));
const dogBin = await readLocal(new URL('../build/ai-dog-motion.bin', import.meta.url));
const survivalReady = survivalRaw.every(Boolean) && dogBin;
const [paths, pack, tables, blockers, dogJson] = survivalReady ? survivalRaw.map(raw => JSON.parse(raw)) : [];
const dogMotion = survivalReady ? createMotionLibrary(dogJson, dogBin.buffer.slice(dogBin.byteOffset, dogBin.byteOffset + dogBin.length)) : null;
const test = testsUnless(survivalReady, 'Survival packs are not in this checkout.');
const ALL_FLAGS = ['magic_box_foyer1', 'vip_to_dining', 'magic_box_crematorium1', 'magic_box_alleyway1', 'dining_to_dressing', 'magic_box_dressing1', 'magic_box_west_balcony2', 'magic_box_west_balcony1'];

test('survival waves spawn squads that shoot, throw grenades and die; dogs on wave 3; armory unlocks', async () => {
  let seed = 11; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const s = { position: [-101, -1256, 80], health: 100, hits: 0, damage: 0, mods: new Set(), events: [], unlocked: [], points: 0 };
  const world = { paths, random, aiData: { pack, tables, blockers, dogMotion }, zoneFlags: () => new Set(ALL_FLAGS), power: { on: true },
    trace: () => ({ fraction: 1, startSolid: false }),
    player: { state: () => ({ position: s.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], health: s.health, downed: false }),
      damage(amount, info) { s.hits++; s.damage += amount; s.mods.add(info.mod); return { health: 100, downed: false }; } },
    shop: { unlock: c => s.unlocked.push(c) }, economy: { add: p => { s.points += p; } }, emit: (e, d) => s.events.push([e, d?.wave]),
    box: { place: (o, yaw) => { s.box = { o, yaw }; } } };
  const ai = await createAI(world, { startDelay: 1, intermission: 3 });
  const seenKinds = new Set(); let maxAlive = 0;
  for (let i = 0; i < 60 * 400; i++) {
    ai.step(1 / 60); ai.render(1 / 60);
    const st = ai.state; maxAlive = Math.max(maxAlive, st.alive);
    for (const a of st.actors) seenKinds.add(a.ref);
    // The player kills whatever has been alive for a few seconds.
    if (i % 360 === 0) for (const a of st.actors) if (a.state !== 'dead' && Math.hypot(a.pos[0] - s.position[0], a.pos[1] - s.position[1]) < 900) ai.damageActor(a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' });
    if (st.wave >= 4) break;
  }
  assert.ok(s.events.some(e => e[0] === 'wave_end' && e[1] === 3), JSON.stringify(s.events.slice(-6)));
  // Mystery box placed on wave 1, 300-900 from the player.
  assert.ok(s.box, 'box placed'); const bd = Math.hypot(s.box.o[0] - -101, s.box.o[1] - -1256); assert.ok(bd >= 250 && bd <= 950, 'box distance ' + bd);
  assert.ok(seenKinds.has('easy') && seenKinds.has('dog_reg'), [...seenKinds].join());
  assert.ok(s.hits > 0 && s.mods.has('MOD_RIFLE_BULLET') || s.mods.has('MOD_PISTOL_BULLET'), [...s.mods].join());
  assert.deepEqual(s.unlocked.slice(0, 3), ['weapon', 'equipment', 'airsupport']);
  assert.ok(s.points >= 7 * 100, `kill rewards ${s.points}`);
  assert.ok(maxAlive <= 12);
});

test('DiRECTOR can spawn any survival enemy type', async () => {
  const world = { paths, aiData: { pack, tables, blockers, dogMotion }, player: { state: () => ({ position: [-101, -1256, 80], stance: 'stand', velocity: [0, 0, 0] }) } };
  const ai = await createAI(world, { startDelay: 999 });
  for (const type of ['soldier', 'dog', 'juggernaut', 'martyrdom', 'chemical', 'elite']) ai.spawnActor({ type, origin: [-101, -900, 80] });
  assert.deepEqual(ai.state.actors.map(a => a.ref), ['regular', 'dog_reg', 'jug_regular', 'martyrdom', 'chemical', 'elite']);
  assert.equal(ai.state.actors.find(a => a.ref === 'jug_regular').health, 1000);
});

function survivalWorld(seed = 5) {
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const s = { position: [-101, -1256, 80], health: 100, hits: 0, events: [], mods: new Set() };
  const world = { paths, random, aiData: { pack, tables, blockers, dogMotion }, zoneFlags: () => new Set(ALL_FLAGS), power: { on: true }, trace: () => ({ fraction: 1, startSolid: false }),
    player: { state: () => ({ position: s.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], health: s.health, downed: false }),
      damage(amount, info) { s.hits++; s.mods.add(info.mod); s.events.push(['damage', info.attacker]); return { health: 100, downed: false }; } },
    emit: (e, d) => s.events.push([e, d]) };
  return { s, world };
}

test('infantry snapshots retain the host-chosen finish and each enemy drops it once, never friendlies',async()=>{
 const {s,world}=survivalWorld(),cosmetic={weapon:'m16_mp',rig:'m16_zm',finish:'city-mint-condition'};let next=1000;
 world.infantry={spawn:async()=>({id:++next,cosmetic,setTransform(){},setAnim(){},remove(){}})};
 const ai=await createAI(world,{startDelay:999}),id=ai.spawnActor({type:'soldier',origin:[-101,-900,80]}),friendly=ai.spawnActor({type:'soldier',friendly:true,origin:[-101,-800,80]});await Promise.resolve();await Promise.resolve();
 assert.deepEqual(ai.snapshot().actors.find(a=>a.id===id).cosmetic,cosmetic);ai.damageActor(id,{amount:100000,internalActor:true});ai.damageActor(id,{amount:100000,internalActor:true});ai.damageActor(friendly,{amount:100000,internalActor:true});
 const drops=s.events.filter(e=>e[0]==='ai_weapon_drop');assert.equal(drops.length,1);assert.deepEqual(drops[0][1].cosmetic,cosmetic);ai.dispose();
});

test('wave 6 attack choppers fly in, orbit, fire minigun bursts, can be shot down and clear the wave', async () => {
  const { s, world } = survivalWorld();
  const ai = await createAI(world, { startDelay: .5, firstWave: 6 });
  let fired = 0, shot = false;
  for (let i = 0; i < 60 * 60; i++) {
    ai.step(1 / 60);
    const st = ai.state, heli = st.actors.filter(a => a.kind === 'chopper' && a.state !== 'dead');
    if (st.wave !== 6) continue;
    fired = s.events.filter(e => e[0] === 'ai_fire' && e[1].weapon === 'cobra_minigun').length;
    // Once both fired, shoot them down through the hit test.
    if (fired >= 20 && heli.length) {
      shot = true;
      for (const h of heli) { const p = h.pos, r = ai.hitTest({ start: [p[0] + 400, p[1], p[2] + 40], end: [p[0] - 400, p[1], p[2] + 40] }); assert.ok(r, 'hit sphere'); ai.damageActor(r.actorId, { amount: 500, mod: 'MOD_RIFLE_BULLET' }); }
    }
    if (st.phase === 'intermission') break;
  }
  assert.ok(s.events.some(e => e[0] === 'ai_chopper_arrived'));
  assert.ok(fired >= 20, `minigun rounds ${fired}`);
  assert.ok(s.events.some(e => e[0] === 'damage' && /^chopper:/.test(e[1])), 'the chopper hit the player');
  const heights = s.events.filter(e => e[0] === 'ai_fire' && e[1].weapon === 'cobra_minigun').map(e => e[1].start[2] - s.position[2]);
  assert.ok(Math.min(...heights) > 400, `flies high (${Math.min(...heights)})`);
  assert.ok(shot && s.events.filter(e => e[0] === 'ai_chopper_down').length === 2);
  assert.equal(ai.state.phase, 'intermission');
});

test('claymore enemies plant claymores that trip in their front arc', async () => {
  const { s, world } = survivalWorld();
  const ai = await createAI(world, { startDelay: 999 });
  const id = ai.spawnActor({ type: 'claymore', origin: [-101, -700, 80] });
  let planted = null;
  for (let i = 0; i < 60 * 6 && !planted; i++) { ai.step(1 / 60); planted = s.events.find(e => e[0] === 'ai_claymore_planted')?.[1]; }
  assert.ok(planted, 'planted'); assert.equal(planted.owner, id);
  // Walk into the claymore from its front.
  const r = planted.yaw * Math.PI / 180; s.position = [planted.origin[0] + Math.cos(r) * 50, planted.origin[1] + Math.sin(r) * 50, planted.origin[2]];
  for (let i = 0; i < 60; i++) ai.step(1 / 60);
  assert.ok(s.events.some(e => e[0] === 'ai_claymore_tripped'));
  assert.ok(s.events.some(e => e[0] === 'ai_explosion' && e[1].kind === 'claymore'));
  assert.ok(s.mods.has('MOD_GRENADE_SPLASH'));
});

test('juggernauts arrive in the later waves (9, 12, 17, 19) with their weapons', async () => {
  for (const [w, ref] of [[9, 'jug_regular'], [12, 'jug_riotshield'], [17, 'jug_riotshield'], [19, 'jug_explosive']]) {
    const { world } = survivalWorld(w);
    const ai = await createAI(world, { startDelay: .1, firstWave: w });
    const seen = new Set(); for (let i = 0; i < 60 * 90; i++) { ai.step(1 / 60); for (const a of ai.state.actors) seen.add(a.ref); if (seen.has(ref)) break; for (const a of ai.state.actors) if (a.state !== 'dead' && !/^jug/.test(a.ref)) ai.damageActor(a.id, { amount: 1e5, mod: 'MOD_RIFLE_BULLET' }); }
    assert.ok(seen.has(ref), `wave ${w}: ${[...seen].join()}`);
  }
});

test('the DiRECTOR player is never a target; the other players are (world.players)', async () => {
  const { s, world } = survivalWorld(3);
  const director = { position: [-101, -1256, 80], role: 'director', targetable: false };
  const remote = { id: 'p2', position: [-101, -700, 80], role: 'player', downed: false }, hits = [];
  world.player.state = () => ({ ...director, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false });
  world.players = () => [remote, { id: 'dir', position: director.position, role: 'director' }];
  world.damageRemotePlayer = (id, amount, info) => hits.push([id, amount, info.mod]);
  const ai = await createAI(world, { startDelay: 999 });
  // Spawn right next to the director: they must still go for p2.
  for (const type of ['soldier', 'dog', 'claymore']) ai.spawnActor({ type, origin: [-101, -1150, 80] });
  for (let i = 0; i < 60 * 20; i++) ai.step(1 / 60);
  assert.equal(s.hits, 0, 'the director took no damage');
  assert.ok(hits.length > 0 && hits.every(h => h[0] === 'p2'), JSON.stringify(hits.slice(0, 3)));
  const dog = ai.state.actors.find(a => a.kind === 'dog');
  assert.ok(Math.hypot(dog.pos[0] - remote.position[0], dog.pos[1] - remote.position[1]) < 120, `dog went for p2: ${dog.pos}`);
});

test('Survival co-op: enemies take the closest standing player, cash goes to the shooter, game over only when both are down', async () => {
  const { s, world } = survivalWorld(4);
  const p2 = { id: 'p2', position: [-101, -700, 80], role: 'player', downed: false }, hits = {}, cash = {};
  world.players = () => [p2]; world.damageRemotePlayer = id => { hits[id] = (hits[id] ?? 0) + 1; }; world.awardPoints = (id, n) => { cash[id] = (cash[id] ?? 0) + n; };
  const ai = await createAI(world, { startDelay: 999 });
  const dog = ai.spawnActor({ type: 'dog', origin: [-101, -560, 80] });
  for (let i = 0; i < 60 * 6; i++) ai.step(1 / 60);
  assert.ok((hits.p2 ?? 0) > 0, 'the dog bit p2 (closest)');
  ai.damageActor(dog, { amount: 1e6, mod: 'MOD_RIFLE_BULLET', playerId: 'p2' });
  assert.ok(cash.p2 > 0, 'p2 got the kill cash');
  world.player.state = () => ({ position: s.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], health: 0, downed: true });
  ai.onPlayerDowned(); ai.step(1 / 60);
  assert.notEqual(ai.state.phase, 'over', 'p2 still standing');
  p2.downed = true; ai.step(1 / 60);
  assert.equal(ai.state.phase, 'over');
  assert.ok(Array.isArray(ai.snapshot().actors));
});
