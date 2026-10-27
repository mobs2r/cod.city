// Survival co-op (2 players) over coop-session.mjs. The host runs the survival
// AI; the client draws its snapshot with its own survival world (the same
// map-resident bodies and pb_* animation states the host uses), sends its hits
// to the host and gets its kill cash back. Wave banners and the game over
// follow the host's snapshot. Last stand / revive / bleed-out: coop-laststand.mjs
// (Black Ops Wii _laststand values; the MW3 Wii scripts are not decoded).
import { createCoopSession } from './coop-session.mjs';
import { createCoopLastStand } from './coop-laststand.mjs';

export function isSurvivalCoopNet(net) { return !!net && Array.isArray(net.players) && net.players.length > 1 && net.playlist === 'survival_coop'; }

// Client: host actors drawn through the local survival world's infantry.
export function createSurvivalSnapshotView({ sw }) {
  const live = new Map(), byLocal = new Map();
  let wave = 0, phase = null;
  function ensure(a) {
    let v = live.get(a.id); if (v) return v;
    v = { id: a.id, kind: a.kind, handle: null, remote: a.handle, pos: a.pos.slice(), target: a.pos.slice(), yaw: a.yaw, yawTarget: a.yaw, anim: a.anim, dead: false, gone: 0 };
    live.set(a.id, v);
    sw.infantry.spawn({ kind: a.kind, origin: a.pos, yaw: a.yaw,appearance:a.appearance,cosmetic:a.cosmetic }).then(h => { if (!live.has(a.id)) { h.remove(); return; } v.handle = h; byLocal.set(h.id, v); }, error => console.error('Co-op infantry failed to spawn.', error));
    return v;
  }
  return {
    get wave() { return wave; }, get phase() { return phase; }, get count() { return live.size; },
    apply(snap) {
      const seen = new Set();
      for (const a of snap.actors ?? []) {
        if (!Number.isFinite(a.id) || !Array.isArray(a.pos) || a.pos.length !== 3) continue;
        seen.add(a.id); const v = ensure(a);
        v.target = a.pos.slice(); v.yawTarget = a.yaw; v.remote = a.handle; v.anim = a.anim; v.dead = !!a.dead; v.gone = 0;
      }
      for (const v of live.values()) if (!seen.has(v.id)) v.gone++;
      for (const [id, v] of live) if (v.gone > 3) { v.handle?.remove(); if (v.handle) byLocal.delete(v.handle.id); live.delete(id); }
      return { wave: snap.wave, phase: snap.phase };
    },
    render(dt) {
      const k = Math.min(1, dt * 10);
      for (const v of live.values()) {
        const h = v.handle; if (!h) continue;
        v.pos = v.pos.map((n, i) => n + (v.target[i] - n) * k); v.yaw += (((v.yawTarget - v.yaw) + 540) % 360 - 180) * k;
        h.setTransform(v.pos, v.yaw);
        if (v.anim) h.setAnim({ move: v.anim.vel, stance: v.anim.stance, aim: v.anim.fire, melee: v.anim.melee, death: v.dead || undefined });
        else if (v.dead) h.setAnim({ death: true });
      }
    },
    remoteHandle(localHandleId) { const v = byLocal.get(localHandleId); return v && !v.dead ? v.remote : null; },
    clear() { for (const v of live.values()) v.handle?.remove(); live.clear(); byLocal.clear(); wave = 0; phase = null; },
    dispose() { this.clear(); },
  };
}

