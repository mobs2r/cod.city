// Co-op session over the matchmaking relay (match-net.mjs, MATCHMAKING.md
// "Co-op channel"), shared by Kino Zombies and Survival:
//  - every client sends its player state at 20 Hz (kind 'state');
//  - the host runs the AI and relays ai.snapshot() at ~10 Hz (kind 'zsnap',
//    split into parts that fit the relay's 4 KB frames);
//  - clients send their hits on AI actors to the host (kind 'zhit'), the host
//    applies them with the shooter's playerId and awards points back
//    (kind 'points');
//  - world events (doors, box, revives, downs, damage) go to everyone (kind 'coop').
// Remote players are drawn as original bodies (bodyFor) animated by the pb_*
// clips. The relay is not authoritative (MATCHMAKING.md).
import { selectPlayerClip } from './mp-player-anim.mjs';
import {operatorAppearance,visualPerks,visualWeaponFinish} from './operator-state.mjs';
import { directorSnapshotParts, createDirectorSnapshotAssembler } from './director-snapshot.mjs';

export const COOP_STATE_HZ = 20, COOP_SNAPSHOT_HZ = 10;
import {readOperatorEmote} from '../operator-emotes.mjs';
import { relayPlayerColor } from './player-color.mjs';
import { acceptCrosshairCode } from './crosshair-style.mjs';
const PART_BYTES = 3200; // well under the 4096-byte relay frame limit
const finite3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v.map(n => Math.round(n * 10) / 10) : null;

const packedColor = value => relayPlayerColor({ pc: value });
export function coopStateMessage(s) {
  const pc = packedColor(s.pc);
  const crosshair = acceptCrosshairCode(s.crosshair);
  return { pos: finite3(s.pos), vel: finite3(s.vel) ?? [0, 0, 0], yaw: Math.round((s.yaw ?? 0) * 10) / 10, pitch: Math.round((s.pitch ?? 0) * 10) / 10,
    stance: ['stand', 'crouch', 'prone'].includes(s.stance) ? s.stance : 'stand', weapon: String(s.weapon ?? '').slice(0, 32), ads: !!s.ads, firing: !!s.firing, sprint: !!s.sprint,
    health: Math.max(0, Math.min(1000, Math.round(s.health ?? 0))), downed: !!s.downed, out: !!s.out, points: Math.max(0, Math.min(10000000, Math.round(s.points ?? 0))),...(pc == null ? {} : { pc }),...(crosshair ? { crosshair } : {}),...(s.appearance?{appearance:operatorAppearance(s.appearance)}:{}),...visualWeaponFinish(s.weaponFinish),...(readOperatorEmote(s.emote)?{emote:readOperatorEmote(s.emote)}:{}),...(s.perks?{perks:visualPerks(s.perks)}:{}) };
}
export function readCoopState(d) {
  const pos = finite3(d?.pos); if (!pos) return null;
  const pc = packedColor(d?.pc);
  const crosshair = acceptCrosshairCode(d?.crosshair);
  return { pos, vel: finite3(d.vel) ?? [0, 0, 0], yaw: Number.isFinite(d.yaw) ? d.yaw : 0, pitch: Number.isFinite(d.pitch) ? d.pitch : 0, stance: ['stand', 'crouch', 'prone'].includes(d.stance) ? d.stance : 'stand',
    weapon: typeof d.weapon === 'string' ? d.weapon : '', ads: !!d.ads, firing: !!d.firing, sprint: !!d.sprint, health: Number.isFinite(d.health) ? d.health : 100, downed: !!d.downed, out: !!d.out, points: Number.isFinite(d.points) ? d.points : 0,...(pc == null ? {} : { pc }),...(crosshair ? { crosshair } : {}),...(d.appearance?{appearance:operatorAppearance(d.appearance)}:{}),...visualWeaponFinish(d.weaponFinish),...(readOperatorEmote(d.emote)?{emote:readOperatorEmote(d.emote)}:{}),...(d.perks?{perks:visualPerks(d.perks)}:{}) };
}

