// Networked multiplayer match layer over the matchmaking relay (match-net.mjs):
// local state out at 20 Hz, remote players as original multiplayer bodies
// animated by the pb_* clips, shooter-reported hits scaled by the weapon's
// original hit-location multipliers (loc* WeaponDef fields), and kills /
// respawns fed to MultiplayerRules on every client. The relay is not
// authoritative (MATCHMAKING.md); a server authority replaces this before
// public play.
import { stateMessage, readState } from './match-net.mjs';
import { relayPlayerColor } from './player-color.mjs';
import { selectPlayerClip, DEATHS } from './mp-player-anim.mjs';
import * as THREE from '../vendor/three/three.module.js';
import {loadOperatorEmotes,createEmoteRetargeter} from '../operator-emotes.mjs';

// Borrowed: PC Black Ops multiplayer player health (maxhealth 100, scripted in
// _globallogic); the Wii gametype scripts are not decoded yet.
export const MP_MAX_HEALTH = 100;
// Same interim BO1 tuning used by Combat Training bots (mp-bots MP_RULES).
export const MP_REGEN_DELAY = 5, MP_REGEN_RATE = 20;
export const RESPAWN_SECONDS = 3;
export const STATE_HZ = 20;
// Interim: the Spetsnaz bodies use Wii skin block mode 1 (not ported yet), so
// the other team wears the CIA armor body until that skin path decodes.
export const TEAM_BODIES = Object.freeze({ 0: 'c_usa_cia_mp_body_standard', 1: 'c_usa_cia_mp_body_armor', ffa: 'c_usa_cia_mp_body_standard' });

const camel = loc => loc.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join('');
export function locationMultiplier(stats, location) {
  const value = stats?.['loc' + camel(location || 'none')];
  return Number.isFinite(value) && value > 0 ? value : 1;
}
function readCam(cam) {
  if (!cam || !Array.isArray(cam.position) || !Array.isArray(cam.forward)) return null;
  const nums = list => list.length >= 3 && list.slice(0, 3).every(n => Number.isFinite(n)) ? list.slice(0, 3) : null;
  const position = nums(cam.position), forward = nums(cam.forward);
  if (!position || !forward) return null;
  return { position, forward, fov: Number.isFinite(cam.fov) ? cam.fov : 65, hideViewmodel: true, yaw: Math.atan2(forward[1], forward[0]), pitch: Math.atan2(-forward[2], Math.hypot(forward[0], forward[1]) || 1) };
}

