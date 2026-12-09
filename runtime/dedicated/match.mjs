import { randomUUID } from 'node:crypto';
import { createInventory } from '../../web/game/kino-weapon.mjs';
import { MultiplayerRules } from '../../web/game/session.mjs';
import { locationMultiplier } from '../../web/game/mp-net-match.mjs';
import { dedicatedInput, idleInput, commandFor } from './input.mjs';
import { createHullHistory } from './hull-history.mjs';
import { DEDICATED_HZ } from '../../web/game/net-clock.mjs';
import { createGunDropWorld, dropDespawnPolicy, eyeThrow, handsThrow, viewForward } from '../../web/game/gun-drops.mjs';
import { createGrenadeWorld, grenadeRelease } from '../../web/game/grenade-physics.mjs';
import { packPlayerColor } from '../../web/game/player-color.mjs';
import { acceptCrosshairCode } from '../../web/game/crosshair-style.mjs';
import { resolveThirdPersonPolicy, serverViewConfig } from '../../web/game/third-person-policy.mjs';
import { eventsForViewer, presentedPlayers, visibleActors } from '../../web/game/third-person-visibility.mjs';
import { acceptClientView } from '../../web/game/third-person.mjs';

export { DEDICATED_HZ };
const DT = 1 / DEDICATED_HZ, INPUT_TIMEOUT = 15, RESPAWN_TICKS = 180;
const EDGE_BUTTONS = ['fire', 'reload', 'melee', 'switchWeapon', 'use', 'drop', 'pickup', 'throwLethal', 'throwTactical', 'placeEquipment', 'jump', 'dive', 'slide'];
const receipts = new WeakMap();
const clone = value => structuredClone(value);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);

// Receipts are process-local capabilities, not JSON accepted from a client or
// the legacy /api/matches/complete endpoint. Only this simulation creates one.
export function readDedicatedReceipt(receipt) {
  const result = receipts.get(receipt);
  if (!result) throw new Error('A completed dedicated simulation receipt is required.');
  return clone(result);
}