// Split a snapshot into relay parts: shared fields in each, actors divided.
export function snapshotParts(snapshot, seq, maxBytes = PART_BYTES) {
  const { actors = [], ...base } = snapshot, parts = [];
  let current = [];
  const size = list => JSON.stringify({ ...base, seq, part: 0, parts: 99, actors: list }).length;
  for (const a of actors) {
    if (current.length && size([...current, a]) > maxBytes) { parts.push(current); current = []; }
    current.push(a);
  }
  parts.push(current);
  return parts.map((list, i) => ({ ...base, seq, part: i, parts: parts.length, actors: list }));
}
// Reassembles parts per seq; returns the full snapshot once every part is in.
export function createSnapshotAssembler() {
  let seq = -1, got = [], newest = -1;
  return part => {
    if (!Number.isSafeInteger(part?.seq) || part.seq < 0 || !Number.isInteger(part.part) || !Number.isInteger(part.parts) || part.parts < 1 || part.parts > 16 || part.part < 0 || part.part >= part.parts) return null;
    if (part.seq <= newest || part.seq < seq) return null; // completed/older snapshots cannot replay
    if (part.seq !== seq) { seq = part.seq; got = new Array(part.parts).fill(null); }
    if (got.length !== part.parts) return null;
    got[part.part] = part;
    if (got.some(p => !p)) return null;
    newest = seq;
    const { part: _p, parts: _n, seq: _s, actors: _a, ...base } = got[0];
    return { ...base, actors: got.flatMap(p => Array.isArray(p.actors) ? p.actors : []) };
  };
}