export function createSurvivalCoop({ net, actors, playerMotion = null, bodyFor, sw = null, game }) {
  const session = createCoopSession({ net, actors, motion: playerMotion, bodyFor, onEvent, onSnapshot, onHit, onPoints, onHitResult: hit => game.onHitResult?.(hit) });
  const isHost = session.isHost, localId = session.localId;
  const view = !isHost && sw ? createSurvivalSnapshotView({ sw }) : null;
  const lastStand = createCoopLastStand({ onDown: () => game.onDown(), onRevived: by => game.onRevived(by), onBleedOut: () => game.onBleedOut(), onRespawn: () => game.onRespawn() });
  let snapWave = 0, snapPhase = null, overShown = false;
  function onEvent(e, d, from) {
    if (e === 'damage' && d.target === localId) game.damageLocal(Number(d.amount) || 0, { mod: typeof d.mod === 'string' ? d.mod : 'MOD_RIFLE_BULLET', attacker: typeof d.attacker === 'string' ? d.attacker : 'enemy', point: Array.isArray(d.point) ? d.point : null });
    else if (e === 'revive' && d.target === localId) lastStand.revived(from);
    else if (e === 'restart') game.restart(from);
  }
  function onSnapshot(snap) {
    view?.apply(snap);
    if (Number.isSafeInteger(snap.wave) && snap.wave > snapWave) { const was = snapWave; snapWave = snap.wave; if (was > 0) game.waveComplete?.(snap.wave - 1); game.waveStart(snap.wave); lastStand.roundStart(); }
    if (snap.phase === 'intermission' && snapWave > 0) game.waveComplete?.(snapWave);
    if (snap.phase !== snapPhase) { snapPhase = snap.phase; if (snap.phase === 'over' && !overShown) { overShown = true; game.gameOver(snapWave); } }
  }
  function onHit(from, d) {
    const ai = game.ai(); if (!ai || !Number.isFinite(d.handle)) return;
    if (!Number.isFinite(d.amount) || d.amount <= 0) { session.confirmHit(from, d.request, null); return; }
    try {
      const result = ai.damageActor(d.handle, { amount: Math.max(0, Math.min(100000, Number(d.amount) || 0)), weapon: String(d.weapon ?? ''), hitLocation: String(d.hitLocation ?? 'none'), mod: String(d.mod ?? 'MOD_RIFLE_BULLET'), point: Array.isArray(d.point) ? d.point : null, playerId: from });
      session.confirmHit(from, d.request, result);
    } catch (error) { console.error(error); }
  }
  function onPoints({ points, reason }) { game.economy()?.add(points, reason); }
  return {
    session, lastStand, view, isHost, localId,
    get wave() { return snapWave; },
    aiWorld: {
      players: () => session.players(),
      damageRemotePlayer: (id, amount, info = {}) => session.event('damage', { target: id, amount: Math.round(amount), mod: String(info.mod ?? 'MOD_RIFLE_BULLET'), attacker: String(info.attacker ?? 'enemy'), point: Array.isArray(info.point) ? info.point : null }),
      awardPoints: (id, points, reason) => session.award(id, points, reason),
    },
    filterPacket(packet) {
      if (lastStand.out) return { ...packet, moveX: 0, moveY: 0, fire: false, jump: false, jumpRequested: false, sprint: false, use: false, pressed: {} };
      if (lastStand.downed) return { ...packet, stance: 'prone', sprint: false, jump: false, jumpRequested: false, pressed: { ...(packet.pressed ?? {}), use: false, switchWeapon: false, melee: false } };
      return packet;
    },
    step(dt, { player, packet = {}, firing = false, yaw = 0, pitch = 0, health = 100, weapon = '' }) {
      const teammates = session.teammates().map(t => ({ id: t.id, pos: t.pos, downed: t.downed, out: t.out }));
      const revived = lastStand.step(dt, { useHeld: !!packet.use, teammates, self: { position: player.position } });
      if (revived) session.event('revive', { target: revived });
      session.step(dt, { pos: player.position, vel: player.velocity, yaw, pitch, stance: lastStand.downed ? 'prone' : player.stance, weapon, ads: !!packet.ads, firing, sprint: !!player.sprint, health, downed: lastStand.downed, out: lastStand.out, points: game.economy()?.points ?? 0,emote:game.emote?.(),weaponFinish:game.weaponFinish?.(),appearance:game.appearance,pc:game.playerColor?.() },
        { snapshot: isHost ? () => game.ai()?.snapshot?.() ?? null : null });
    },
    hit(hit, amount) {
      if (isHost || !view) return false;
      const handle = view.remoteHandle(hit.actor.actorId); if (handle == null) return true;
      session.hit({ handle, amount, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, mod: hit.mod, point: hit.point });
      return true;
    },
    hint(position) {
      if (lastStand.out) return 'You bled out · you return at the start of the next wave';
      if (lastStand.downed) return `Bleeding out · ${Math.ceil(lastStand.bleedout)}`;
      const r = lastStand.reviving; if (r) { const t = session.teammates().find(x => x.id === r.target); return `Reviving ${t?.name ?? 'teammate'} · ${Math.round(r.progress * 100)}%`; }
      const near = lastStand.reviveTarget(session.teammates(), position);
      return near ? `Hold [use] to revive ${near.name}` : '';
    },
    restartRequest() { if (isHost) session.event('restart', {}); },
    reset() { session.resetHits(); lastStand.reset(); view?.clear(); snapWave = 0; snapPhase = null; overShown = false; },
    render(dt) { view?.render(dt); session.render(dt); },
    dispose() { view?.dispose(); session.dispose(); },
  };
}
