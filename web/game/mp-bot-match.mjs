// Multiplayer bot matches: the game side of web/game/ai/mp-bots.mjs (owned by the AI
// thread). TDM, FFA, Domination, Search & Destroy and Headquarters on a verified MP map.
//   host  (solo, or the lobby host) runs createMpBots and is the match authority: bot
//         bodies through world.infantry.spawn {team, name}, bot shots on humans through
//         the local player / the 'hit' relay (carrying `by: 'botN'`), human shots on bots
//         through damageActor {playerId}, a ~10 Hz snapshot() relay ('mpbots') and the
//         mp_kill / mp_match_over / mp_objective / mp_round_reset events ('mpbot_event').
//   view  (other lobby members) draws the host's bots from the relay and sends its own
//         shots on them to the host ('mpbot_hit').
// Humans capture, plant and defuse by standing in the original triggers: mp-objectives
// counts every combatant, and humans are combatants. Scores shown in the HUD are the
// bot authority's plus human-vs-human kills, mirrored into MultiplayerRules so the
// existing end screen / outcome code runs unchanged.
import { MP_RULES } from './ai/mp-bots.mjs';
import { OBJECTIVE_RULES, parseObjectives } from './ai/mp-objectives.mjs';
import { locationMultiplier } from './mp-net-match.mjs';
import { BOT_MODES, OBJECTIVE_MODES, normalizeBotSettings } from './mp-bot-settings.mjs';
export * from './mp-bot-settings.mjs';
export const SNAPSHOT_HZ = 10;

export const botDifficulty = d => d === 'mixed' ? ['recruit', 'regular', 'hardened'] : d;
export const matchRules = mode => ({ ...MP_RULES, ...MP_RULES[mode], ...OBJECTIVE_RULES[mode] });
export const BOT_KEY = /^bot\d{1,3}$/;
function packCam(cam) {
  if (!cam?.position || !cam?.forward) return null;
  const nums = list => Array.isArray(list) && list.length >= 3 && list.slice(0, 3).every(n => Number.isFinite(n)) ? list.slice(0, 3).map(n => Math.round(n * 10) / 10) : null;
  const position = nums(cam.position), forward = nums(cam.forward);
  return position && forward ? { position, forward, fov: Number.isFinite(cam.fov) ? cam.fov : 65 } : null;
}
const sideName = team => team === 0 ? 'allies' : team === 1 ? 'axis' : null;
const sideIndex = side => side === 'allies' ? 0 : side === 'axis' ? 1 : null;

// Humans' spawn for a round start: S&D attacker / defender spawns, Domination team starts.
export function humanSpawn(entities, mode, side, { attackers = 'allies', random = Math.random } = {}) {
  if (!['sd', 'dom'].includes(mode) || !side) return null;
  let list;
  try {
    const data = parseObjectives(entities, mode);
    list = mode === 'sd' ? (side === attackers ? data.spawns.attackers : data.spawns.defenders) : data.spawns.start[side === 'allies' ? 0 : 1];
  } catch { return null; }
  return list?.length ? list[Math.floor(random() * list.length)] : null;
}

// One HUD line for the objective (null outside objective modes).
export function objectiveText(mode, o, side) {
  if (!o) return null;
  if (mode === 'dom') return (o.flags ?? []).map(f => `${f.label.toUpperCase()}${f.owner ? (f.owner === side ? '■' : '□') : '·'}${f.capturing ? ` ${Math.round(f.progress * 100)}%` : ''}`).join('  ');
  if (mode === 'sd') {
    const role = o.attackers === side ? 'ATTACK' : 'DEFEND', b = o.bomb ?? {};
    const bomb = b.planted ? `BOMB PLANTED ${String(b.site ?? '').toUpperCase()}${b.defuse ? ` · DEFUSING ${Math.round(b.defuse * 100)}%` : ''}` : b.plant ? `PLANTING ${Math.round(b.plant * 100)}%` : b.carrier ? `BOMB CARRIED · TARGET ${String(b.target ?? '').toUpperCase()}` : 'BOMB DROPPED';
    return `ROUND ${o.round} · ${role} · ${o.roundWins?.allies ?? 0}-${o.roundWins?.axis ?? 0} · ${o.over ? 'ROUND OVER' : bomb}`;
  }
  if (mode === 'hq') return !o.active ? 'HQ ONLINE SOON' : o.owner ? (o.owner === side ? `HOLD THE HQ${o.progress ? ` · ${Math.round(o.progress * 100)}% LOST` : ''}` : `DESTROY THE HQ${o.progress ? ` ${Math.round(o.progress * 100)}%` : ''}`) : `CAPTURE THE HQ${o.progress ? ` ${Math.round(o.progress * 100)}%` : ''}`;
  return null;
}

