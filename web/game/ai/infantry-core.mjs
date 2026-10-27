// Infantry brain shared by Survival, campaign and DiRECTOR actors: perception
// (budgeted line-of-sight traces), reaction time, burst fire with an accuracy
// model, firing positions chosen from the original path graph, grenades and
// melee. The Wii AI scripts for MW3/WaW soldiers are compiled into the
// executables (no GSC source on the discs), so the behaviour values below are
// BORROWED from the PC IW/Treyarch AI defaults and are marked as such.
import { actorStepSize, stepOnStairs, stairCandidate, advanceStairBake, routePoint, arriveRoute, noteActorStuck } from './stair-step.mjs';

export const INFANTRY = Object.freeze({
  runSpeed: 175, walkSpeed: 75, // BORROWED: IW SP AI run/walk speeds (u/s), scaled by the enemy type's speed column
  eyeHeight: 60, crouchEyeHeight: 40,
  reaction: [.35, .75], // BORROWED: delay from first sight to first shot
  baseAccuracy: .32, // BORROWED: per-shot hit chance at point blank before modifiers
  burstPause: [.45, 1.2], // BORROWED: pause between bursts
  reposition: [4, 8], // BORROWED: seconds at a firing position before moving
  meleeRange: 64, meleeDamage: 50, meleeCooldown: 1.2, // BORROWED: IW AI melee
  moveFireRange: 700, // BORROWED: IW AI fire while moving only within this range
  playerGrenadeTime: [20, 30], // BORROWED: MW3 _gameskill.gsc regular playerGrenadeBaseTime 20 + playerGrenadeRangeTime 10 (shared by all AI)
  playerInvulnerable: .35, // BORROWED: MW3 _gameskill.gsc regular invulTime_preShield (s of bullet immunity after a hit on the player)
  grenade: { cooldown: [9, 16], minDist: 250, maxDist: 900, fuse: 3.5, flight: 1.2, radius: 256, inner: 130, outer: 20 }, // BORROWED: frag (IW5 MP frag_grenade_mp)
  sightRange: 2400,
});
// BORROWED: PC MW3 weapon fire values as used by AI (damage per bullet to the
// player at the regular difficulty, fire interval, burst sizes, magazine).
export const AI_WEAPONS = Object.freeze({
  iw5_1887_mp: { damage: 18, pellets: 6, fireTime: 1.05, burst: [1, 1], clip: 7, reload: 3, range: 700, preferred: 250 },
  iw5_usas12_mp: { damage: 14, pellets: 6, fireTime: .22, burst: [2, 4], clip: 6, reload: 2.8, range: 700, preferred: 280 },
  iw5_mp5_mp: { damage: 20, fireTime: .075, burst: [3, 6], clip: 30, reload: 2.2, range: 1500, preferred: 450 },
  iw5_m9_mp: { damage: 18, fireTime: .06, burst: [3, 7], clip: 32, reload: 2.2, range: 1300, preferred: 400 },
  iw5_pp90m1_mp: { damage: 18, fireTime: .06, burst: [3, 7], clip: 44, reload: 2.4, range: 1300, preferred: 400 },
  iw5_ak47_mp: { damage: 28, fireTime: .1, burst: [2, 5], clip: 30, reload: 2.5, range: 2400, preferred: 700 },
  iw5_acr_mp: { damage: 26, fireTime: .08, burst: [3, 5], clip: 30, reload: 2.4, range: 2400, preferred: 700 },
  iw5_fad_mp: { damage: 26, fireTime: .067, burst: [3, 6], clip: 30, reload: 2.4, range: 2400, preferred: 700 },
  iw5_m16_mp: { damage: 28, fireTime: .07, burst: [3, 3], clip: 30, reload: 2.4, range: 2400, preferred: 750 },
  iw5_m60jugg_mp: { damage: 26, fireTime: .09, burst: [8, 16], clip: 100, reload: 4, range: 2000, preferred: 500 },
  default: { damage: 22, fireTime: .1, burst: [2, 4], clip: 30, reload: 2.4, range: 2000, preferred: 600 },
});
const rnd = (random, [a, b]) => a + (b - a) * random();
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const yawTo = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
const angleDiff = (a, b) => { let d = (b - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };

// env: { graph, allow(from, link), trace(request) (budgeted, may return null),
//        target() -> {position, eyeHeight, velocity, stance, downed} | null,
//        damageTarget(amount, info), emit(event, data), random(), claimed: Set of node indices,
//        grenades: array the owner simulates (see stepGrenades) }
export function createInfantry(env, def, { origin, yaw = 0, id }) {
  const weapon = AI_WEAPONS[def.weapon] ?? (def.kind === 'juggernaut' ? AI_WEAPONS.iw5_m60jugg_mp : AI_WEAPONS.default);
  const a = {
    id, def, kind: def.kind ?? 'soldier', weapon, pos: origin.slice(), yaw, health: def.health, maxHealth: def.health,
    state: 'move', stance: 'stand', path: null, pathIndex: 0, node: env.graph.nearest(origin, { maxDist: 600, maxDz: 120 }), goalNode: -1,
    seen: false, seenAt: -Infinity, lostAt: 0, reactionAt: Infinity, losAt: -1, los: false,
    burstLeft: 0, nextShot: 0, ammo: weapon.clip, reloadUntil: 0, positionUntil: 0, repathAt: 0,
    grenadeAt: env.time() + rnd(env.random, INFANTRY.grenade.cooldown), meleeAt: 0, aimStart: 0,
    anim: { move: 'idle', stance: 'stand', aim: null, fire: false, reload: false, throwGrenade: false, melee: false, pain: false, death: null },
  };
  return a;
}

function eye(a) { return [a.pos[0], a.pos[1], a.pos[2] + (a.stance === 'crouch' ? INFANTRY.crouchEyeHeight : INFANTRY.eyeHeight)]; }
const targetPoint = t => [t.position[0], t.position[1], t.position[2] + (t.stance === 'crouch' ? 32 : t.stance === 'prone' ? 12 : 48)];

function lineOfSight(env, from, to) {
  const t = env.trace({ start: from, end: to, mask: 1 });
  return t ? t.fraction >= .999 && !t.startSolid : null; // null: no budget this tick
}

// Picks a firing position: graph nodes near the preferred range with sight of
// the target, not claimed by another soldier. Checks at most `budget` nodes.
function chooseFiringNode(env, a, target, budget = 3) {
  const tp = targetPoint(target), pref = a.weapon.preferred, candidates = env.graph.nearest(target.position, { maxDist: Math.min(a.weapon.range, 1600), maxDz: 160, limit: 60 });
  const scored = candidates.filter(i => !env.claimed.has(i) && !a.badGoals?.has(i)).map(i => {
    const o = env.graph.nodes[i].origin, d = d2(o, target.position);
    return { i, score: Math.abs(d - pref) + d2(o, a.pos) * .35 + (d < 160 ? 400 : 0) };
  }).sort((x, y) => x.score - y.score);
  for (const c of scored.slice(0, budget)) {
    const o = env.graph.nodes[c.i].origin, v = lineOfSight(env, [o[0], o[1], o[2] + INFANTRY.eyeHeight], tp);
    if (v) return c.i;
  }
  return scored.length ? -2 : -1; // -2: retry next tick, -1: nothing near
}

function hitChance(a, target, dist, time) {
  const moving = Math.hypot(...(target.velocity ?? [0, 0, 0]).slice(0, 2)) > 60, aimFor = time - a.aimStart;
  const distF = Math.max(.15, 1 - Math.max(0, dist - 200) / (a.weapon.range * 1.25));
  const p = INFANTRY.baseAccuracy * (a.def.accuracy ?? 1) * distF * (moving ? .6 : 1) * (target.stance === 'crouch' ? .8 : target.stance === 'prone' ? .6 : 1) * Math.min(1, .45 + aimFor / 2.5) * (a.state === 'move' ? .6 : 1);
  return Math.min(.92, Math.max(.02, p));
}

function fire(env, a, target, time) {
  const w = a.weapon, from = eye(a), tp = targetPoint(target), dist = d3(from, tp);
  const pellets = w.pellets ?? 1; let damage = 0;
  for (let k = 0; k < pellets; k++) if (env.random() < hitChance(a, target, dist, time) * (pellets > 1 ? Math.max(.2, 1 - dist / w.range) : 1)) damage += w.damage;
  const missed = !damage;
  // Misses land beside the target (tracers / impacts for the game).
  const end = missed ? tp.map((v, k) => v + (k < 2 ? (env.random() - .5) * 64 : (env.random() - .3) * 32)) : tp;
  env.emit('ai_fire', { actorId: a.id, weapon: a.def.weapon, start: from, end, hit: !missed });
  // _gameskill player invulnerability: after a bullet hit, AI bullets do not hurt the player for invulTime.
  const shielded = target.isPlayer !== false && (target.id === undefined || target.id === 'local' || target.remote) && !target.actor && time < (env.playerInvulUntil?.[target.id ?? 'local'] ?? 0);
  if (!missed && !shielded) { (env.playerInvulUntil ??= {}); if (!target.actor) env.playerInvulUntil[target.id ?? 'local'] = time + INFANTRY.playerInvulnerable; env.damageTarget(damage, { attacker: a.kind + ':' + a.id, mod: pellets > 1 ? 'MOD_PISTOL_BULLET' : 'MOD_RIFLE_BULLET', point: from, direction: tp.map((v, k) => v - from[k]) }, target); }
  a.ammo--;
}

// A fresh path starts at the last node reached; skip it when it is behind.
const startIndex = (env, a, path) => path && path.length > 1 && d2(a.pos, env.graph.nodes[path[1]].origin) < d2(env.graph.nodes[path[0]].origin, env.graph.nodes[path[1]].origin) ? 1 : 0;
function face(a, yaw, dt, rate = 300) { const d = angleDiff(a.yaw, yaw), m = rate * dt; a.yaw += Math.abs(d) <= m ? d : Math.sign(d) * m; }
function moveToward(env, a, p, speed, dt, { stair = false } = {}) {
  const dx = p[0] - a.pos[0], dy = p[1] - a.pos[1], dist = Math.hypot(dx, dy); if (dist < 1e-3) return 0;
  const step = Math.min(dist, speed * dt), f = step / dist;
  const gap = Math.abs(p[2] - a.pos[2]);
  let next = [a.pos[0] + dx * f, a.pos[1] + dy * f, a.pos[2] + (p[2] - a.pos[2]) * f];
  // Optional. Multiplayer bots slide this step on the player hull. Campaign
  // and Survival leave it unset and keep the straight step, with a stair
  // probe when the floor changes by more than a curb.
  if (env.resolveMove) { const moved = env.resolveMove(a, a.pos, next); if (Array.isArray(moved) && moved.length >= 3 && moved.every(Number.isFinite)) next = moved; }
  else if (stair && gap > 8 && typeof env.trace === 'function') {
    const stepped = stepOnStairs(env.trace, a.pos, p, { stepSize: actorStepSize(env), distance: step });
    if (stepped?.traced) {
      if (stepped.blocked) { a.stairBlocked = (a.stairBlocked ?? 0) + 1; return dist; }
      next = stepped.position; a.stairBlocked = 0;
    }
  }
  a.pos[0] = next[0]; a.pos[1] = next[1]; a.pos[2] = next[2];
  return dist - step;
}
function followPath(env, a, speed, dt) {
  if (!a.path) return true;
  const stepSize = actorStepSize(env);
  while (a.pathIndex < a.path.length) {
    const n = a.path[a.pathIndex], o = env.graph.nodes[n].origin;
    const prev = a.path[a.pathIndex - 1] ?? a.node, link = prev >= 0 ? env.graph.linkTo?.(prev, n) : null;
    if (link && !link.negotiation && link.steps === undefined && typeof env.trace === 'function' && stairCandidate(env.graph.nodes[prev]?.origin, o, stepSize)) advanceStairBake(env.trace, link, env.graph.nodes[prev].origin, o, stepSize);
    const route = routePoint(a, link, o, n);
    if (d2(a.pos, route.point) < 14) {
      if (route.via && !arriveRoute(a, route.steps)) continue;
      a.node = n; a.pathIndex++; a.routeVia = 0; a.routeLink = null; continue;
    }
    // On a negotiation link (wall_hop, jumpdown_40/56/96, wall_over_40, trench_jump_out ...) the visual
    // actor gets the node's animscript as its traverse; the move itself is the timed lerp below (height included).
    const holding = !route.via && link && !link.negotiation && link.steps === undefined && !!stairCandidate(env.graph.nodes[prev]?.origin, o, stepSize) && Math.abs(o[2] - a.pos[2]) > stepSize;
    if (holding) return false;
    a.anim.traverse = link?.negotiation ? env.graph.nodes[prev]?.animscript ?? 'traverse' : null;
    moveToward(env, a, route.point, speed, dt, { stair: !link?.negotiation && (route.via || Array.isArray(link?.steps) || Math.abs(o[2] - a.pos[2]) > 8) });
    return false;
  }
  a.path = null; return true;
}

// One 60 Hz step; returns the animation request for the visual actor.
export function stepInfantry(env, a, dt) {
  // A target with targetable === false (the DiRECTOR player) is never perceived, aimed at, chased or meleed.
  const time = env.time(), raw = env.target(a), t = raw?.targetable === false ? null : raw, anim = a.anim; // the target may differ per actor (campaign teams)
  const allow = (from, link) => {
    if (a.avoid && time < a.avoid.until && from === a.avoid.from && link.to === a.avoid.to) return false;
    return !env.allow || env.allow(from, link);
  };
  anim.fire = false; anim.throwGrenade = false; anim.melee = false; anim.pain = false;
  if (a.state === 'dead') return anim;
  if (!t || t.downed) {
    anim.aim = null;
    // No enemy: still follow an assigned node (color orders, go_to_node).
    if (Number.isInteger(a.fixedGoal) && a.fixedGoal >= 0) {
      if (a.goalNode !== a.fixedGoal || (!a.path && a.node !== a.fixedGoal && time >= (a.noPathUntil ?? 0))) { a.goalNode = a.fixedGoal; a.path = env.graph.findPath(a.node >= 0 ? a.node : env.graph.nearest(a.pos), a.fixedGoal, { allow }); a.pathIndex = startIndex(env, a, a.path); if (!a.path) a.noPathUntil = time + 1; }
      const arrived = followPath(env, a, INFANTRY.runSpeed * (a.def.speed ?? 1) * .8, dt); anim.move = arrived ? 'idle' : 'run';
      if (a.path) { const n = a.path[a.pathIndex]; if (n !== undefined) face(a, yawTo(a.pos, env.graph.nodes[n].origin), dt); }
      return anim;
    }
    anim.move = 'idle'; return anim;
  }
  const tp = targetPoint(t), from = eye(a), dist = d3(from, tp);
  // Perception: a sight trace every 0.2 s within sight range.
  if (time - a.losAt > .2 && dist < (a.sightRange ?? INFANTRY.sightRange)) { const v = lineOfSight(env, from, tp); if (v !== null) { a.losAt = time; a.los = v; } }
  if (dist >= (a.sightRange ?? INFANTRY.sightRange)) a.los = false;
  if (a.los) { if (!a.seen) { a.seen = true; a.reactionAt = time + rnd(env.random, a.reaction ?? INFANTRY.reaction); a.aimStart = time; } a.seenAt = time; }
  else if (a.seen && time - a.seenAt > 1.5) { a.seen = false; a.reactionAt = Infinity; }
  const speed = (a.kind === 'juggernaut' ? INFANTRY.walkSpeed : INFANTRY.runSpeed) * (a.def.speed ?? 1);
  // Melee when the target is in reach.
  if (d2(a.pos, t.position) < INFANTRY.meleeRange && Math.abs(t.position[2] - a.pos[2]) < 64 && time >= a.meleeAt) {
    a.meleeAt = time + INFANTRY.meleeCooldown; anim.melee = true;
    env.damageTarget(INFANTRY.meleeDamage, { attacker: a.kind + ':' + a.id, mod: 'MOD_MELEE', point: from }, t);
  }
  // Grenades: target in range and either hidden or stationary for a while.
  const g = INFANTRY.grenade;
  // _gameskill player grenade timer: grenades thrown AT A PLAYER share one timer across all AI, so a player
  // faces one frag at a time every 20-30 s on regular instead of a volley (AI-vs-AI throws are not limited).
  const atPlayer = !t.actor, playerGrenadeOk = !atPlayer || time >= (env.playerGrenadeAt ?? 0);
  if (a.def.altWeapon === 'fraggrenade' && playerGrenadeOk && time >= a.grenadeAt && d2(a.pos, t.position) > g.minDist && d2(a.pos, t.position) < g.maxDist && (time - a.seenAt < 4)) {
    a.grenadeAt = time + rnd(env.random, g.cooldown); anim.throwGrenade = true;
    if (atPlayer) env.playerGrenadeAt = time + rnd(env.random, INFANTRY.playerGrenadeTime);
    const land = [t.position[0] + (env.random() - .5) * 128, t.position[1] + (env.random() - .5) * 128, t.position[2]];
    env.grenades.push({ owner: a.id, from, to: land, thrown: time, explodeAt: time + g.fuse, kind: 'frag' });
    env.emit('ai_grenade', { actorId: a.id, from, to: land, fuse: g.fuse });
  }
  // Reloading.
  if (a.reloadUntil > time) { anim.reload = true; anim.move = 'idle'; return anim; }
  anim.reload = false;
  if (a.ammo <= 0) { a.ammo = a.weapon.clip; a.reloadUntil = time + a.weapon.reload; anim.reload = true; return anim; }
  // Choose / keep a firing position.
  // Re-plan only without a route, or when the target moved well away from
  // where the current firing position was chosen for.
  // Without a route, plan again at most once a second: failed A* searches over a whole level graph every
  // tick took the Makin mission run to 7 ms per step.
  const replan = (!a.path && time >= (a.noPathUntil ?? 0)) || (a.path && time >= a.repathAt && (!a.goalFor || d2(a.goalFor, t.position) > 250));
  // An assigned node (campaign color orders / go_to_node targets) overrides firing-position choice.
  if (Number.isInteger(a.fixedGoal) && a.fixedGoal >= 0 && a.goalNode !== a.fixedGoal) {
    if (a.goalNode >= 0) env.claimed.delete(a.goalNode);
    a.goalNode = a.fixedGoal; a.state = 'move'; a.path = env.graph.findPath(a.node >= 0 ? a.node : env.graph.nearest(a.pos), a.fixedGoal, { allow }); a.pathIndex = startIndex(env, a, a.path); a.repathAt = Infinity;
  }
  if (a.state === 'move' && replan && !(Number.isInteger(a.fixedGoal) && a.fixedGoal >= 0)) {
    const n = chooseFiringNode(env, a, t);
    if (n >= 0) {
      if (a.goalNode >= 0) env.claimed.delete(a.goalNode);
      a.goalNode = n; env.claimed.add(n); a.repathAt = time + 3; a.goalFor = t.position.slice();
      a.path = env.graph.findPath(a.node >= 0 ? a.node : env.graph.nearest(a.pos), n, { allow }); a.pathIndex = startIndex(env, a, a.path);
      // Unreachable from here (another part of the graph): never pick it again; close in meanwhile.
      if (!a.path) { env.claimed.delete(n); a.goalNode = -1; (a.badGoals ??= new Set()).add(n); if (env.graph.findPath(a.node >= 0 ? a.node : env.graph.nearest(a.pos), env.graph.nearest(t.position, { maxDist: 600, maxDz: 160 }), { allow }) === null) { a.state = 'engage'; a.positionUntil = time + 3; a.noPathUntil = time + 3; } }
    }
    if (!a.path && n < 0) {
      // Nothing near, or no firing spot in sight yet (-2): walk the graph toward the target
      // and look for a firing spot again shortly (big open maps left squads idle at their spawn).
      const goal = env.graph.nearest(t.position, { maxDist: 600, maxDz: 160 });
      a.path = env.graph.findPath(a.node >= 0 ? a.node : env.graph.nearest(a.pos), goal, { allow }); a.pathIndex = startIndex(env, a, a.path); a.repathAt = time + (n === -2 ? 1 : 2);
      // No route at all from here (an isolated floor, e.g. a stilt hut): hold and fight from where it stands, re-checking every 3 s.
      if (!a.path) { a.state = 'engage'; a.positionUntil = time + 3; a.noPathUntil = time + 3; }
    }
  }
  if (a.state === 'move' && replan && !a.path) a.noPathUntil = time + 1;
  if (a.state === 'move') {
    const arrived = followPath(env, a, a.seen ? speed * .6 : speed, dt);
    if (!arrived && (a.stairBlocked ?? 0) >= 8 && noteActorStuck(a, time)) {
      const idx = a.path?.[a.pathIndex];
      const prev = a.pathIndex > 0 ? a.path[a.pathIndex - 1] : a.node;
      if (prev >= 0 && idx !== undefined && prev !== idx) a.avoid = { from: prev, to: idx, until: time + 1.5 };
      a.path = null; a.stairBlocked = 0; a.routeVia = 0; a.routeLink = null; a.noPathUntil = 0; a.repathAt = time;
    }
    anim.move = arrived ? 'idle' : a.seen ? 'walk' : 'run';
    if (arrived && a.goalNode >= 0) { a.state = 'engage'; a.positionUntil = time + rnd(env.random, INFANTRY.reposition); a.stance = env.random() < .5 ? 'crouch' : 'stand'; }
  } else if (a.state === 'engage') {
    anim.move = 'idle';
    const holding = Number.isInteger(a.fixedGoal) && a.fixedGoal >= 0;
    if (!holding && (time >= a.positionUntil || (!a.seen && time - a.seenAt > 2.5))) { a.state = 'move'; a.stance = 'stand'; a.repathAt = 0; }
  }
  anim.stance = a.stance;
  // Aim and fire bursts while the target is seen and the reaction time passed.
  if (a.seen) {
    face(a, yawTo(a.pos, t.position), dt, a.yawRate ?? 300);
    anim.aim = { yaw: yawTo(from, tp), pitch: Math.atan2(tp[2] - from[2], d2(from, tp)) * 180 / Math.PI };
    // Run-and-gun only up close (BORROWED IW AI: moving soldiers hold fire beyond ~700); at range they fire from a position.
    if (time >= a.reactionAt && dist < a.weapon.range && !(a.state === 'move' && dist > INFANTRY.moveFireRange) && Math.abs(angleDiff(a.yaw, yawTo(a.pos, t.position))) < 20 && time >= a.nextShot) {
      if (a.burstLeft <= 0) { a.burstLeft = Math.round(rnd(env.random, a.weapon.burst)); }
      fire(env, a, t, time); anim.fire = true; a.burstLeft--;
      a.nextShot = time + (a.burstLeft > 0 ? a.weapon.fireTime : a.weapon.fireTime + rnd(env.random, INFANTRY.burstPause));
    }
  } else { anim.aim = null; if (a.path) { const n = a.path[a.pathIndex]; if (n !== undefined) face(a, yawTo(a.pos, env.graph.nodes[n].origin), dt); } }
  return anim;
}

// Actor avoidance for infantry: bodies (radius 16) never share a spot. Squads
// sent to one node (go_to_node, color nodes) spread around it instead of
// stacking; exact overlaps split along an id-seeded direction.
export function separateInfantry(list, dt, radius = 16) {
  const live = list.filter(a => a.state !== 'dead'), min = radius * 2;
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j]; if (Math.abs(a.pos[2] - b.pos[2]) > 48) continue;
    let dx = b.pos[0] - a.pos[0], dy = b.pos[1] - a.pos[1], d = Math.hypot(dx, dy); if (d >= min) continue;
    if (d < 1e-3) { const r = (a.id * 7 + b.id * 13) * 2.399963; dx = Math.cos(r); dy = Math.sin(r); d = 1; } else { dx /= d; dy /= d; }
    const push = Math.min(6, (min - d) * Math.min(1, dt * 12)) / 2;
    a.pos[0] -= dx * push; a.pos[1] -= dy * push; b.pos[0] += dx * push; b.pos[1] += dy * push;
  }
}

