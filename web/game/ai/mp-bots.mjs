// Multiplayer bots (TDM / FFA) for the ai-hooks.mjs contract, on the shared infantry brain
// (infantry-core.mjs) and the original Black Ops MP path graphs (the survival packs:
// build/ai-survival-pack-<map>.json, GameWorldMp pathnodes). Host-authoritative: the host
// steps every bot and relays snapshot(); humans come from world.player + world.players(),
// hits on remote humans go through world.damageRemotePlayer.
//
// The Wii BO1 bot scripts (Combat Training, maps/mp/bots/_bot*.gsc) are compiled into the
// executable (no GSC source on the disc), so the tier values below are APPROXIMATED from the
// PC BO1 Combat Training tiers (recruit / regular / hardened) and marked per value.
import { createPathGraph } from './path-graph.mjs';
import { createInfantry, stepInfantry, killInfantry, stepGrenades, separateInfantry, INFANTRY } from './infantry-core.mjs';
import { infantryAnimState } from './infantry-visual.mjs';
import { originalMultiplayerSpawns } from '../../runtime/native-mp-ents.mjs';
import { createObjective, OBJECTIVE_RULES } from './mp-objectives.mjs';
import { slideBotMove, strafeWish, clampToDisc, pickCoverNode, pickDetourNode } from './mp-bot-combat.mjs';
import { actorStepSize } from './stair-step.mjs';
import { botAppearance } from '../bot-cosmetics.mjs';