// Shared by host and view: side of a player id, score mirroring, match end.
function matchCore({ mode, localId, rules, teams = {} }) {
  const ffa = mode === 'ffa', limits = matchRules(mode);
  const sideOf = id => { if (ffa) return id; const t = rules()?.players.get(id)?.team ?? teams[id]; return sideName(t) ?? (BOT_KEY.test(id) ? null : 'allies'); };
  let finished = false;
  function applyScores(scores) {
    const r = rules(); if (!r) return;
    if (ffa) { for (const p of r.players.values()) if (Number.isFinite(scores[p.id])) p.score = scores[p.id]; }
    else r.scores = [scores.allies ?? 0, scores.axis ?? 0];
  }
  function finish(winner) {
    const r = rules(); if (finished || !r) return; finished = true;
    const w = winner === 'draw' ? 'draw' : ffa ? winner : sideIndex(winner) ?? winner;
    if (r.phase !== 'ended') r.finish(w);
  }
  return { ffa, limits, sideOf, applyScores, finish, get finished() { return finished; } };
}

// ---------------------------------------------------------------- host
// createBots: createMpBots (injected so tests run without the browser).
// local: { state() -> {position, eyeHeight, stance, velocity, alive, health},
//          damage(amount, killer, weapon) -> {health, dead, ignored}, respawn(spawn) }
// remotes(): [{ id, position, stance, velocity, alive, health }]  (other devices: hits go over the relay)
// localSlots: more humans on this device, shaped like `local` plus { id } (hits applied directly).
// teams: { id: 0|1 } for humans the rules do not know.
export async function createBotMatchHost({ mode, settings, entities, mapId, data, trace, random = Math.random, net = null, localId = 'local', rules = () => null, local, remotes = () => [], localSlots = [], teams = {}, infantry = null, createBots, onFeed = () => {}, onEvent = () => {} }) {
  const s = normalizeBotSettings(settings), core = matchCore({ mode, localId, rules, teams }), slots = new Map(localSlots.map(slot => [slot.id, slot]));
  const ext = key => key === 'local' ? localId : key; // bot-world ids -> match ids
  const humanScores = {}, shadow = new Map();
  let bots = null, snapTimer = 0, last = null, botNames = new Map(), botWeapons = new Map();
  const nameOf = key => BOT_KEY.test(key ?? '') ? botNames.get(key) ?? key : key;
  const relay = (kind, d) => { try { net?.relay(kind, d); } catch (error) { console.error(error); } };
  const event = (e, payload = {}) => { const d = { e, ...payload }; relay('mpbot_event', d); onEvent(d); };
  function emit(e, p = {}) {
    if (e === 'mp_kill') {
      const killer = p.killer ? ext(p.killer) : null, victim = ext(p.victim);
      const special = /GRENADE|PROJECTILE|MELEE|KILLSTREAK/i.test(p.mod || '');
      const weapon = p.weapon || (special ? '' : botWeapons.get(p.killer) ?? '');
      event('kill', { killer, victim, weapon, location: p.location || '', mod: p.mod || '', penetrated: p.penetrated === true, killerName: nameOf(killer), victimName: nameOf(victim) });
      onFeed({ killer, victim, weapon, location: p.location || '', mod: p.mod || '', penetrated: p.penetrated === true });
    } else if (e === 'mp_match_over') { const combined = scores(), winner = core.ffa ? leader(combined) : p.winner === 'draw' ? 'draw' : (combined.allies ?? 0) === (combined.axis ?? 0) ? p.winner : (combined.allies ?? 0) > (combined.axis ?? 0) ? 'allies' : 'axis'; event('match_over', { winner: ext(winner), scores: combined }); core.finish(ext(winner)); }
    else if (e === 'mp_objective') event('objective', { type: p.type, flag: p.flag, site: p.site, team: p.team, by: p.by ? ext(p.by) : undefined, winner: p.winner, why: p.why });
    else if (e === 'mp_round_reset') { const o = bots?.objective; event('round_reset', { attackers: o?.attackers ?? null }); respawnLocal(o?.attackers); }
    else if (e === 'ai_fire' && Array.isArray(p.start) && Array.isArray(p.end) && p.start.length === 3 && p.end.length === 3 && [...p.start, ...p.end].every(Number.isFinite)) event('bot_fire', { weapon: p.weapon, start: p.start, end: p.end, hit: !!p.hit });
    else if (e === 'mp_bot_spawn') { /* drawn from the next snapshot */ }
  }
  function respawnLocal(attackers) {
    for (const [id, human] of [[localId, local], ...slots]) { const spawn = humanSpawn(entities, mode, core.sideOf(id), { attackers, random }); try { human.respawn(spawn); } catch (error) { console.error(error); } }
  }
  const slotStates = () => [...slots.values()].map(slot => { const p = slot.state(); return { id: slot.id, position: p.position, stance: p.stance, velocity: p.velocity, alive: p.alive, health: p.health }; });
  const leader = sc => Object.entries(sc).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'draw';
  function scores() {
    const base = { ...(last?.scores ?? {}) }, out = {};
    for (const [k, v] of Object.entries(base)) out[ext(k)] = v;
    for (const [k, v] of Object.entries(humanScores)) out[k] = (out[k] ?? 0) + v;
    return out;
  }
  const world = {
    mapId, random, trace, infantry, emit,
    player: {
      state: () => { const p = local.state(); return { position: p.position, eyeHeight: p.eyeHeight, stance: p.stance, velocity: p.velocity, health: p.health, team: core.ffa ? 'local' : core.sideOf(localId), downed: !p.alive, role: 'player', targetable: p.targetable !== false }; },
      // A shot on a dead / respawning human is ignored; health 1 keeps mp-bots from scoring it again.
      damage: (amount, info = {}) => { const by = info.killer ?? (info.attackerId != null ? 'bot' + info.attackerId : null), r = local.damage(amount, by, info.weapon || botWeapons.get(by) || '', info); return r?.ignored ? { health: 1 } : r; },
    },
    players: () => [...remotes(), ...slotStates()].filter(r => r.position).map(r => ({ id: r.id, position: r.position, stance: r.stance ?? 'stand', velocity: r.velocity ?? [0, 0, 0], team: core.sideOf(r.id), downed: !r.alive })),
    // The target client applies it (mp-net-match, `by` names the bot); a host-side shadow of
    // its health tells mp-bots when the hit killed so the kill scores once.
    damageRemotePlayer(id, amount, info = {}) {
      const slot = slots.get(id);
      if (slot) { const by = info.killer ?? (info.attackerId != null ? 'bot' + info.attackerId : null), r = slot.damage(amount, by, info.weapon || botWeapons.get(by) || '', info); return r?.ignored ? { health: 1 } : r; }
      const r = remotes().find(x => x.id === id); if (!r) return { health: 1 };
      let sh = shadow.get(id); if (!sh || (sh.dead && r.alive && sh.sawDead)) { sh = { health: r.health ?? 100, dead: false, sawDead: false }; shadow.set(id, sh); }
      if (!r.alive) sh.sawDead = true;
      if (sh.dead || !r.alive) return { health: 1 };
      const by = info.killer && BOT_KEY.test(info.killer) ? info.killer : (info.attackerId != null ? 'bot' + info.attackerId : null), damage = Math.max(0, Math.min(1000, Math.round(amount)));
      const cam = packCam(info.cam);
      relay('hit', { target: id, weapon: info.weapon || botWeapons.get(by) || 'bot', damage, location: info.hitLocation ?? 'torso_upper', ...(by ? { by } : {}), ...(cam ? { cam } : {}) });
      sh.health = Math.min(sh.health, r.health ?? 100) - damage;
      if (sh.health <= 0) { sh.dead = true; return { health: 0, killed: true }; }
      return { health: sh.health };
    },
  };
  bots = await createBots(world, { mode, map: mapId, lobbySize: s.enabled ? s.lobbySize : 0, difficulty: botDifficulty(s.difficulty), entities, ...(data ? { data } : {}) });
  const refresh = () => {
    last = bots.snapshot();
    for (const b of last.bots) { botNames.set('bot' + b.id, b.name); botWeapons.set('bot' + b.id, b.weapon); }
    core.applyScores(scores());
    // Human-vs-human kills add to the bot authority's score; the limit is checked here too.
    if (!OBJECTIVE_MODES.includes(mode) && !core.finished) { const sc = scores(), top = Object.entries(sc).sort((a, b) => b[1] - a[1])[0]; if (top && top[1] >= core.limits.scoreLimit) { event('match_over', { winner: top[0], scores: sc }); core.finish(top[0]); } }
  };
  refresh();
  const snapshotMessage = () => ({ t: last.t, mode, ended: last.ended, scores: scores(), objective: last.objective, bots: last.bots.map(b => ({ id: b.id, name: b.name, team: b.team, weapon: b.weapon, appearance: b.appearance ?? null, pos: b.pos, yaw: b.yaw, dead: b.dead, vel: b.anim.vel, stance: b.anim.stance, fire: b.anim.fire })) });
  return {
    role: 'host', mode, nameOf, bots,
    get snapshot() { return last; },
    get objective() { return last?.objective ?? null; },
    get remaining() { return core.limits.timeLimit ? Math.max(0, core.limits.timeLimit - (last?.t ?? 0)) : null; },
    get scores() { return scores(); },
    sideOf: core.sideOf,
    step(dt) {
      bots.step(dt);
      if ((snapTimer -= dt) <= 0) { snapTimer = 1 / SNAPSHOT_HZ; refresh(); if (net) relay('mpbots', snapshotMessage()); }
    },
    render(dt) { bots.render(dt); },
    // A local bullet hit an actor: a bot's body (handle id) -> damage with the original location multipliers.
    damage(actorId, hit, playerKey = 'local', stats = {}) {
      const amount = Math.round(hit.damage * locationMultiplier(stats[hit.weapon], hit.actor?.hitLocation ?? hit.hitLocation));
      return bots.damageActor(actorId, { amount, playerId: playerKey === localId ? 'local' : playerKey, hitLocation: hit.actor?.hitLocation ?? hit.hitLocation, weapon: hit.weapon, point: hit.point, penetrated: hit.penetrated === true, mod: typeof hit.mod === 'string' ? hit.mod : '' });
    },
    isBotActor: actorId => bots.bots.some(b => b.handle?.id === actorId),
    // RC-XD / Predator blasts. Bot killers score through the bot world; a human
    // streak against another human is a normal hit so the victim's client scores it once.
    streakHit(targetId, amount, { killer, weapon, cam } = {}) {
      const damage = Math.max(0, Math.min(1000, Math.round(Number(amount) || 0)));
      const playerKey = killer === localId ? 'local' : killer;
      const botKiller = BOT_KEY.test(String(killer ?? ''));
      if (BOT_KEY.test(String(targetId ?? ''))) return this.damage(targetId, { damage, weapon, actor: { hitLocation: 'torso_upper' }, point: cam?.position }, playerKey, {});
      if (targetId === localId) return botKiller ? bots.damageHuman?.('local', damage, { killer: playerKey, weapon, cam }) ?? { killed: false } : { killed: false };
      if (botKiller) return bots.damageHuman?.(targetId, damage, { killer: playerKey, weapon, cam }) ?? { killed: false };
      const packed = packCam(cam);
      relay('hit', { target: targetId, weapon: weapon || 'rcxd', damage, location: 'torso_upper', ...(packed ? { cam: packed } : {}) });
      return { killed: false, pending: true };
    },
    bodies: () => bots.bots.map(b => ({ id: b.id, pos: b.pos, yaw: b.yaw, dead: b.state === 'dead', stance: b.anim?.stance ?? b.stance, vel: b.vel, fire: !!b.anim?.fire, appearance: b.appearance ?? null, handle: b.handle })),
    // Relay from a lobby member: their shots on bots, and kills between humans.
    onRelay(msg) {
      if (!msg || msg.from === localId) return;
      if (msg.kind === 'mpbot_hit') {
        const d = msg.data ?? {}, id = Number(d.bot); if (!Number.isInteger(id)) return;
        const amount = Math.max(0, Math.min(1000, Number(d.damage) || 0));
        bots.damageActor(id, { amount, playerId: msg.from, hitLocation: typeof d.location === 'string' ? d.location : 'torso_upper', weapon: typeof d.weapon === 'string' ? d.weapon : '', penetrated: d.penetrated === true, mod: typeof d.mod === 'string' ? d.mod.slice(0, 24) : '' });
      }
    },
    // Kills netMatch saw (human victims). Bot-involved ones are the bot authority's (mp_kill).
    humanKill({ killer, victim }) {
      if (!killer || BOT_KEY.test(killer) || killer === victim || OBJECTIVE_MODES.includes(mode)) return false;
      const key = core.ffa ? killer : core.sideOf(killer); if (!key || (!core.ffa && key === core.sideOf(victim))) return false;
      humanScores[key] = (humanScores[key] ?? 0) + 1; return true;
    },
    // Humans respawn like bots: never inside an S&D round, not while their team holds the HQ.
    canRespawn(id = localId) { const o = last?.objective; if (mode === 'sd') return false; if (mode === 'hq' && o?.owner && o.owner === core.sideOf(id)) return false; return true; },
    spawnFor: (id = localId) => humanSpawn(entities, mode, core.sideOf(id), { attackers: last?.objective?.attackers ?? 'allies', random }),
    objectiveText: (id = localId) => objectiveText(mode, last?.objective, core.sideOf(id)),
    dispose() { try { bots.dispose(); } catch (error) { console.error(error); } },
  };
}