// Collision adapter owns native map traces, spawn selection and player hulls.
// AI adapter owns spawning/rounds and receives ONLY server-calculated damage.
// Neither adapter is supplied by a socket or a browser upload.
export async function createDedicatedMatch({ mode, mapId, players, arena, stats, weapon, random = Math.random, startedAt = Date.now(), view = null }) {
export async function createDedicatedMatch({ mode, mapId, players, arena, stats, weapon, random = Math.random, startedAt = Date.now(), thirdPerson = false }) {
  if (!['tdm', 'ffa', 'zombies'].includes(mode) || !validId(mapId)) throw new Error('Unsupported dedicated playlist or map.');
  const zombies = mode === 'zombies';
  if (!Array.isArray(players) || players.length < (zombies ? 1 : 2) || players.length > (zombies ? 4 : 10)) throw new Error('Invalid dedicated roster.');
  if (new Set(players.map(p => p.id)).size !== players.length || new Set(players.map(p => p.accountId)).size !== players.length || players.some(p => !validId(p.id) || !validId(p.accountId))) throw new Error('Unique authenticated identities are required.');
  if (!arena?.createMovement || !arena.trace || !arena.hitPlayers || zombies && !arena.createZombies) throw new Error('Dedicated map simulation is unavailable.');
  if (!stats?.[weapon]) throw new Error('Server weapon definition is unavailable.');
  if (!Number.isSafeInteger(startedAt) || startedAt < 0) throw new Error('Invalid server start time.');
  // Copy all server configuration: mutation by a caller must not change a live
  // match's weapon damage, roster or eligibility after creation.
  stats = clone(stats); players = clone(players);
  const viewPolicy = resolveThirdPersonPolicy({ server: serverViewConfig(view) ?? {}, playlist: mode, mode, match: view?.match ?? null });
  const eligible = arena.competitiveReady === true;
  // Ranked coverage never grows a third-person view. A private development
  // match can opt in; the flag is permission for the client camera, not a
  // wider snapshot.
  const thirdPersonAllowed = thirdPerson === true && eligible !== true;
  const gunWorld = createGunDropWorld({ policy: dropDespawnPolicy(mode), trace: request => arena.trace(request) });
  const rules = zombies ? null : new MultiplayerRules(mode, players);
  const id = randomUUID(), roster = new Map();
  let tick = 0, phase = 'active', reason = null, completedRounds = 0, ai = null, receipt = null;
  const events = [], history = createHullHistory();
  const grenadeWorld = zombies ? null : createGrenadeWorld();
  const grenadeStock = new Map(players.map(p => [p.id, { lethal: 1, tactical: 1 }]));
  const emit = (type, data) => { events.push({ tick, type, ...data }); if (events.length > 256) events.shift(); };
  function noteViewFlags(p, flags) {
    for (const flag of flags) {
      p.viewStrikes = (p.viewStrikes ?? 0) + 1;
      const seen = p.viewSeen ?? (p.viewSeen = new Set());
      if (seen.has(flag.kind)) continue;
      seen.add(flag.kind);
      emit('view_flag', { player: p.id, kind: flag.kind, key: flag.key, strikes: p.viewStrikes });
      console.warn(`dedicated view flag ${flag.kind} from ${p.id} (${flag.key})`);
    }
  }
  const living = () => [...roster.values()].filter(p => p.health > 0);
  const stateOf = p => ({ id: p.id, ...p.movement.getState(), health: p.health, maxHealth: p.maxHealth ?? 100, downed: p.health <= 0, targetable: !p.out });
  function abort(why) { if (phase === 'active') { phase = 'aborted'; reason = why; emit('aborted', { reason: why }); } }
  function damagePlayer(targetId, amount, attackerId = null, kind = 'bullet', detail = {}) {
    const p = roster.get(targetId), attacker = roster.get(attackerId);
    if (phase !== 'active' || !p || p.health <= 0 || !(Number.isFinite(amount) && amount > 0)) return false;
    if (!zombies && attacker && (attacker.health <= 0 || mode === 'tdm' && rules.player(attacker.id).team === rules.player(p.id).team)) return false;
    p.health = Math.max(0, p.health - amount); p.hurtAt = tick;
    emit('damage', { target: p.id, attacker: attackerId, damage: amount, health: p.health });
    if (p.health > 0) return false;
    p.deaths++; p.respawnAt = tick + RESPAWN_TICKS;
    if (!zombies) dropHeldGuns(p);
    if (!zombies && rules.kill(attackerId, p.id, kind)) { if (attacker && attacker !== p) attacker.kills++; }
    const weapon = typeof detail.weapon === 'string' ? detail.weapon : (attacker?.inventory?.state?.weapon ?? '');
    const location = typeof detail.location === 'string' ? detail.location : '';
    emit('death', { target: p.id, attacker: attackerId, weapon, kind, location });
    if (zombies) ai?.playerDowned?.(p);
    if (zombies && !living().length && ![...roster.values()].some(p => p.reviveAt)) finish('defeated');
    return true;
  }
  function finish(why) {
    if (phase !== 'active') return;
    phase = 'ended'; reason = why;
    const result = { schema: 1, matchId: id, authority: 'dedicated', eligible, mode, mapId, startedAt, ticks: tick,
      durationSeconds: tick / DEDICATED_HZ, completedRounds, reachedRound: ai?.snapshot().round ?? 0,
      partySize: roster.size, winner: rules?.winner ?? null,
      players: [...roster.values()].map(p => ({ id: p.id, accountId: p.accountId, name: p.name, team: rules?.player(p.id).team ?? null, kills: p.kills, deaths: p.deaths, headshots: p.headshots })) };
    receipt = Object.freeze({ matchId: id }); receipts.set(receipt, result);
    emit('ended', { reason: why });
  }
  function weaponTrace(shooter, request) {
    // World geometry is tested where it is now. Other players are tested where
    // the shooter was drawing them, at most 200 ms ago. Dropped guns are world
    // props, not rewind hulls. The raycast receives copies, so the live bodies
    // stay on the present tick when it returns.
    const wall = arena.trace(request);
    if (wall.startSolid || wall.allSolid) return wall;
    const present = [...roster.values()].filter(p => p.id !== shooter.id && p.health > 0).map(stateOf);
    const rewound = history.targets({ tick, viewTick: shooter.command?.viewTick, skipId: shooter.id });
    const targets = zombies ? present : rewound.filter(p => present.some(live => live.id === p.id));
    const body = zombies ? ai?.hitTest(request) : arena.hitPlayers(request, targets);
    if (!body || body.fraction >= wall.fraction) return wall;
    return { fraction: body.fraction, startSolid: false, allSolid: false, normal: [0, 0, 1], contents: 0x2000000, surfaceFlags: 0,
      actor: { id: body.actorId, hitLocation: body.hitLocation } };
  }
  function shotVisual(shot) {
    const vec = value => Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(n => Number.isFinite(n)) ? value.slice(0, 3) : null;
    const hits = [];
    for (const hit of Array.isArray(shot?.hits) ? shot.hits : []) {
      const point = vec(hit?.point);
      if (!point || hits.length >= 8) continue;
      hits.push({
        point,
        normal: vec(hit.normal) ?? [0, 0, 1],
        surface: typeof hit.surface === 'string' ? hit.surface.slice(0, 40) : '',
        material: typeof hit.material === 'string' ? hit.material.slice(0, 80) : '',
        actor: !!hit.actor,
        cosmetic: !!hit.cosmetic,
      });
    }
    return { origin: vec(shot?.origin), dir: vec(shot?.dir), hits };
  }
  function equip(p) {
    p.inventory = createInventory({ stats, random, trace: request => weaponTrace(p, request), onShot: shot => emit('shot', { player: p.id, weapon: shot.weapon, ...shotVisual(shot) }) });
    p.inventory.give(weapon);
    p.gunsDropped = false;
  }
  function dropHeldGuns(p) {
    if (!p || p.gunsDropped) return;
    const guns = p.inventory?.releaseEveryGun?.() ?? [];
    p.gunsDropped = true;
    if (!guns.length) return;
    const pose = p.movement.getState();
    const yaw = p.command?.yaw ?? p.previous?.yaw ?? 0, pitch = p.command?.pitch ?? p.previous?.pitch ?? 0;
    const forward = viewForward(yaw, pitch);
    guns.forEach((gun, index) => gunWorld.launch(handsThrow({ ...pose, forward, yaw, pitch }, index), gun, { owner: p.id, quiet: 0 }));
  }
  function handleGuns(p, command) {
    if (!p || p.health <= 0 || p.gunsDropped) return;
    const pose = p.movement.getState();
    const yaw = command.yaw ?? 0, pitch = command.pitch ?? 0, forward = viewForward(yaw, pitch);
    const here = { ...pose, forward, yaw, pitch };
    if (command.pressed?.drop && !p.inventory.drinking && !p.inventory.inLastStand) {
      const gun = p.inventory.releaseHeld();
      if (gun) gunWorld.launch(eyeThrow(here), gun, { owner: p.id });
    }
    if (p.inventory.drinking || p.inventory.inLastStand || tick - (p.gunTakeAt ?? -999) < 12) return;
    const near = gunWorld.nearby(pose.position).find(drop => !(drop.quiet && drop.owner === p.id) && p.inventory.canAutoTake(drop));
    if (near) { p.inventory.applyGunDrop(gunWorld.take(near.id), 'auto'); p.gunTakeAt = tick; return; }
    if (!command.pressed?.pickup && !command.pressed?.use) return;
    const eye = [pose.position[0], pose.position[1], pose.position[2] + (pose.eyeHeight ?? 60)];
    const look = gunWorld.aimed(eye, forward);
    if (!look) return;
    const result = p.inventory.canAutoTake(look) ? p.inventory.applyGunDrop(look, 'auto') : p.inventory.exchangeHeld(look);
    if (!result?.took) return;
    gunWorld.take(look.id);
    if (result.dropped) gunWorld.launch(eyeThrow(here), result.dropped, { owner: p.id });
    if (command.pressed) command.pressed.use = false;
    p.gunTakeAt = tick;
  }
  for (const [index, player] of players.entries()) {
    const p = { ...player, name: String(player.name ?? 'Player').slice(0, 40), health: 100, hurtAt: -9999, kills: 0, deaths: 0, headshots: 0,
      seq: -1, accepted: 0, receivedAt: -9999, input: idleInput(), previous: idleInput(), edges: new Set(), movement: null };
    equip(p); p.movement = arena.createMovement(p, index, false); roster.set(p.id, p);
  }
  if (zombies) ai = await arena.createZombies({
    players: () => [...roster.values()].map(stateOf), combatants: () => [...roster.values()], damagePlayer: (target, amount) => damagePlayer(target, amount),
    emit(type, data) {
      if (phase !== 'active') return;
      if (type === 'round_end') {
        // Sequential internal round completion only, never a client field.
        if (data?.round !== completedRounds + 1) { abort('invalid_round_sequence'); return; }
        completedRounds = data.round;
      }
      if (type === 'game_over') finish('defeated');
      if (type === 'player_bled_out') dropHeldGuns(roster.get(data?.player));
      if (type === 'round_start' && gunWorld.policy.dropDespawn === 'roundEnd') gunWorld.clearRound();
      emit(type, data);
    }, random,
  });
  return Object.freeze({
    id,
    setColor(playerId, value) {
      const p = roster.get(playerId), pc = packPlayerColor(value);
      if (!p || pc == null) return false;
      p.pc = pc;
      return true;
    },
    setCrosshair(playerId, value) {
      const p = roster.get(playerId), crosshair = acceptCrosshairCode(value);
      if (!p || !crosshair) return false;
      p.crosshair = crosshair;
      return true;
    },
    input(playerId, value) {
      const p = roster.get(playerId), flags = [];
      const input = dedicatedInput(value, { policy: viewPolicy, flags });
      if (p && flags.length) noteViewFlags(p, flags);
      // Ignore a third-person or camera claim. Movement still applies. The
      // claim cannot add entities or move the shot origin.
      const view = acceptClientView(value, { allowed: thirdPersonAllowed });
      const p = roster.get(playerId), input = dedicatedInput(view.data);
      if (phase !== 'active' || !p || !input || input.seq <= p.seq || input.seq > p.seq + 128 || p.accepted >= 4) return false;
      for (const key of EDGE_BUTTONS) if (input[key] && !p.input[key]) p.edges.add(key);
      p.seq = input.seq; p.accepted++; p.receivedAt = tick; p.input = input;
      // Preference only. Hits, grenades and traces keep using the simulated eye.
      p.acceptedView = input.view === 'third' ? 'third' : 'first';
      return true;
    },
    disconnect(playerId) { if (roster.has(playerId)) abort('player_disconnected'); },
    abort,
    step() {
      if (phase !== 'active') return;
      tick++;
      try {
        // Move everyone before shooting, so a roster's iteration order does
        // not leave some targets a movement tick behind others.
        const commands = new Map();
        for (const p of roster.values()) {
          p.accepted = 0;
          if (p.health <= 0) {
            if (zombies) { if (!ai?.canAct?.(p)) continue; }
            else {
              if (tick < p.respawnAt) continue;
              if (!rules.respawn(p.id)) continue;
              p.movement = arena.createMovement(p, players.findIndex(v => v.id === p.id), true);
              p.spawnEpoch = (p.spawnEpoch ?? 1) + 1;
              p.movement.noteSpawn?.(p.spawnEpoch);
              p.health = 100; p.input = idleInput(p.seq); p.previous = idleInput(); p.edges.clear(); equip(p);
              grenadeStock.set(p.id, { lethal: 1, tactical: 1 });
              emit('respawn', { player: p.id });
            }
          }
          const current = tick - p.receivedAt > INPUT_TIMEOUT ? idleInput(p.seq, p.input.yaw, p.input.pitch) : p.input;
          let command = commandFor(current, p.previous); p.previous = current;
          // Preserve a press/release coalesced between ticks, but consume each
          // action only once. Network bursts never advance the weapon clock.
          if (tick - p.receivedAt <= INPUT_TIMEOUT) for (const key of p.edges) {
            command[key] = true;
            if (key === 'jump') command.jumpRequested = true;
            else if (key === 'dive') command.diveRequested = true;
            else if (key === 'slide') command.slideRequested = true;
            else command.pressed[key] = true;
          }
          p.edges.clear();
          if (zombies) command = ai?.filterCommand?.(p, command, DT) ?? command;
          p.command = command;
          p.movement.step(command, DT); commands.set(p.id, command);
          if (p.health > 0 && tick - p.hurtAt > (zombies ? 150 : 300)) p.health = zombies ? (p.maxHealth ?? 100) : Math.min(100, p.health + 25 * DT);
        }
        // Roster bodies only. A dropped gun is not a player and must not enter
        // the lag-compensation history.
        history.record(tick, [...roster.values()].map(p => {
          const s = p.movement.getState();
          return { id: p.id, position: s.position, velocity: s.velocity, stance: s.stance, yaw: p.previous?.yaw ?? 0, pitch: p.previous?.pitch ?? 0, health: p.health, downed: p.health <= 0 };
        }));
        for (const p of roster.values()) {
          if ((p.health <= 0 && !ai?.canAct?.(p)) || !commands.has(p.id) || phase !== 'active') continue;
          p.inventory.step(commands.get(p.id), DT, p.movement.getState());
          handleGuns(p, commands.get(p.id));
          for (const hit of p.inventory.takeHits()) {
            if (!hit.actor || phase !== 'active') continue;
            const location = hit.actor.hitLocation;
            const amount = Math.round(hit.damage * locationMultiplier(stats[hit.weapon], location));
            if (zombies) {
              const result = ai.damageActor(hit.actor.id, { amount, weapon: hit.weapon, hitLocation: location, mod: hit.mod, point: hit.point, playerId: p.id });
              if (result.killed) { p.kills++; if (location === 'head') p.headshots++; }
              if (result.accepted === true || result.killed) emit('hit_confirm', { player: p.id, killed: !!result.killed, hitLocation: location });
            } else {
              const target = roster.get(hit.actor.id), before = target?.health;
              const killed = damagePlayer(hit.actor.id, amount, p.id, hit.melee ? 'melee' : 'bullet', { weapon: hit.weapon, location });
              if (killed && location === 'head') p.headshots++;
              if (target && target.health < before) emit('hit_confirm', { player: p.id, killed, hitLocation: location });
            }
          }
          if (rules?.phase === 'ended') finish('completed');
          const command = commands.get(p.id);
          if (grenadeWorld && command && p.health > 0) {
            const stock = grenadeStock.get(p.id) ?? { lethal: 0, tactical: 0 };
            const pressedLethal = !!command.pressed?.throwLethal, pressedTactical = !!command.pressed?.throwTactical;
            if ((pressedLethal && stock.lethal > 0) || (pressedTactical && stock.tactical > 0)) {
              const body = p.movement.getState();
              const released = grenadeRelease({
                eye: [body.position[0], body.position[1], body.position[2] + (body.eyeHeight ?? 60)],
                yaw: command.yaw ?? p.previous?.yaw ?? 0, pitch: command.pitch ?? p.previous?.pitch ?? 0,
                playerVelocity: body.velocity, primary: !!command.fire, secondary: !!command.ads,
              });
              grenadeWorld.throw({
                owner: p.id, slot: pressedLethal ? 'lethal' : 'tactical', name: pressedLethal ? 'Frag' : 'Concussion',
                origin: released.origin, velocity: released.velocity, fuse: pressedLethal ? 3.2 : 2.1,
                radius: pressedLethal ? 220 : 180, damage: pressedLethal ? 150 : 15,
                effect: pressedLethal ? 'damage' : 'concussion',
              });
              if (pressedLethal) stock.lethal--; else stock.tactical--;
              grenadeStock.set(p.id, stock);
            }
          }
        }
        if (grenadeWorld && phase === 'active') {
          for (const event of grenadeWorld.step(DT, request => arena.trace(request))) {
            emit('grenade', { id: event.id, owner: event.owner, effect: event.effect, origin: event.origin });
            if (event.effect !== 'damage' && event.effect !== 'concussion') continue;
            for (const target of roster.values()) {
              if (target.health <= 0) continue;
              const body = target.movement.getState();
              const point = [body.position[0], body.position[1], body.position[2] + 36];
              const distance = Math.hypot(point[0] - event.origin[0], point[1] - event.origin[1], point[2] - event.origin[2]);
              if (distance > event.radius) continue;
              const scale = 1 - distance / event.radius;
              damagePlayer(target.id, Math.max(1, Math.round(event.damage * scale)), event.owner, 'grenade', { weapon: event.name });
            }
          }
        }
        if (phase === 'active') {
          gunWorld.step(DT);
          ai?.step(DT); rules?.tick(DT);
          if (zombies && !living().length && ![...roster.values()].some(p => p.reviveAt)) finish('defeated');
          if (rules?.phase === 'ended') finish('completed');
        }
      } catch (error) { abort('simulation_error'); throw error; }
    },
    snapshot() { return { schema: 1, matchId: id, mode, mapId, tick, phase, reason, eligible, remaining: rules?.remaining ?? null,
      view: { mode: viewPolicy.mode, reason: viewPolicy.reason },
    snapshot() { return { schema: 1, matchId: id, mode, mapId, tick, phase, reason, eligible, thirdPersonAllowed, remaining: rules?.remaining ?? null,
      grenades: grenadeWorld?.snapshot() ?? [],
      scores: rules ? [...rules.scores] : null, completedRounds, zombies: ai?.snapshot() ?? null,
      gunDrops: gunWorld.snapshot(),
      players: [...roster.values()].map(p => ({ ...stateOf(p), seq: p.seq, motion: p.movement.checkpoint?.() ?? null, name: p.name, team: rules?.player(p.id).team ?? null, yaw: p.previous.yaw, pitch: p.previous.pitch, kills: p.kills, deaths: p.deaths, weapon: p.inventory.state, view: p.acceptedView === 'third' ? 'third' : 'first', ...(ai?.playerSnapshot?.(p.id) ?? {}), ...(p.pc == null ? {} : { pc: p.pc }), ...(p.crosshair ? { crosshair: p.crosshair } : {}) })) }; },
    // Per-viewer copy. Enemies the eye cannot see are left out. The camera is
    // not consulted, and the full snapshot() above stays the simulation record.
    clientSnapshot(viewerId) {
      const full = this.snapshot();
      const viewer = full.players.find(player => player.id === viewerId);
      if (!viewer) return full;
      const trace = request => arena.trace(request);
      const players = presentedPlayers(full.players, viewer, { mode, trace });
      const zombies = full.zombies?.actors ? { ...full.zombies, actors: visibleActors(full.zombies.actors, viewer, trace) } : full.zombies;
      return { ...full, players, zombies };
    },
    visibleEvents(viewerId, batch, seen = null) {
      const snapshot = seen ?? this.clientSnapshot(viewerId);
      return eventsForViewer(batch, snapshot.players.filter(player => !player.hidden).map(player => player.id), viewerId);
    },
    takeEvents() { return events.splice(0); },
    receipt() { return receipt; },
    dispose() { abort('disposed'); ai?.dispose(); },
  });
}