export function createCoopSession({ net, actors = null, motion = null, bodyFor = () => null, bodyVisible=()=>true,onEvent = () => {}, onSnapshot = () => {}, onHit = () => {}, onPoints = () => {}, onHitResult = () => {}, random = Math.random, sendState = true, directorSnapshots = false }) {
  const localId = net.you, isHost = net.players.find(p => p.id === localId)?.host !== false;
  const index = id => Math.max(0, net.players.findIndex(p => p.id === id));
  const remotes = new Map();
  const hostId = net.players.find(p => p.host)?.id, pendingHits = new Map(), lastHitRequest = new Map();
  let hitSequence = 0;
  let sendTimer = 0, snapTimer = 0, seq = 0, unsubscribe = () => {}, sentPc;
  const assemble = directorSnapshots ? createDirectorSnapshotAssembler() : createSnapshotAssembler();
  function remote(id) {
    if (!remotes.has(id)) remotes.set(id, { id, name: net.players.find(p => p.id === id)?.name ?? 'Player', state: null, handle: null, spawning: false, shown: null, time: 0, remap: null });
    return remotes.get(id);
  }
  async function ensureBody(r) {
    if (r.handle || r.spawning || !actors || !r.state) return;
    const body = bodyFor(index(r.id), r.id); if (!body) return;
    r.spawning = true;
    try {
      r.handle = await actors.spawn({ ...body, origin: r.state.pos, yaw: r.state.yaw, hittable: false });
      const names = r.handle.skeleton.names;
      if (motion && !(names.length === motion.boneNames.length && names.every((n, i) => n === motion.boneNames[i]))) {
        const map = new Map(motion.boneNames.map((n, i) => [n, i])), bind = r.handle.skeleton.bind;
        r.remap = { from: names.map(n => map.get(n) ?? -1), out: new Float32Array(bind.flatMap(b => [b[0], b[1], b[2], b[3], b[4], b[5], b[6], 1])) };
      }
    } catch (error) { console.error('Co-op player body failed to spawn.', error); } finally { r.spawning = false; }
  }
  function onRelay(msg) {
    if (!msg || msg.from === localId || !net.players.some(p => p.id === msg.from)) return;
    const d = msg.data ?? {};
    if (msg.kind === 'color') { const pc = relayPlayerColor(d); if (pc != null) remote(msg.from).pc = pc; }
    else if (msg.kind === 'state') { const s = readCoopState(d); if (s) { const r = remote(msg.from); if (s.pc != null) r.pc = s.pc; if (s.crosshair) r.crosshair = s.crosshair; r.state = s; ensureBody(r); } }
    else if (msg.kind === 'zsnap' && !isHost && msg.from === hostId) { const snap = assemble(d); if (snap) onSnapshot(snap); }
    else if (msg.kind === 'zhit' && isHost) {
      // Requests travel over an ordered socket. Never apply one twice.
      if (d.request !== undefined) {
        if (!Number.isSafeInteger(d.request) || d.request <= (lastHitRequest.get(msg.from) ?? 0)) return;
        lastHitRequest.set(msg.from, d.request);
      }
      onHit(msg.from, d);
    }
    else if (msg.kind === 'zresult' && !isHost && msg.from === hostId && d.to === localId && pendingHits.has(d.request)) {
      const hit = pendingHits.get(d.request); pendingHits.delete(d.request);
      if (d.accepted === true) onHitResult({ killed: d.killed === true, hitLocation: hit.hitLocation });
    }
    else if (msg.kind === 'points' && msg.from === hostId && d.to === localId && Number.isFinite(d.points)) onPoints({ points: d.points, reason: typeof d.reason === 'string' ? d.reason : '' });
    else if (msg.kind === 'coop' && typeof d.e === 'string') onEvent(d.e, d, msg.from);
  }
  unsubscribe = net.onRelay(onRelay) ?? (() => {});
  function publishSnapshot(snapshot) {
    if (!isHost || !snapshot) return;
    for (const part of (directorSnapshots ? directorSnapshotParts : snapshotParts)(snapshot, seq++)) net.relay('zsnap', part);
    snapTimer = 1 / COOP_SNAPSHOT_HZ;
  }
  return {
    localId, isHost, hostId, get remotes() { return remotes; },
    playerIndex: index,
    // Remote players for the AI's world.players(): bled-out players are not targets.
    players() {
      return [...remotes.values()].filter(r => r.state).map(r => ({ id: r.id, name: r.name, position: r.state.pos, origin: r.state.pos, health: r.state.health, downed: r.state.downed, targetable: !r.state.out, points: r.state.points }));
    },
    // Teammates for revive checks / HUD.
    teammates() { return [...remotes.values()].filter(r => r.state).map(r => ({ id: r.id, name: r.name, ...r.state, ...(r.pc == null ? {} : { pc: r.pc }) })); },
    step(dt, local, { snapshot = null } = {}) {
      sendTimer -= dt;
      if (sendState && sendTimer <= 0) {
        sendTimer = 1 / COOP_STATE_HZ;
        const payload = { ...local };
        if (!(Number.isInteger(payload.pc) && payload.pc !== sentPc)) delete payload.pc;
        else sentPc = payload.pc;
        net.relay('state', coopStateMessage(payload));
      }
      if (isHost && snapshot) {
        snapTimer -= dt;
        if (snapTimer <= 0) { snapTimer = 1 / COOP_SNAPSHOT_HZ; try { publishSnapshot(snapshot()); } catch (error) { console.error(error); } }
      }
    },
    // A terminal campaign transition must be delivered before simulation stops,
    // even if the regular 10 Hz snapshot deadline has not arrived.
    publishSnapshot,
    event(e, data = {}) { net.relay('coop', { ...data, e }); },
    // Client: a hit on a host actor (its handle id from the snapshot).
    hit(data) {
      if (isHost) return;
      const request = ++hitSequence;
      pendingHits.set(request, { hitLocation: data.hitLocation });
      if (pendingHits.size > 256) pendingHits.delete(pendingHits.keys().next().value);
      net.relay('zhit', { ...data, request });
    },
    confirmHit(to, request, result) {
      if (isHost && Number.isSafeInteger(request) && request > 0) net.relay('zresult', { to, request, accepted: result?.accepted === true || result?.killed === true || result?.points > 0, killed: result?.killed === true });
    },
    resetHits() { pendingHits.clear(); },
    // Host: points earned by a remote shooter.
    award(to, points, reason = '') { if (isHost && to !== localId) net.relay('points', { to, points: Math.round(points), reason: String(reason).slice(0, 32) }); },
    render(dt) {
      if (!motion) return;
      for (const r of remotes.values()) {
        const h = r.handle; if (!h || !r.state) continue;
        const s = r.state, p = h.origin, k = Math.min(1, dt * 12);
        h.setVisible(!s.out&&bodyVisible(r.id));
        const ease = r.ease ?? (r.ease = [0, 0, 0]);
        ease[0] = p[0] + ((s.pos[0] ?? p[0]) - p[0]) * k; ease[1] = p[1] + ((s.pos[1] ?? p[1]) - p[1]) * k; ease[2] = p[2] + ((s.pos[2] ?? p[2]) - p[2]) * k;
        h.setTransform(ease, s.yaw);
        // Downed (last stand): the prone pose with the pistol.
        const pick = selectPlayerClip(s.downed ? { ...s, stance: 'prone', vel: [0, 0, 0], sprint: false } : s), clip = motion.clips.get(pick.clip), speed = Math.hypot(s.vel[0], s.vel[1]);
        const rate = clip?.speed > 1 && speed > 20 ? Math.min(2, Math.max(.5, speed / clip.speed)) : 1;
        if (r.shown !== pick.clip) { r.shown = pick.clip; r.time = 0; }
        r.time += dt * rate;
        const sampled = motion.sample(pick.clip, r.time, { loop: pick.loop });
        if (r.remap) { r.remap.from.forEach((src, i) => { if (src >= 0) r.remap.out.set(sampled.subarray(src * 8, src * 8 + 8), i * 8); }); h.setPose(r.remap.out); } else h.setPose(sampled);
      }
    },
    dispose() { unsubscribe(); pendingHits.clear(); for (const r of remotes.values()) r.handle?.remove(); remotes.clear(); },
    _onRelay: onRelay,
  };
}