// Hook for local play (split-screen, mobs2r/cod.city#3): one bot set fills a match's empty
// slots, however many viewports draw it. Call once per match and step it once per tick.
//   humanSlots: [{ id, team: 0|1 (ignored in FFA), state() -> {position, eyeHeight, stance, velocity,
//                  alive, health}, damage(amount, killer, weapon) -> {health, dead, ignored}, respawn(spawn) }]
//   infantry:   { spawn({kind, team, name, origin, yaw}) -> handle } (fan out to every viewport's scene)
// Returns the host controller: step(dt), render(dt), damage(actorId, hit, slotId, stats), snapshot,
// scores, remaining, objectiveText(slotId), canRespawn(slotId), spawnFor(slotId), dispose().
export async function fillBots({ mode, lobbySize, difficulty, humanSlots, ...options }) {
  if (!BOT_MODES.includes(mode)) throw new Error(`No bot mode ${mode}.`);
  if (!Array.isArray(humanSlots) || !humanSlots.length) throw new Error('fillBots needs at least one human slot.');
  const [first, ...others] = humanSlots;
  return createBotMatchHost({ ...options, mode, settings: { enabled: true, lobbySize, difficulty }, localId: first.id, local: first, localSlots: others, teams: Object.fromEntries(humanSlots.map(h => [h.id, h.team])) });
}

