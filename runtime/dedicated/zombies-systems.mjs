import { createAI } from '../../web/game/ai/zombies-ai.mjs';
import { createKinoEconomy } from '../../web/game/kino-economy.mjs';
import { createOffhand, createWallBuys, zombieWeaponEquippable } from '../../web/game/kino-buyables.mjs';
import { createKinoPower, createPackAPunch } from '../../web/game/kino-pap.mjs';
import { createMysteryBox } from '../../web/game/kino-box.mjs';
import { createPerks } from '../../web/game/kino-perks.mjs';
import { createDoors } from '../../web/game/kino-doors.mjs';
import { createBarriers } from '../../web/game/kino-barriers.mjs';
import { createThrowables, radiusDamageAt } from '../../web/game/kino-throwables.mjs';
import { createGrenadeActions } from '../../web/game/kino-grenades.mjs';
import { viewForward } from '../../web/game/kino-weapon.mjs';
import { createTraps } from '../../web/game/kino-traps.mjs';
import { createTeleporter } from '../../web/game/kino-teleporter.mjs';
import { createTheaterCurtain } from '../../web/game/kino-curtain.mjs';

// Authoritative Kino world. Network requests contain held buttons only; the
// server selects reachable interactables and owns points, RNG and purchases.
export async function createDedicatedZombiesSystems({ map, stats, aiData, clip, host, traceWorld = request => clip.trace(request), brushModels = [], startingPoints = 500, aiFactory = createAI, entities = [], mapId = 'zombie_theater' }) {
  const players = host.combatants(), random = host.random, contexts = new Map();
  const power = createKinoPower(map), doors = createDoors({ doors: map.doors ?? [], power });
  const traps = createTraps({ map, power, brushModels }), teleporter = createTeleporter({ map, power, random });
  let passengers = [];
  const equippable = id => zombieWeaponEquippable(stats, id);
  const box = createMysteryBox({ map, random, equippable }), pap = createPackAPunch({ map, stats, power, equippable });
  box.setPackAPunchWeapon(() => pap.currentWeapon);
  let time = 0, round = 0, ai, boxOwner = null, papOwner = null, repairOwner = null;
  const barriers = createBarriers({ windows: map.windows ?? [], trace: traceWorld, random, round: () => Math.max(1, round) });
  const events = new Map();
  const fire = (name, data) => { for (const fn of events.get(name) ?? []) fn(data); };
  const emit = (name, data) => { fire(name, data); host.emit(name, data); };
  const position = p => p.movement.getState();
  const context = p => ({ ...contexts.get(p.id), inventory: p.inventory, player: { ...position(p), id: p.id } });
  const syncSolids = () => {
    for (const w of barriers.windows) for (const c of w.chunks) clip.set('brush:' + c.model, { origin: c.pose.origin, angles: c.pose.angles, solid: c.state === 'repaired' });
    for (const g of doors.groups) if (g.open) for (const p of g.pieces) clip.set('brush:' + p.model, { origin: p.pose.origin, angles: p.pose.angles, solid: p.solid });
    if (players.length === 1 && contexts.get(players[0].id)?.perks.reviveMachineGone) for (const e of map.brushEntities ?? []) if (e.targetname === 'vending_revive' && e.noteworthy === 'clip') clip.set('brush:' + e.model, { solid: false });
  };
  const scriptCurtains = (entities ?? []).filter(e => e.classname === 'script_model' || e.classname === 'misc_model');
  const curtain = createTheaterCurtain({ entities: [...(map.brushEntities ?? []), ...scriptCurtains], brushModels, map: mapId });
  power.onPower(() => {
    curtain.powerOn();
    for (const e of map.brushEntities ?? []) if (e.targetname === 'theater_curtains_clip') clip.set('brush:' + e.model, { solid: false });
    emit('power_on', {});
  });
  doors.onOpen(g => { emit('door_open', { target: g.target }); for (const flag of doors.flags) fire('zone_flag', { flag }); });
  const common = [...createWallBuys(map, { equippable: id => id === 'bowie_knife_zm' && !!stats[id] || equippable(id) }), ...doors.interactables, ...box.interactables, ...traps.interactables, ...teleporter.interactables, power.interactable, pap.interactable];
  const awardAll = amount => { for (const c of contexts.values()) c.economy.add(amount); };
  const visible = (a, b) => { const t = clip.trace({ start: a, end: b, mask: 1 }); return !t.startSolid && t.fraction >= .98; };
  const throwables = createThrowables({ stats, trace: r => clip.trace(r), targets: () => ai?.state.actors ?? [], random,
    onLand: e => { if (e.name === 'zombie_cymbal_monkey') fire('cymbal_monkey_land', { id: e.id, origin: e.origin }); },
    onExplode: e => { emit('explosion', e); if (e.name === 'zombie_cymbal_monkey') fire('cymbal_monkey_explode', { id: e.id, origin: e.origin }); },
    radiusDamage(blast) {
      const shooter = players.find(p => p.id === blast.owner);
      for (const z of ai?.state.actors ?? []) {
        if (z.state === 'dead') continue;
        const centre = z.pos.map((v, i) => v + (i === 2 ? 32 : 0));
        const amount = radiusDamageAt(Math.hypot(...centre.map((n, i) => n - blast.origin[i])), blast);
        if (amount > 0 && visible(blast.origin, centre)) {
          const result = ai.damageActor(z.id, { amount, weapon: blast.weapon, mod: blast.mod, point: blast.origin, playerId: blast.owner });
          if (result.killed && shooter) shooter.kills++;
        }
      }
      // Co-op explosive friendly fire is off, but cooking/throwing at your feet
      // can down you. Distance and cover come from authoritative positions.
      if (shooter?.health > 0) {
        const centre = position(shooter).position.map((v, i) => v + (i === 2 ? 32 : 0));
        const amount = radiusDamageAt(Math.hypot(...centre.map((n, i) => n - blast.origin[i])), blast);
        if (amount > 0 && visible(blast.origin, centre)) host.damagePlayer(shooter.id, amount);
      }
    },
  });
  for (const p of players) {
    const offhand = createOffhand(stats); offhand.equipFrags();
    const perks = createPerks({ map, stats, power, solo: players.length === 1 });
    const c = { economy: createKinoEconomy({ start: startingPoints }), perks, offhand, useHeld: 0, hint: '', downAt: null, reviveProgress: 0 };
    c.grenades = createGrenadeActions({ stats, offhand, onThrow: ({ name, ...flight }) => { throwables.throw(name, { ...flight, owner: p.id }); emit('offhand_throw', { player: p.id, weapon: name }); } });
    contexts.set(p.id, c);
  }
  function revive(p, by = null) {
    p.health = p.maxHealth = 100; p.reviveAt = null; p.out = false;
    p.inventory.endLastStand(); const c = contexts.get(p.id); c.downAt = null; c.reviveProgress = 0;
    emit('player_revived', { player: p.id, by });
  }
  function interact(p, command) {
    const ctx = context(p), c = contexts.get(p.id); c.hint = '';
    if (p.health <= 0 || p.inventory.drinking) return;
    const state = position(p), eye = state.position.map((n, i) => n + (i === 2 ? state.eyeHeight : 0));
    const forward = viewForward(command.yaw, command.pitch);
    let nearest = null, distance = Infinity;
    for (const item of [...common, ...c.perks.interactables]) {
      if (item.enabled && !item.enabled(ctx)) continue;
      const delta = item.origin.map((n, i) => n - eye[i]), d = Math.hypot(...delta);
      if (d > (item.radius ?? 96) || d >= distance || delta.reduce((n, v, i) => n + v * forward[i], 0) / Math.max(1, d) < (item.minFacing ?? .5)) continue;
      const trace = clip.trace({ start: eye, end: item.origin, mask: 1 });
      if (trace.startSolid || trace.fraction < .9 && trace.entity !== 'brush:' + item.triggerModel) continue;
      nearest = item; distance = d;
    }
    if (!nearest) return;
    c.hint = nearest.hint?.(ctx) ?? nearest.label;
    if (!command.pressed?.use) return;
    if (nearest.kind === 'pack-a-punch' && pap.state.phase !== 'idle' && papOwner !== p.id || nearest.kind === 'mystery-box' && box.state.phase !== 'idle' && boxOwner !== p.id) { c.hint = 'Another player is using this'; return; }
    const result = nearest.use(ctx);
    if (result.bought && result.kind === 'box') boxOwner = p.id;
    if (result.bought && result.kind === 'pap') papOwner = p.id;
    if (result.bought && result.kind === 'teleporter' && result.step === 'teleport') {
      passengers = players.filter(q => q.health > 0 && Math.hypot(...position(q).position.map((n, i) => n - map.teleporter.core.origin[i])) <= 160);
    }
    emit('purchase', { player: p.id, kind: nearest.kind, result });
    if (!result.bought) c.hint = result.reason === 'no_money' ? 'Not enough points' : result.reason === 'need_power' ? 'Turn on the power first' : 'Not available right now';
  }
  ai = await aiFactory({ paths: aiData.paths, map, aiData, random, trace: r => clip.trace(r), barriers, power, traps, zoneFlags: () => doors.flags,
    player: { state: () => null }, players: host.players, damageRemotePlayer: host.damagePlayer,
    economy: { points: startingPoints, add: awardAll }, awardPoints: (id, amount) => contexts.get(id)?.economy.add(amount),
    inventory: { maxAmmo() { for (const p of players) { p.inventory.maxAmmo(); contexts.get(p.id).offhand.maxAmmo(); } } }, box,
    on(name, fn) { if (!events.has(name)) events.set(name, []); events.get(name).push(fn); },
    emit(name, data) {
      if (name === 'round_start') {
        round = data.round;
        barriers.resetRound();
        for (const p of players) {
          const respawning = p.out === true;
          if (respawning) { for (const w of [...p.inventory.weapons]) p.inventory.take(w.name); p.inventory.give('m1911_zm'); p.movement.teleport(map.teleporter.theater[0].origin); contexts.get(p.id).offhand.equipFrags(); revive(p); }
          contexts.get(p.id).offhand.awardRound(round, { survivor: !respawning });
        }
      }
      emit(name, data);
    },
  }, { manageGameOver: false, players: players.length });
  return {
    hitTest: r => ai.hitTest(r), damageActor: (id, info) => ai.damageActor(id, info),
    canAct: p => !p.out && !p.reviveAt,
    playerDowned(p) {
      const c = contexts.get(p.id); c.grenades.cancel(); c.downAt = time; c.reviveProgress = 0;
      const { selfRevive } = c.perks.playerDowned(context(p)); p.maxHealth = 100;
      p.inventory.lastStand(); if (selfRevive) p.reviveAt = time + 8;
      emit('player_downed', { player: p.id, selfRevive });
    },
    filterCommand(p, command, dt) {
      const c = contexts.get(p.id);
      const pose = position(p);
      c.grenades.step(command, dt, pose, p.health > 0 && !p.inventory.drinking && !pose.mantling && (!pose.dive || pose.dive === 'none') && ['ready', 'firing'].includes(p.inventory.state.phase));
      c.useHeld = command.use ? c.useHeld + dt : 0;
      if (p.health <= 0) return { ...command, moveX: command.moveX * .3, moveY: command.moveY * .3, stance: 'prone', sprint: false, jumpRequested: false, diveRequested: false, slideRequested: false, use: false };
      if (c.grenades.busy) return { ...command, fire: false, ads: false, sprint: false, diveRequested: false, slideRequested: false, pressed: {} };
      return command;
    },
    step(dt) {
      time += dt; power.step(dt); curtain.step(dt); pap.step(dt);
      box.step(dt, context(players.find(p => p.id === boxOwner) ?? players[0]));
      throwables.step(dt);
      traps.step(dt, { players: players.map(p => ({ player: { ...position(p), id: p.id, health: p.health, downed: p.health <= 0 }, perks: contexts.get(p.id).perks, damagePlayer: amount => host.damagePlayer(p.id, amount) })) });
      for (const event of teleporter.step(dt, { teleportPlayer(origin, angles) {
        const destinations = [map.teleporter.projection, map.teleporter.bonus, map.teleporter.theater].find(list => list.some(d => d.origin.every((n, i) => n === origin[i]))) ?? [];
        passengers.forEach((p, index) => { if (!p.out) p.movement.teleport(destinations[index % destinations.length]?.origin ?? origin); });
      } })) emit(event.name, event.data);
      doors.step(dt, { touching: piece => players.some(p => !p.out && clip.touching('brush:' + piece.model, position(p).position, [-15, -15, 0], [15, 15, 70])) });
      // Board animation advances once globally. Repairs are serialized to one
      // holder per tick, avoiding a multiplied clock with a larger party.
      const repairing = players.find(p => p.id === repairOwner) ?? players.find(p => p.health > 0 && contexts.get(p.id).useHeld > .25);
      barriers.step(dt, repairing ? { ...context(repairing), holdingUse: repairing.health > 0 && contexts.get(repairing.id).useHeld > .25, speedCola: contexts.get(repairing.id).perks.has('specialty_fastreload') } : {});
      repairOwner = barriers.state.rebuilding ? repairing.id : null;
      for (const p of players) {
        const c = contexts.get(p.id);
        if (p.reviveAt && time >= p.reviveAt) revive(p);
        if (p.health <= 0 && !p.out && !p.reviveAt) {
          const pos = position(p).position;
          const helper = players.find(q => q.id !== p.id && q.health > 0 && q.command?.use && Math.hypot(...position(q).position.map((n, i) => n - pos[i])) <= 80 && visible(position(q).position.map((n, i) => n + (i === 2 ? 30 : 0)), pos.map((n, i) => n + (i === 2 ? 20 : 0))));
          c.reviveProgress = helper ? c.reviveProgress + dt : 0;
          c.reviveDuration = helper && contexts.get(helper.id).perks.has('specialty_quickrevive') ? 2 : 5;
          if (helper && c.reviveProgress >= c.reviveDuration) revive(p, helper.id);
          else if (time - c.downAt >= 45) { p.out = true; emit('player_bled_out', { player: p.id }); }
        }
        c.perks.player.health = p.health;
        if (p.health > 0) { c.perks.step(dt, context(p)); p.maxHealth = c.perks.player.maxHealth; interact(p, p.command ?? { yaw: 0, pitch: 0 }); }
      }
      syncSolids(); ai.step(dt);
    },
    playerSnapshot(id) { const c = contexts.get(id); return { points: c.economy.points, perks: c.perks.owned, offhand: c.offhand.all, hint: c.hint, reviveProgress: c.reviveProgress, reviveDuration: c.reviveDuration ?? 5, grenade: c.grenades.state }; },
    snapshot() { return { ...ai.snapshot(), power: power.on, curtain: curtain.state, curtainPoses: curtain.poses(), doors: doors.groups.flatMap(g => g.pieces.map(p => ({ model: p.model, ...p.pose, solid: p.solid }))), boards: barriers.windows.flatMap(w => w.chunks.map(c => ({ model: c.model, ...c.pose, state: c.state }))), box: box.view(), pap: pap.view(), perks: contexts.get(players[0].id).perks.view(), traps: traps.view(), teleporter: teleporter.state, powerups: ai.state.powerups, throwables: throwables.live }; },
    dispose() { ai.dispose(); },
  };
}