// DiRECTOR: the director (lobby players[].role) plays from an overhead camera
// and has no body: no actor, no hit box, and hits addressed to them are ignored.
export const roleFromLobby = net => id => net?.players?.find(p => p.id === id)?.role ?? 'player';
export function createMpNetMatch({ net, localId, actors = null, motion = null, bodies = TEAM_BODIES, stats, rules, random = Math.random, roleOf = roleFromLobby(net), onLocalDeath = () => {}, onLocalRespawn = () => {}, onFeed = () => {}, onDamage = () => {}, onAssist = () => {}, roundSurvival = false, canRespawn = () => true }) {
  const remotes = new Map(), actorToPlayer = new Map(), isDirector = id => roleOf(id) === 'director';
  let maxHealth = MP_MAX_HEALTH, health = MP_MAX_HEALTH, alive = true, deadFor = 0, sendTimer = 0, unsubscribe = () => {}, sinceDamage = Infinity, sentPc;
  const damagedBy = new Map();
  const team = id => rules()?.players.get(id)?.team;
  function remote(id) {
    if (!remotes.has(id)) {
      const r = { id, state: null, shown: null, time: 0, alive: true, death: null, handle: null, spawning: false };
      remotes.set(id, r);
    }
    return remotes.get(id);
  }
  async function ensureActor(r) {
    if (r.handle || r.spawning || !actors || !r.state || isDirector(r.id)) return;
    r.spawning = true;
    try {
      const t = team(r.id), body = bodies[t] ?? bodies.ffa;
      r.handle = await actors.spawn({ model: body, origin: r.state.pos, yaw: r.state.yaw });
      actorToPlayer.set(r.handle.id, r.id);
      // Motion bones -> this body's bones by name (team bodies may differ);
      // unmatched bones keep the body's bind pose.
      const names = r.handle.skeleton.names, same = motion && names.length === motion.boneNames.length && names.every((n, i) => n === motion.boneNames[i]);
      if(typeof window!=='undefined')void loadOperatorEmotes().then(library=>{r.emoteMotion=createEmoteRetargeter(THREE,library,{bones:names,bind:r.handle.skeleton.bind});}).catch(()=>{});
      if (motion && !same) {
        const index = new Map(motion.boneNames.map((n, i) => [n, i])), bind = r.handle.skeleton.bind;
        r.remap = { from: names.map(n => index.get(n) ?? -1), out: new Float32Array(bind.flatMap(b => [b[0], b[1], b[2], b[3], b[4], b[5], b[6], 1])) };
      }
    } catch (error) { console.error(error); } finally { r.spawning = false; }
  }
  function onRelay(msg) {
    if (!msg || msg.from === localId || (net && !net.players.some(p => p.id === msg.from))) return;
    const r = remote(msg.from), d = msg.data ?? {};
    if (msg.kind === 'color') { const pc = relayPlayerColor(d); if (pc != null) r.pc = pc; }
    else if (msg.kind === 'state') { const s = readState(d); if (s) { if (s.pc != null) r.pc = s.pc; if (s.crosshair) r.crosshair = s.crosshair; r.state = s; if (!s.alive) r.alive = false; ensureActor(r); } }
    else if (msg.kind === 'hit' && d.target === localId && alive && !isDirector(localId)) {
      if (roundSurvival && !isDirector(msg.from)) return;
      // The host runs the multiplayer bots: its hits may name the bot that fired (mp-bot-match.mjs).
      const byBot = typeof d.by === 'string' && /^bot\d{1,3}$/.test(d.by) && net?.players.find(p => p.id === msg.from)?.host;
      if (!byBot && rules()?.definition.teams && team(msg.from) !== undefined && team(msg.from) === team(localId)) return;
      takeDamage(Number(d.damage) || 0, byBot ? d.by : msg.from, d.weapon, d.location, { penetrated: d.penetrated === true, mod: typeof d.mod === 'string' ? d.mod.slice(0, 24) : '' }, readCam(d.cam));
    }
    else if (msg.kind === 'kill') {
      const victim = String(d.victim ?? ''), killer = d.killer == null ? null : String(d.killer);
      // Human victims report their own death. Bot deaths use mpbot_event.
      if (victim !== msg.from || isDirector(victim) || remotes.get(victim)?.death) return;
      const rr = rules(); if (rr?.players.has(victim)) rr.kill(killer && rr.players.has(killer) ? killer : null, victim);
      if (remotes.has(victim)) { const v = remotes.get(victim); v.alive = false; const list = DEATHS[v.state?.stance === 'crouch' ? 'crouch' : v.state?.stance === 'prone' ? 'prone' : 'stand']; v.death = { clip: list[Math.floor(random() * list.length)], time: 0 }; }
      onFeed({ killer, victim, weapon: typeof d.weapon === 'string' ? d.weapon : '', location: typeof d.location === 'string' ? d.location : '', penetrated: d.penetrated === true, mod: typeof d.mod === 'string' ? d.mod.slice(0, 24) : '', kind: typeof d.kind === 'string' ? d.kind.slice(0, 24) : '' });
      if (Array.isArray(d.assists) && d.assists.includes(localId)) onAssist();
    }
    else if (msg.kind === 'respawn') { rules()?.respawn(msg.from); r.alive = true; r.death = null; }
  }
  function takeDamage(amount, from, weapon, location, meta = {}, cam = null) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const damage = Math.max(0, Math.min(1000, amount));
    sinceDamage = 0;
    if (typeof from === 'string' && from && from !== localId) damagedBy.set(from, Date.now());
    health -= damage; onDamage({ amount: damage, from, location, health: Math.max(0, health) });
    if (health <= 0) die(from, weapon, location, meta, cam);
  }
  function die(killer, weapon, location = '', meta = {}, cam = null) {
    alive = false; deadFor = 0; health = 0;
    const now = Date.now();
    const assists = [...damagedBy].filter(([id, at]) => id !== killer && now - at < 10000).map(([id]) => id).slice(0, 8);
    damagedBy.clear();
    rules()?.kill(killer && rules().players.has(killer) ? killer : null, localId);
    const kill = { victim: localId, killer, weapon: String(weapon ?? '').slice(0, 32), location: String(location ?? '').slice(0, 24), assists };
    if (meta.penetrated) kill.penetrated = true;
    if (meta.mod) kill.mod = String(meta.mod).slice(0, 24);
    net?.relay('kill', kill);
    onFeed({ killer, victim: localId, weapon: weapon ?? '', location: location ?? '', penetrated: !!meta.penetrated, mod: meta.mod ?? '' });
    onLocalDeath({ killer, weapon: weapon ?? '', location: location ?? '', view: cam });
  }
  if (net) unsubscribe = net.onRelay(onRelay) ?? (() => {});
  return {
    get health() { return health; }, get alive() { return alive; }, get remotes() { return remotes; },
    playerOfActor: actorId => actorToPlayer.get(actorId) ?? null,
    // Shot traces: the nearest original hit box of a remote player.
    hitTest(start, end) {
      const h = actors?.hitTest(start, end); if (!h) return null;
      const id = actorToPlayer.get(h.actorId), r = id && remotes.get(id);
      return r && r.alive && !isDirector(id) ? { ...h, playerId: id } : null;
    },
    // A local bullet hit a remote player: shooter-reported, original multipliers.
    reportHit(hit) {
      if (roundSurvival) return null; // survivors cooperate; Director has no body
      const target = hit.actor?.playerId; if (!target || !alive || isDirector(target)) return null;
      const t = team(target), me = team(localId);
      if (rules()?.definition.teams && t !== undefined && t === me) return null; // no friendly fire
      if (!Number.isFinite(hit.damage) || hit.damage <= 0) return null;
      const damage = Math.min(1000, Math.round(hit.damage * locationMultiplier(stats?.[hit.weapon], hit.actor.hitLocation)));
      if (!(damage > 0)) return null;
      const hitRelay = { target, weapon: hit.weapon, damage, location: hit.actor.hitLocation };
      if (hit.penetrated) hitRelay.penetrated = true;
      if (typeof hit.mod === 'string' && hit.mod) hitRelay.mod = hit.mod.slice(0, 24);
      net?.relay('hit', hitRelay);
      return { target, damage, location: hit.actor.hitLocation };
    },
    step(dt, local) {
      if (!Number.isFinite(dt) || dt < 0) return;
      const beforeDamage = sinceDamage;
      sinceDamage += dt;
      if (roundSurvival && alive && sinceDamage > 2.5) health = maxHealth;
      else if (alive && !roundSurvival && sinceDamage > MP_REGEN_DELAY) {
        const seconds = beforeDamage >= MP_REGEN_DELAY ? dt : Math.min(dt, Math.max(0, sinceDamage - MP_REGEN_DELAY));
        health = Math.min(maxHealth, health + seconds * MP_REGEN_RATE);
      }
      if (!alive) {
        deadFor += dt;
        if (!roundSurvival && deadFor >= RESPAWN_SECONDS && canRespawn() && rules()?.respawn(localId) !== false) { alive = true; health = maxHealth; sinceDamage = 0; damagedBy.clear(); const spawn = onLocalRespawn(); net?.relay('respawn', { spawn: spawn?.origin ?? null }); }
      }
      sendTimer -= dt;
      if (net && sendTimer <= 0) {
        sendTimer = 1 / STATE_HZ;
        const payload = { ...local, health, alive };
        // The packed colour rides the first state and later states only when it changes.
        if (!(Number.isInteger(payload.pc) && payload.pc !== sentPc)) delete payload.pc;
        else sentPc = payload.pc;
        net.relay('state', stateMessage(payload));
      }
    },
    // Host-run bots hit the host's own player here (no relay); ignored while dead.
    damageLocal(amount, killer = null, weapon = '', location = 'torso_upper', cam = null) {
      if (!alive || isDirector(localId)) return { health, dead: !alive, ignored: true };
      takeDamage(amount, killer, weapon, location, { mod: /^(rcxd|predator_missile)$/.test(weapon) ? 'MOD_KILLSTREAK' : '' }, readCam(cam)); return { health: Math.max(0, health), dead: !alive, killed: !alive };
    },
    // Round-based modes (S&D): everyone comes back at the round start, wherever the round puts them.
    forceRespawn(spawn = null) {
      const player = rules()?.players.get(localId); if (player) player.alive = true;
      const was = alive; alive = true; health = maxHealth; deadFor = 0; sinceDamage = 0; damagedBy.clear();
      const s = onLocalRespawn(spawn); if (!was) net?.relay('respawn', { spawn: s?.origin ?? null }); return true;
    },
    roundRespawn() { if (alive || !roundSurvival) return false; rules()?.respawn(localId); alive = true; health = maxHealth; deadFor = 0; sinceDamage = 0; damagedBy.clear(); const spawn = onLocalRespawn(); net?.relay('respawn', { spawn: spawn?.origin ?? null }); return true; },
    setMaxHealth(value) { if (Number.isFinite(value) && value >= 100 && value <= 250) { maxHealth = value; health = Math.min(health, maxHealth); } },
    heal(amount) { if (alive && Number.isFinite(amount) && amount > 0) health = Math.min(maxHealth, health + amount); },
    // Animate remote bodies: latest state, eased position, pb_* clip by state.
    render(dt) {
      const pose = (r, sampled) => {
        if (!r.remap) return sampled;
        r.remap.from.forEach((src, i) => { if (src >= 0) r.remap.out.set(sampled.subarray(src * 8, src * 8 + 8), i * 8); });
        return r.remap.out;
      };
      for (const r of remotes.values()) {
        const h = r.handle; if (!h || !r.state || !motion) continue;
        const s = r.state, p = h.origin, k = Math.min(1, dt * 12);
        const ease = r.ease ?? (r.ease = [0, 0, 0]);
        ease[0] = p[0] + ((s.pos[0] ?? p[0]) - p[0]) * k; ease[1] = p[1] + ((s.pos[1] ?? p[1]) - p[1]) * k; ease[2] = p[2] + ((s.pos[2] ?? p[2]) - p[2]) * k;
        h.setTransform(ease, s.yaw);
        if (r.death) { r.death.time += dt; h.setPose(pose(r, motion.sample(r.death.clip, r.death.time, { loop: false }))); continue; }
        const pick = selectPlayerClip(s), clip = motion.clips.get(pick.clip), speed = Math.hypot(s.vel[0], s.vel[1]);
        const rate = clip?.speed > 1 && speed > 20 ? Math.min(2, Math.max(.5, speed / clip.speed)) : 1;
        if (r.shown !== pick.clip) { r.shown = pick.clip; r.time = 0; }
        r.time += dt * rate; h.setPose(pose(r, motion.sample(pick.clip, r.time, { loop: pick.loop })));
        if (s.emote && r.emoteMotion) {
          const matrices = r.emoteMotion.sample(s.emote.id, s.emote.elapsed);
          if (matrices) {
            const stride = matrices.length * 8;
            if (!r.emotePose || r.emotePose.length !== stride) r.emotePose = new Float32Array(stride);
            const out = r.emotePose, boneP = r.emoteP ?? (r.emoteP = new THREE.Vector3()), boneQ = r.emoteQ ?? (r.emoteQ = new THREE.Quaternion()), boneS = r.emoteS ?? (r.emoteS = new THREE.Vector3());
            for (let i = 0; i < matrices.length; i++) {
              matrices[i].decompose(boneP, boneQ, boneS);
              const o = i * 8;
              out[o] = boneQ.x; out[o + 1] = boneQ.y; out[o + 2] = boneQ.z; out[o + 3] = boneQ.w;
              out[o + 4] = boneP.x; out[o + 5] = boneP.y; out[o + 6] = boneP.z; out[o + 7] = 1;
            }
            h.setPose(out);
          }
        }
      }
    },
    dispose() { unsubscribe(); for (const r of remotes.values()) r.handle?.remove(); remotes.clear(); },
    _onRelay: onRelay,
  };
}