// ---------------------------------------------------------------- view
// infantry: survival-world infantry ({spawn({kind, team, name, origin, yaw}) -> handle}).
export function createBotMatchView({ mode, entities, net, hostId, localId, rules = () => null, local, infantry = null, random = Math.random, onFeed = () => {}, onEvent = () => {} }) {
  const core = matchCore({ mode, localId, rules }), shown = new Map(), byActor = new Map();
  let last = null, at = 0, disposed = false;
  function ensure(b) {
    let v = shown.get(b.id);
    if (!v) { v = { id: b.id, handle: null, pos: b.pos.slice(), yaw: b.yaw, spawning: false }; shown.set(b.id, v); }
    if (!v.handle && !v.spawning && infantry) {
      v.spawning = true;
      infantry.spawn({ kind: 'soldier', team: b.team, name: b.name, weapon: b.weapon, origin: b.pos, yaw: b.yaw, appearance: b.appearance ?? null }).then(h => { v.spawning = false; if (disposed || !shown.has(b.id)) { h.remove(); return; } v.handle = h; byActor.set(h.id, b.id); }, error => { v.spawning = false; v.failed = true; console.error('Bot body failed to spawn.', error); });
    }
    return v;
  }
  function onRelay(msg) {
    if (!msg || msg.from !== hostId) return;
    const d = msg.data ?? {};
    if (msg.kind === 'mpbots' && Array.isArray(d.bots)) {
      last = d; at = 0; core.applyScores(d.scores ?? {});
      const live = new Set();
      for (const b of d.bots) { if (!Number.isInteger(b?.id) || !Array.isArray(b.pos) || b.pos.length !== 3) continue; live.add(b.id); const v = ensure(b); v.target = b; }
      for (const [id, v] of shown) if (!live.has(id)) { v.handle?.remove(); if (v.handle) byActor.delete(v.handle.id); shown.delete(id); }
    } else if (msg.kind === 'mpbot_event') {
      if (d.e === 'kill') onFeed({ killer: d.killer ?? null, victim: d.victim, weapon: d.weapon ?? '', location: d.location ?? '', mod: d.mod ?? '', penetrated: d.penetrated === true });
      else if (d.e === 'match_over') core.finish(d.winner);
      else if (d.e === 'round_reset') { const spawn = humanSpawn(entities, mode, core.sideOf(localId), { attackers: d.attackers ?? 'allies', random }); try { local.respawn(spawn); } catch (error) { console.error(error); } }
      onEvent(d);
    }
  }
  const off = net?.onRelay?.(onRelay) ?? (() => {});
  return {
    role: 'view', mode, onRelay,
    get snapshot() { return last; },
    get objective() { return last?.objective ?? null; },
    get remaining() { return core.limits.timeLimit ? Math.max(0, core.limits.timeLimit - (last?.t ?? 0) - at) : null; },
    get scores() { return last?.scores ?? {}; },
    sideOf: core.sideOf,
    nameOf: key => BOT_KEY.test(key ?? '') ? last?.bots.find(b => 'bot' + b.id === key)?.name ?? key : key,
    step(dt) { at += dt; },
    // Eased toward the latest snapshot (10 Hz; a 9-16 ms GC pause just lengthens one step).
    render(dt) {
      const k = Math.min(1, dt * 10);
      for (const v of shown.values()) {
        const b = v.target; if (!b || !v.handle) continue;
        const jump = Math.hypot(b.pos[0] - v.pos[0], b.pos[1] - v.pos[1]) > 400; // respawned: snap
        for (let i = 0; i < 3; i++) v.pos[i] = jump ? b.pos[i] : v.pos[i] + (b.pos[i] - v.pos[i]) * k;
        v.handle.setTransform(v.pos, b.yaw);
        v.handle.setAnim?.({ move: b.dead ? [0, 0, 0] : b.vel ?? [0, 0, 0], stance: b.stance ?? 'stand', fire: !!b.fire, death: b.dead ? { yaw: b.yaw } : null });
      }
    },
    bodies() { return [...shown.values()].filter(v => v.target).map(v => ({ id: v.target.id, pos: v.pos, yaw: v.target.yaw, dead: !!v.target.dead, stance: v.target.stance ?? 'stand', vel: v.target.vel ?? [0, 0, 0], fire: !!v.target.fire, appearance: v.target.appearance ?? null, handle: v.handle })); },
    botOfActor: actorId => byActor.get(actorId) ?? null,
    isBotActor: actorId => byActor.has(actorId),
    // A local bullet hit a bot body: the host applies it.
    damage(actorId, hit, _key, stats = {}) {
      let id = byActor.get(actorId);
      if (id == null && BOT_KEY.test(String(actorId ?? ''))) id = Number(String(actorId).slice(3));
      else if (id == null && Number.isInteger(actorId)) id = actorId;
      if (id == null) return null;
      const location = hit.actor?.hitLocation ?? 'torso_upper';
      const relayed = { bot: id, damage: Math.round(hit.damage * locationMultiplier(stats[hit.weapon], location)), location, weapon: String(hit.weapon ?? '').slice(0, 32) };
      if (hit.penetrated) relayed.penetrated = true;
      if (typeof hit.mod === 'string' && hit.mod) relayed.mod = hit.mod.slice(0, 24);
      net?.relay('mpbot_hit', relayed);
      return { killed: false, pending: true };
    },
    humanKill: () => false,
    canRespawn() { const o = last?.objective; if (mode === 'sd') return false; if (mode === 'hq' && o?.owner && o.owner === core.sideOf(localId)) return false; return true; },
    spawnFor: (id = localId) => humanSpawn(entities, mode, core.sideOf(id), { attackers: last?.objective?.attackers ?? 'allies', random }),
    objectiveText: () => objectiveText(mode, last?.objective, core.sideOf(localId)),
    dispose() { disposed = true; off(); for (const v of shown.values()) v.handle?.remove(); shown.clear(); byActor.clear(); },
  };
}