export function killInfantry(env, a, info = {}) {
  if (a.state === 'dead') return;
  a.state = 'dead'; a.health = 0; a.anim.death = { yaw: a.yaw, mod: info.mod ?? 'MOD_UNKNOWN' };
  if (a.goalNode >= 0) env.claimed.delete(a.goalNode);
}

// Frag grenades: explode at the fuse with linear falloff over the radius.
export function stepGrenades(env, list) {
  const time = env.time(), g = INFANTRY.grenade;
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i]; if (time < n.explodeAt) continue;
    list.splice(i, 1);
    const radius = n.radius ?? g.radius, inner = n.inner ?? g.inner, outer = n.outer ?? g.outer;
    env.emit('ai_explosion', { origin: n.to, radius, kind: n.kind });
    for (const t of env.targets ? env.targets() : [env.target()]) {
    if (t?.targetable === false) continue;
    if (!t || t.downed) continue;
    const d = d3(n.to, [t.position[0], t.position[1], t.position[2] + 32]);
    if (d > radius) continue;
    const clear = lineOfSight(env, [n.to[0], n.to[1], n.to[2] + 8], [t.position[0], t.position[1], t.position[2] + 32]);
    if (clear === false) continue;
    env.damageTarget(Math.round(inner + (outer - inner) * d / radius), { attacker: 'grenade:' + n.owner, mod: 'MOD_GRENADE_SPLASH', point: n.to }, t);
    }
  }
}