export const BOT_DIFFICULTY = Object.freeze({
  // reaction: s from first sight to first shot; accuracy: x INFANTRY.baseAccuracy; fov: degrees a bot
  // notices enemies in (always within `aware` units or when shot); sight: max notice range; yawRate: deg/s.
  // strafe u/s, strafeEvery seconds before reversing, reposition seconds on a firing spot.
  recruit: { reaction: [.6, 1.1], accuracy: .55, fov: 100, aware: 250, sight: 1800, yawRate: 180, grenades: false, strafe: 55, strafeEvery: [1.3, 2.2], reposition: [3.2, 5.4] }, // APPROXIMATED: BO1 PC Combat Training "Recruit"
  regular: { reaction: [.35, .7], accuracy: .85, fov: 120, aware: 350, sight: 2600, yawRate: 300, grenades: true, strafe: 110, strafeEvery: [.7, 1.25], reposition: [1.4, 2.6] }, // APPROXIMATED: BO1 PC Combat Training "Regular"
  hardened: { reaction: [.2, .45], accuracy: 1.15, fov: 140, aware: 450, sight: 3400, yawRate: 420, grenades: true, strafe: 150, strafeEvery: [.4, .85], reposition: [.7, 1.4] }, // APPROXIMATED: BO1 PC Combat Training "Hardened"
});
// BO1 MP loadout guns as AI weapons (damage per bullet to a 100-health player).
// APPROXIMATED from PC BO1 weapon tables (max damage, fire interval, magazine, reload).
export const BOT_WEAPONS = Object.freeze({
  famas_mp: { damage: 40, fireTime: .08, burst: [3, 6], clip: 30, reload: 2.6, range: 2600, preferred: 750 },
  ak74u_mp: { damage: 35, fireTime: .067, burst: [3, 7], clip: 30, reload: 2.3, range: 1600, preferred: 450 },
  m16_mp: { damage: 40, fireTime: .06, burst: [3, 3], clip: 30, reload: 2.4, range: 2600, preferred: 800 },
  mp5k_mp: { damage: 35, fireTime: .06, burst: [3, 7], clip: 30, reload: 2.1, range: 1400, preferred: 400 },
  spas_mp: { damage: 25, pellets: 8, fireTime: 1, burst: [1, 1], clip: 8, reload: 3.2, range: 650, preferred: 220 },
});
export const MP_RULES = Object.freeze({
  tdm: { scoreLimit: 75, timeLimit: 600 }, // BO1 TDM: 7500 points at 100 per kill, 10 min
  ffa: { scoreLimit: 30, timeLimit: 600 }, // BO1 FFA: 30 kills (1500 points at 50), 10 min
  respawnDelay: 5, // APPROXIMATED: killcam + respawn wait
  health: 100, regenDelay: 5, regenRate: 20, // BORROWED: BO1 MP player health / regen (s, hp/s)
  spawnSafe: 800, // a respawn point with an enemy closer than this or in sight is a last resort
});

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const yawTo = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
const angleDiff = (a, b) => { let d = (b - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };
const NAMES = ['Ash', 'Bishop', 'Crow', 'Dutch', 'Echo', 'Fox', 'Gunner', 'Hawk', 'Ivan', 'Jackal', 'Knox', 'Lynx', 'Moss', 'Nails', 'Otter', 'Pike', 'Quill', 'Rook'];

export async function loadMpBotData(map, fetcher = fetch) {
  const r = await fetcher(`/build/ai-survival-pack-${map}.json`, { cache: 'no-store' }); if (!r.ok) throw new Error(`No MP path pack for ${map}.`);
  return { pack: await r.json() };
}

// options: { mode: 'tdm'|'ffa'|'dom'|'sd'|'hq' (objective modes need entities), lobbySize: 12, difficulty: 'regular' | [per bot], entities (original MP ents for spawns),
//            data: { pack }, weapons: [...] }
export async function createMpBots(world, options = {}) {
  const map = options.map ?? world.mapId ?? 'mp_nuked', mode = options.mode ?? 'tdm', ffa = mode === 'ffa';
  const data = options.data ?? world.aiData ?? await loadMpBotData(map, options.fetcher ?? fetch);
  const random = world.random ?? Math.random, rules = { ...MP_RULES, ...MP_RULES[mode], ...OBJECTIVE_RULES[mode], ...options.rules };
  const objectiveMode = ['dom', 'sd', 'hq'].includes(mode);
  const graph = createPathGraph(world.paths ?? data.pack.paths, { ground: data.pack.nodeGround }), nodes = graph.nodes;
  const allow = (from, link) => true;
  // Spawns: the map's original MP spawns (TDM team starts + mp_tdm_spawn; FFA mp_dm_spawn), else the pack's.
  let spawns = null;
  if (options.entities) try { spawns = originalMultiplayerSpawns(options.entities, ffa ? 'ffa' : 'tdm'); } catch { spawns = null; }
  if (objectiveMode && !options.entities) throw new Error(`${mode} needs the map's original entities.`);
  spawns ??= { start: [], respawn: data.pack.spawns };
  let time = 0, traceBudget = options.traceBudget ?? 24, ended = false, winner = null;
  const trace = r => { if (!world.trace || traceBudget <= 0) return null; traceBudget--; try { return world.trace(r); } catch { return null; } };
  const emit = (e, p) => { try { world.emit?.(e, p); } catch (error) { console.error(error); } };
  const scores = ffa ? {} : { allies: 0, axis: 0 }, stats = {};
  const stat = id => (stats[id] ??= { kills: 0, deaths: 0 });

  // ---- humans ----
  function humans() {
    const list = [], s = world.player?.state?.();
    // A driver stays in the lobby count (targetable false) so filling slots does not spawn a replacement bot.
    if (s && s.role !== 'director') list.push({ ...s, id: 'local', team: s.team ?? 'allies', local: true, targetable: s.targetable !== false });
    for (const p of world.players?.() ?? []) if (p?.position && p.id !== 'local' && p.role !== 'director') list.push({ position: p.position, stance: p.stance ?? 'stand', velocity: p.velocity ?? [0, 0, 0], id: p.id, team: p.team ?? 'axis', downed: !!(p.downed || p.dead), remote: true, targetable: p.targetable !== false });
    return list;
  }

  // ---- bots ----
  const bots = new Map(), byHandle = new Map(), grenades = [], claimed = new Set();
  let nextId = 1, current = null; // the bot being stepped (env.target / damage attribution)
  const env = {
    graph, allow, trace, random, claimed, grenades, emit, time: () => time,
    resolveMove(a, from, to) {
      if (!world.trace) return to;
      const slid = slideBotMove(world.trace, from, to, a.stance ?? 'stand', false, actorStepSize(world));
      const want = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const got = Math.hypot(slid[0] - from[0], slid[1] - from[1]);
      a.moveBlocked = want > 0.8 && got < want * 0.4;
      return slid;
    },
    target: a => a?.botTarget ?? null,
    targets: () => combatants().filter(c => !c.downed),
    damageTarget(amount, info, target) {
      const from = info?.attacker?.match(/^(?:soldier|grenade):(\d+)$/)?.[1], attacker = from ? bots.get(Number(from)) : null;
      if (!target || (attacker && !ffa && attacker.team === target.team) || (attacker && target.botId === attacker.id)) return; // no friendly fire / self damage
      hurt(target, amount, { ...info, attackerId: attacker?.id ?? null });
    },
  };
  // Built once per step (perception asks for it per bot); dropped when someone dies or respawns.
  let combatantCache = null;
  function combatants() {
    if (combatantCache) return combatantCache;
    const list = humans().filter(h => h.targetable !== false).map(h => ({ ...h, actor: true }));
    for (const b of bots.values()) if (b.state !== 'dead') list.push({ position: b.pos, stance: b.stance, velocity: b.vel ?? [0, 0, 0], id: 'bot' + b.id, botId: b.id, team: b.team, actor: true });
    return (combatantCache = list);
  }
  function hurt(target, amount, info) {
    const killerKey = info.killer ?? (info.attackerId != null ? 'bot' + info.attackerId : null);
    if (target.botId) { const b = bots.get(target.botId); return b ? applyBotDamage(b, amount, { ...info, killer: killerKey }) : { killed: false }; }
    let r = null;
    try { r = target.remote ? world.damageRemotePlayer?.(target.id, amount, { ...info, killer: killerKey }) : world.player?.damage?.(amount, { ...info, killer: killerKey }); } catch (error) { console.error(error); }
    if (r && (r.killed || r.dead || r.health <= 0)) scoreKill(killerKey, target.id, target.team, info.weapon ?? '');
    return r ?? { killed: false };
  }
  function teamFor(i) { if (ffa) return 'bot' + i; const h = humans(), n = { allies: 0, axis: 0 }; for (const x of h) n[x.team] = (n[x.team] ?? 0) + 1; for (const b of bots.values()) n[b.team]++; return n.allies <= n.axis ? 'allies' : 'axis'; }
  function pickSpawn(team, first) {
    const own = objective?.spawns(team, first);
    const starts = own ? (first && own.length ? own : null) : !ffa && first ? spawns.start[team === 'allies' ? 0 : 1] : null;
    const pool = starts?.length ? starts : own?.length ? own : spawns.respawn;
    const enemies = combatants().filter(c => ffa ? c.team !== team : c.team !== team);
    // Score: far from the nearest enemy, a bit of random so bots do not share a point.
    const scored = pool.map(s => { const near = enemies.reduce((m, e) => Math.min(m, d3(e.position, s.origin)), 1e9); const taken = [...bots.values()].some(b => b.state !== 'dead' && d2(b.pos, s.origin) < 48); return { s, score: Math.min(near, 3000) + random() * 400 - (near < rules.spawnSafe ? 2000 : 0) - (taken ? 5000 : 0) }; }).sort((a, b) => b.score - a.score);
    return (starts?.length ? scored[Math.floor(random() * Math.min(3, scored.length))] : scored[0])?.s ?? pool[0];
  }
  const diffFor = i => { const d = Array.isArray(options.difficulty) ? options.difficulty[i % options.difficulty.length] : options.difficulty ?? 'regular'; return BOT_DIFFICULTY[d] ? d : 'regular'; };
  const weaponList = options.weapons ?? Object.keys(BOT_WEAPONS);
  function addBot(index) {
    const id = nextId++, team = teamFor(id), difficulty = diffFor(index), tier = BOT_DIFFICULTY[difficulty], weaponName = weaponList[Math.floor(random() * weaponList.length)];
    const def = { kind: 'soldier', health: rules.health, accuracy: tier.accuracy, weapon: weaponName, altWeapon: tier.grenades ? 'fraggrenade' : null, classname: team === 'axis' ? 'mp_bot_axis' : 'mp_bot_allies' };
    const s = pickSpawn(team, true), b = createInfantry(env, def, { origin: s.origin, yaw: s.angles?.[1] ?? 0, id });
    Object.assign(b, { team, name: NAMES[(id - 1) % NAMES.length] + (id > NAMES.length ? id : ''), difficulty, tier, weapon: { ...BOT_WEAPONS[weaponName] }, ammo: BOT_WEAPONS[weaponName].clip,
      reaction: tier.reaction, yawRate: tier.yawRate, sightRange: tier.sight, lastHurt: -Infinity, respawnAt: 0, roam: -1, prevPos: s.origin.slice(), vel: [0, 0, 0],
      appearance: botAppearance(index), strafeSide: index % 2 === 0 ? 1 : -1, stuckFor: 0, moveBlocked: false,
      perceiveAt: time + random() * .3, thinkAt: time + random() * .3 }); // staggered: 12 bots do not all trace and plan on one tick
    combatantCache = null;
    b.teamSlot = [...bots.values()].filter(o => o.team === team).length; // its place in the team (objective spread)
    bots.set(id, b); stat('bot' + id); spawnVisual(b); return b;
  }
  function spawnVisual(b) {
    if (!world.infantry?.spawn) return;
    world.infantry.spawn({ kind: 'soldier', classname: b.def.classname, weapon: b.def.weapon, origin: b.pos, yaw: b.yaw, team: b.team, name: b.name, appearance: b.appearance }).then(h => { if (b.removed) { h.remove(); return; } b.handle = h; byHandle.set(h.id, b); }, e => console.error('Bot actor failed to spawn.', e));
  }
  function respawn(b) {
    const s = pickSpawn(b.team, !!b.roundSpawn), fresh = createInfantry(env, b.def, { origin: s.origin, yaw: s.angles?.[1] ?? 0, id: b.id });
    const keep = { team: b.team, name: b.name, difficulty: b.difficulty, tier: b.tier, weapon: b.weapon, reaction: b.reaction, yawRate: b.yawRate, sightRange: b.sightRange, handle: b.handle, teamSlot: b.teamSlot, appearance: b.appearance, strafeSide: b.strafeSide };
    for (const k of Object.keys(b)) delete b[k];
    Object.assign(b, fresh, keep, { weapon: keep.weapon, ammo: keep.weapon.clip, lastHurt: -Infinity, respawnAt: 0, roam: -1, prevPos: s.origin.slice(), vel: [0, 0, 0], spawnedAt: time });
    combatantCache = null; b.thinkAt = time + random() * .2;
    emit('mp_bot_spawn', { id: b.id, origin: b.pos.slice() });
  }
  // How many bots: the lobby minus the humans (bots fill empty slots; humans joining take one over).
  let rosterExtra = 0, rosterStopped = false;
  function fillSlots() {
    if (rosterStopped) return;
    const want = Math.max(0, (options.lobbySize ?? 12) + rosterExtra - humans().length);
    while (bots.size < want) addBot(bots.size);
    if (bots.size > want) for (const b of [...bots.values()].reverse()) { if (bots.size <= want) break; removeBot(b); }
  }
  function addOne() { rosterStopped = false; rosterExtra++; fillSlots(); }
  function kickOne(id) {
    const numeric = Number(String(id ?? '').replace(/^bot/, ''));
    const target = bots.get(numeric) ?? [...bots.values()].at(-1);
    if (!target) return false;
    rosterExtra = Math.max(rosterExtra - 1, humans().length - (options.lobbySize ?? 12));
    removeBot(target);
    return true;
  }
  function stopBots() { rosterStopped = true; rosterExtra = 0; for (const b of [...bots.values()]) removeBot(b); }
  const DIFF_ORDER = ['recruit', 'regular', 'hardened'];
  function setDifficultyIndex(index) {
    const name = DIFF_ORDER[index] ?? 'regular';
    options.difficulty = name;
    for (const b of bots.values()) {
      const tier = BOT_DIFFICULTY[name];
      if (!tier) continue;
      b.difficulty = name; b.tier = tier; b.reaction = tier.reaction; b.yawRate = tier.yawRate; b.sightRange = tier.sight;
    }
  }
  function removeBot(b) { b.removed = true; bots.delete(b.id); if (b.handle) { byHandle.delete(b.handle.id); try { b.handle.remove(); } catch {} } if (b.goalNode >= 0) claimed.delete(b.goalNode); }

  // ---- damage / scoring ----
  function applyBotDamage(b, amount, info = {}) {
    if (b.state === 'dead' || ended) return { killed: false };
    b.health -= amount; b.lastHurt = time;
    // Being shot: turn toward the shooter (notice it) when it is known.
    if (info.killer || info.playerId) b.hurtBy = info.killer ?? (info.playerId === 'local' ? 'local' : info.playerId);
    if (b.health > 0) return { killed: false };
    killInfantry(env, b, info); b.respawnAt = time + rules.respawnDelay; b.diedAt = time; combatantCache = null;
    scoreKill(info.killer ?? (info.playerId ? info.playerId : null), 'bot' + b.id, b.team, info);
    return { killed: true };
  }
  function teamOf(key) { if (!key) return null; if (key.startsWith('bot')) return bots.get(Number(key.slice(3)))?.team ?? null; return humans().find(h => h.id === key)?.team ?? null; }
  function scoreKill(killer, victim, victimTeam, info = {}) {
    if (typeof info === 'string') info = { weapon: info };
    stat(victim).deaths++;
    if (killer && killer !== victim) {
      stat(killer).kills++;
      if (ffa) scores[killer] = (scores[killer] ?? 0) + 1; else if (!objectiveMode) { const t = teamOf(killer); if (t && t !== victimTeam) scores[t]++; } // objective modes score objectives
    }
    const weapon = typeof info.weapon === 'string' ? info.weapon.slice(0, 32) : '';
    const location = String(info.hitLocation || info.location || '').slice(0, 24);
    const mod = typeof info.mod === 'string' ? info.mod.slice(0, 24) : '';
    emit('mp_kill', { killer, victim, scores: { ...scores }, weapon, location, mod, penetrated: info.penetrated === true });
    const top = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= rules.scoreLimit) endMatch(top[0]);
  }
  function endMatch(win) { if (ended) return; ended = true; winner = win; emit('mp_match_over', { winner: win, scores: { ...scores } }); }
  function damageActor(actorId, info = {}) {
    const b = byHandle.get(actorId) ?? bots.get(actorId) ?? bots.get(Number(String(actorId).replace(/^bot/, '')));
    if (!b) return { killed: false, points: 0 };
    if (!ffa && info.playerId && teamOf(info.playerId) === b.team) return { killed: false, points: 0 };
    const r = applyBotDamage(b, info.amount ?? 0, { ...info, killer: info.killer ?? info.playerId ?? null }); return { ...r, points: r.killed ? (ffa ? 50 : 100) : 0 };
  }
  // Streaks and other host effects that are not a bullet. `local` is this machine's player.
  function damageHuman(id, amount, info = {}) {
    const human = humans().find(h => h.id === (id === 'local' ? 'local' : id));
    if (!human || human.downed) return { killed: false };
    const killer = info.killer ?? (info.attackerId != null ? 'bot' + info.attackerId : null);
    if (!ffa && killer && teamOf(killer) && human.team && teamOf(killer) === human.team) return { killed: false };
    return hurt(human, amount, { ...info, killer });
  }

  // ---- perception: nearest visible enemy ----
  function perceive(b) {
    const enemies = combatants().filter(c => !c.downed && c.team !== b.team && c.botId !== b.id);
    const eye = [b.pos[0], b.pos[1], b.pos[2] + (b.stance === 'crouch' ? 40 : 60)];
    const cands = enemies.map(e => ({ e, d: d3(e.position, b.pos) })).filter(x => x.d < b.tier.sight).sort((x, y) => x.d - y.d).slice(0, 3);
    for (const { e, d } of cands) {
      const inFov = Math.abs(angleDiff(b.yaw, yawTo(b.pos, e.position))) <= b.tier.fov / 2, shotBy = b.hurtBy === e.id && time - b.lastHurt < 2;
      if (!inFov && d > b.tier.aware && !shotBy) continue;
      const t = trace({ start: eye, end: [e.position[0], e.position[1], e.position[2] + 48], mask: 1 });
      if (t === null) return b.botTarget && enemies.some(e2 => e2.id === b.botTarget.id) ? 'keep' : null; // out of trace budget: keep the current one
      if (t.fraction >= .999 && !t.startSolid) return e;
    }
    return null;
  }
  function chooseRoam(b) {
    // Hunt the last place an enemy was seen, then the nearest living enemy, before wandering.
    if (b.lastKnown && time - b.lastKnownAt < 12) return graph.nearest(b.lastKnown, { maxDist: 600, maxDz: 160 });
    const near = combatants().filter(c => !c.downed && c.team !== b.team && c.botId !== b.id).map(e => ({ e, d: d3(e.position, b.pos) })).sort((a, c) => a.d - c.d)[0];
    if (near && near.d < b.tier.sight * 1.15) { const n = graph.nearest(near.e.position, { maxDist: 800, maxDz: 180 }); if (n >= 0) return n; }
    for (let k = 0; k < 8; k++) { const n = Math.floor(random() * nodes.length), d = d2(nodes[n].origin, b.pos); if (d > 600 && d < 2500 && !nodes[n].links.every(l => l.negotiation)) return n; }
    return Math.floor(random() * nodes.length);
  }

  function step(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return; dt = Math.min(dt, .1);
    time += dt; traceBudget = options.traceBudget ?? 24; combatantCache = null;
    if (!ended && time >= rules.timeLimit) { const top = Object.entries(scores).sort((a, b) => b[1] - a[1]); endMatch(top[0] && (!top[1] || top[0][1] > top[1][1]) ? top[0][0] : 'draw'); }
    if (ended) return;
    fillSlots();
    for (const b of bots.values()) {
      if (b.state === 'dead') { if (time >= b.respawnAt && (!objective || objective.canRespawn(b))) respawn(b); continue; }
      if (time < (b.thinkAt ?? 0)) continue; // fresh spawn: first thought staggered
      // health regen (BO1: after regenDelay without damage)
      if (time - b.lastHurt > rules.regenDelay && b.health < rules.health) b.health = Math.min(rules.health, b.health + rules.regenRate * dt);
      if (time >= (b.perceiveAt ?? 0)) {
        b.perceiveAt = time + .25 + random() * .1;
        const seen = perceive(b);
        if (seen !== 'keep') {
          if (seen && seen.id !== b.botTarget?.id) { b.seen = false; b.los = false; b.losAt = -1; b.reactionAt = Infinity; }
          if (seen) { b.botTarget = seen; b.lastKnown = seen.position.slice(); b.lastKnownAt = time; b.targetLostAt = null; }
          else if (b.botTarget) { b.targetLostAt ??= time; if (time - b.targetLostAt > 1.5) { b.botTarget = null; b.seen = false; b.roam = -1; b.fixedGoal = -1; b.path = null; } }
        }
      }
      if (b.botTarget) { const live = combatants().find(c => c.id === b.botTarget.id); if (!live || live.downed) { b.botTarget = null; b.seen = false; } else b.botTarget = live; }
      const goal = objective ? objectiveGoal(b) : null;
      if (goal && !b.path && b.node !== goal.node && b.fixedGoal === goal.node && time < (b.noPathUntil ?? 0)) (b.badObjective ??= new Set()).add(goal.node);
      const zone = goal?.zone ?? null;
      const inZone = zone && d2(b.pos, zone.origin) <= zone.radius && Math.abs(b.pos[2] - zone.origin[2]) <= (zone.height ?? 120);
      b._role = goal?.role ?? null;
      b._leash = goal?.leash === 'hard' && zone ? zone : null;
      b.atObjective = !!goal && (goal.hold || inZone || (!b.path && b.node === goal.node)); // holding / waiting on its objective (not stuck)
      // Shot bots duck behind a blocked node. Hardened bots only stay there briefly, then push.
      const coverFor = b.difficulty === 'hardened' ? 1.1 : b.difficulty === 'recruit' ? 3 : 2;
      // A committed capturer, planter or defuser does not take cover off the point.
      // Everyone else may, but an objective leash rejects a node outside that disc.
      const mayCover = !!b.botTarget && time - b.lastHurt < coverFor && !(goal && (goal.commit || goal.hold));
      let cover = -1;
      if (mayCover) {
        cover = pickCoverNode(graph, world.trace, b.pos, b.botTarget.position, { stance: b.stance });
        if (cover >= 0 && zone && d2(nodes[cover].origin, zone.origin) > zone.radius) cover = -1;
      }
      b.takingCover = cover >= 0;
      const goNode = node => { if (node >= 0 && b.fixedGoal !== node) { b.fixedGoal = node; b.goalNode = -1; b.path = null; b.state = 'move'; b.roam = -1; } };
      // Commit and "on the point" keep the objective node. Cover and fight roles
      // stay on their flank instead of hunting a firing spot across the map.
      if (goal && (goal.commit || goal.hold || !b.botTarget)) goNode(goal.node);
      else if (goal && b.botTarget) goNode(b.takingCover ? cover : goal.node);
      else if (b.takingCover) goNode(cover);
      else if (b.botTarget) { if (b.fixedGoal >= 0) { b.fixedGoal = -1; b.goalNode = -1; b.path = null; b.state = 'move'; } }
      else {
        // Roam: the infantry brain follows fixedGoal while it has no target.
        // (a fight cleared fixedGoal: pick a fresh roam goal when coming out of one)
        if (b.roam < 0 || b.fixedGoal !== b.roam || (!b.path && b.node === b.roam) || (time >= (b.roamUntil ?? 0))) { b.roam = chooseRoam(b); b.roamUntil = time + 25; b.fixedGoal = b.roam; b.goalNode = -1; b.state = 'move'; }
      }
      const before = b.state;
      b.moveBlocked = false;
      current = b; stepInfantry(env, b, dt); current = null;
      // Deathmatch holds a firing spot briefly, then shifts. Objective modes keep
      // the longer infantry hold so a capturer is not walked off the point.
      if (before === 'move' && b.state === 'engage' && b.tier.reposition && !goal) { const [lo, hi] = b.tier.reposition; b.positionUntil = time + lo + (hi - lo) * ((b.id * 17 + Math.floor(time * 5)) % 100) / 100; }
      if (b.takingCover && b.state === 'engage') { b.stance = 'crouch'; b.anim.stance = 'crouch'; }
      // Strafe on a firing spot, and inside a capture disc even with nobody to shoot.
      // The disc clamp is what HQ capture needs: the sidestep cannot leave the zone.
      const fighting = b.seen && b.state === 'engage' && !b.anim.reload && !!b.botTarget;
      const onPoint = !!(inZone && goal && (goal.commit || goal.hold || goal.role === 'cover' || goal.role === 'fight' || goal.role === 'defend'));
      // Commit bots weave on the way in. `fighting` is only true once they have stopped to shoot.
      const weave = !!(goal?.commit && !inZone && b.seen && !!b.botTarget && b.state === 'move' && !b.anim.reload);
      if (b.state !== 'dead' && !b.anim.reload && (onPoint || weave || (!goal && fighting && !b.atObjective))) {
        if (time >= (b.strafeUntil ?? 0)) {
          b.strafeSide = -(b.strafeSide || 1);
          const [lo, hi] = b.tier.strafeEvery ?? [1, 2];
          b.strafeUntil = time + lo + (hi - lo) * ((b.id * 13 + Math.floor(time * 7)) % 100) / 100;
        }
        const pausing = b.difficulty === 'recruit' && (b.strafeUntil - time) < (b.tier.strafeEvery?.[0] ?? 1) * .55;
        const wish = pausing ? null : strafeWish(b, dt);
        if (wish) {
          let slid = world.trace ? slideBotMove(world.trace, b.pos, wish, b.stance) : wish;
          if (onPoint && zone) slid = clampToDisc(slid, zone.origin, zone.radius);
          if (Math.hypot(slid[0] - b.pos[0], slid[1] - b.pos[1]) < (b.tier.strafe ?? 0) * dt * .3) b.strafeSide = -(b.strafeSide || 1);
          b.pos = slid;
        }
      }
      // Point objectives (the dropped bomb, a plant / defuse spot) sit off the path nodes: walk the last stretch from the nearest node.
      // Once the bot is inside the leash, strafing takes over so the magnet does not cancel it.
      if (goal && !inZone && goal.radius <= 32 && !b.path && b.node === goal.node && b.state !== 'dead') { const dx = goal.origin[0] - b.pos[0], dy = goal.origin[1] - b.pos[1], d = Math.hypot(dx, dy); if (d > 10 && d < 160) { const s = Math.min(d, INFANTRY.walkSpeed * 1.6 * dt) / d; const wish = [b.pos[0] + dx * s, b.pos[1] + dy * s, b.pos[2] + (goal.origin[2] - b.pos[2]) * s]; b.pos = world.trace ? slideBotMove(world.trace, b.pos, wish, b.stance) : wish; b.anim.move = 'walk'; } }
      b.stuckFor = b.moveBlocked && b.path ? (b.stuckFor ?? 0) + dt : 0;
      if (b.stuckFor > .4) {
        b.stuckFor = 0;
        if (b.goalNode >= 0) (b.badGoals ??= new Set()).add(b.goalNode);
        b.path = null; b.goalNode = -1; b.state = 'move';
        // An objective stays the goal. Detours are for roaming fights only, so a
        // blocked step cannot blacklist the bomb or the hardpoint.
        if (!goal) {
          const detour = pickDetourNode(graph, world.trace, b.pos, b.botTarget?.position ?? b.lastKnown ?? null, b.stance);
          if (detour >= 0) { b.fixedGoal = detour; b.roam = detour; } else b.fixedGoal = -1;
        }
      }
      b.vel = [(b.pos[0] - b.prevPos[0]) / dt, (b.pos[1] - b.prevPos[1]) / dt, 0]; b.prevPos = b.pos.slice();
    }
    separateInfantry([...bots.values()], dt);
    if (world.trace) for (const b of bots.values()) if (b.state !== 'dead') b.pos = slideBotMove(world.trace, b.prevPos, b.pos, b.stance);
    // Separation can shove a capturer out of a hardpoint. Pull a hard leash back
    // in, and only when they are already on it, so a bot across the map is not dragged.
    for (const b of bots.values()) {
      const leash = b._leash;
      if (!leash || b.state === 'dead') continue;
      if (d2(b.pos, leash.origin) > leash.radius + 12 || Math.abs(b.pos[2] - leash.origin[2]) > (leash.height ?? 120)) continue;
      const clamped = clampToDisc(b.pos, leash.origin, leash.radius);
      b.pos = world.trace ? slideBotMove(world.trace, b.pos, clamped, b.stance) : clamped;
    }
    objective?.step(dt);
    stepGrenades(env, grenades);
  }
  function render(dt = 1 / 60) {
    for (const b of bots.values()) if (b.handle) { b.handle.setTransform?.(b.pos, b.yaw); b.handle.setAnim?.(infantryAnimState(b, dt)); }
  }
  // ---- objectives ----
  const teamIndex = b => b.teamSlot ?? 0;
  const goalNodes = new Map();
  function objectiveGoal(b) {
    const g = objective.goalFor(b, teamIndex(b)); if (!g) return null;
    // A node inside the objective's radius (spread by bot id), else the nearest one.
    const key = g.origin.map(Math.round).join(',') + ':' + g.radius;
    let list = goalNodes.get(key);
    if (!list) { const near = graph.nearest(g.origin, { maxDist: Math.max(g.radius, 400), maxDz: 120, limit: 12 }) ?? []; list = near.filter(i => d2(nodes[i].origin, g.origin) <= Math.max(g.radius, 32)); if (!list.length) list = near.slice(0, 1); goalNodes.set(key, list); }
    if (!list.length) return null;
    // skip nodes this bot found no route to (a roof or ledge island inside the radius)
    const ok = list.filter(i => !b.badObjective?.has(i)), use = ok.length ? ok : list;
    return { ...g, node: g.radius <= 32 ? use[0] : use[b.id % use.length] };
  }
  const objective = objectiveMode ? createObjective(mode, options.entities, {
    time: () => time, random, emit, combatants: () => combatants(), bots: () => [...bots.values()],
    addScore(team, n) { scores[team] = (scores[team] ?? 0) + n; if (scores[team] >= (rules.scoreLimit ?? Infinity)) endMatch(team); },
    endMatch, lastPosition: id => bots.get(Number(String(id).replace(/^bot/, '')))?.pos?.slice() ?? humans().find(h => h.id === id)?.position ?? null,
    resetRound() { for (const b of bots.values()) { b.roundSpawn = true; respawn(b); b.roundSpawn = false; } emit('mp_round_reset', { mode }); },
    releaseRespawns() {},
  }, options.objectiveRules) : null;
  fillSlots();
  return {
    step, render, damageActor, damageHuman, debugGraph: graph,
    hitTest({ start, end }) {
      let best = null;
      for (const b of bots.values()) {
        if (b.state === 'dead' || b.handle) continue;
        const dx = end[0] - start[0], dy = end[1] - start[1], mx = start[0] - b.pos[0], my = start[1] - b.pos[1], r = 16, h = b.stance === 'crouch' ? 50 : 70;
        const A = dx * dx + dy * dy, B = 2 * (mx * dx + my * dy), C = mx * mx + my * my - r * r, disc = B * B - 4 * A * C; if (!A || disc < 0) continue;
        const f = (-B - Math.sqrt(disc)) / (2 * A); if (f < 0 || f > 1 || (best && f >= best.fraction)) continue;
        const z = start[2] + (end[2] - start[2]) * f - b.pos[2]; if (z < 0 || z > h) continue;
        best = { actorId: b.id, fraction: f, point: [start[0] + dx * f, start[1] + dy * f, start[2] + (end[2] - start[2]) * f], hitLocation: z > h - 12 ? 'head' : z > h - 30 ? 'torso_upper' : z > 30 ? 'torso_lower' : 'legs' };
      }
      return best;
    },
    // Host-authoritative: clients render bots from this (~10 Hz relay).
    get objective() { return objective ? { ...objective.state, events: objective.events.slice(-20) } : null; },
    snapshot() { return { t: Math.round(time * 1000) / 1000, mode, scores: { ...scores }, ended, winner, objective: objective?.state ?? null, bots: [...bots.values()].map(b => ({ id: b.id, name: b.name, team: b.team, difficulty: b.difficulty, weapon: b.def.weapon, appearance: b.appearance ?? null, handle: b.handle?.id ?? null, pos: b.pos.map(v => Math.round(v * 10) / 10), yaw: Math.round(b.yaw), health: Math.max(0, Math.round(b.health)), dead: b.state === 'dead', anim: { vel: b.vel.map(v => Math.round(v)), stance: b.anim.stance, fire: !!b.anim.fire, reload: !!b.anim.reload, melee: !!b.anim.melee }, kills: stats['bot' + b.id]?.kills ?? 0, deaths: stats['bot' + b.id]?.deaths ?? 0 })), grenades: grenades.map(g => ({ to: g.to, in: Math.max(0, g.explodeAt - time) })) }; },
    get state() { return { mode, time, scores: { ...scores }, ended, winner, stats: JSON.parse(JSON.stringify(stats)), bots: [...bots.values()].map(b => ({ id: b.id, team: b.team, difficulty: b.difficulty, state: b.state, pos: b.pos.map(Math.round), target: b.botTarget?.id ?? null, node: b.node, path: b.path?.length ?? null, roam: b.roam })) }; },
    get bots() { return [...bots.values()]; },
    addOne, kickOne, stopBots, setDifficultyIndex,
    dispose() { for (const b of [...bots.values()]) removeBot(b); },
  };
}
export const createAI = createMpBots;
export default createMpBots;
