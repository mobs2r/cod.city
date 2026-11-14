// Kino der Toten co-op (2-4 players) over coop-session.mjs. The host runs the
// zombies AI; clients draw its snapshot (kino-coop-view.mjs) and send their
// hits to the host, which awards their points back. Each player keeps their own
// points, weapons and perks; world changes are replayed on every peer:
//  - doors, power, traps and the teleporter: the same interactable is used with
//    a free context (no cost, nothing given to the replaying player);
//  - the Mystery Box: the buyer's spin description is replayed (only the buyer
//    can take the weapon); the host's chest order is synced at start;
//  - window boards: the host's tears and everyone's rebuilds, per chunk.
// Last stand / revive / bleed-out: coop-laststand.mjs. Quick Revive costs 1500
// (createPerks({ solo: false })).
import { createCoopSession } from './coop-session.mjs';
import { createCoopLastStand } from './coop-laststand.mjs';
import { createKinoSnapshotView, kinoCoopBody } from './kino-coop-view.mjs';

// Interactables whose use changes the shared world (replayed on every peer).
export const KINO_SHARED_KINDS = Object.freeze(['door', 'power', 'trap', 'teleporter', 'teleporter-pad']);
// _zombiemode_powerups: a grab works for every player. The host's AI sees the grab; its
// banner, Max Ammo (every player's weapons) and Fire Sale (every box) are replayed here.
// Nuke (+400) and Carpenter (+200) pay every player (get_players() loop).
export const KINO_POWERUPS = Object.freeze(['nuke', 'insta_kill', 'double_points', 'full_ammo', 'carpenter', 'fire_sale']);
export const TEAM_POWERUP_REASONS = Object.freeze(['nuke_powerup', 'carpenter_powerup']);
const FREE_ECONOMY = Object.freeze({ spend: () => true, add: () => {}, points: Infinity, unlimited: true });

export function isKinoCoopNet(net) { return !!net && Array.isArray(net.players) && net.players.length > 1 && (net.playlist ?? 'zombies') === 'zombies'; }

export function createKinoCoop({ net, actors, playerMotion = null, zombieMotions = null, game }) {
  const session = createCoopSession({ net, actors, motion: playerMotion, bodyFor: kinoCoopBody,bodyVisible:id=>!game.visualBodyReady?.(id), onEvent, onSnapshot, onHit, onPoints, onHitResult: hit => game.onHitResult?.(hit) });
  const isHost = session.isHost, localId = session.localId;
  const view = !isHost && zombieMotions ? createKinoSnapshotView({ actors, motions: zombieMotions }) : null;
  const lastStand = createCoopLastStand({
    onDown: () => game.onDown(), onRevived: by => game.onRevived(by), onBleedOut: () => game.onBleedOut(), onRespawn: () => game.onRespawn(),
  });
  const suppress = new Set(); // board transitions applied from the network (not re-broadcast)
  let boardStates = null, orderSent = new Set(), snapRound = 0, snapPhase = null, gameOverShown = false;

  function freeCtx() { return { ...game.ctx(), economy: FREE_ECONOMY, remote: true }; }
  function onEvent(e, d, from) {
    if(e==='projectile'){
      const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<100000);
      if(['ray_gun_zm','ray_gun_upgraded_zm'].includes(d.weapon)&&vector(d.origin)&&vector(d.dir)&&Math.abs(Math.hypot(...d.dir)-1)<.01)game.receiveProjectile?.(d,from);
      return;
    }
    if (e === 'damage' && d.target === localId) game.damageLocal(Number(d.amount) || 0, { mod: typeof d.mod === 'string' ? d.mod : 'MOD_MELEE', attacker: typeof d.attacker === 'string' ? d.attacker : 'zombie' });
    else if (e === 'revive' && d.target === localId) lastStand.revived(from);
    else if (e === 'grenade' && ['frag_grenade_zm', 'zombie_cymbal_monkey', 'claymore_zm'].includes(d.name)) {
      const vector = v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) < 100000);
      if ([d.origin, d.forward, d.velocity].every(vector) && Math.abs(Math.hypot(...d.forward) - 1) < .01 && Number.isFinite(d.cooked) && d.cooked >= 0 && d.cooked <= 8) game.receiveGrenade?.(d, from);
    }
    else if (e === 'use') {
      const item = game.interactables[d.i];
      if (item && KINO_SHARED_KINDS.includes(item.kind) && item.kind === d.kind) try { item.use(freeCtx()); } catch (error) { console.error(error); }
    }
    else if (e === 'box_spin') game.box()?.replay(d.spin);
    else if (e === 'box_take') game.box()?.remoteTaken();
    else if (e === 'box_order' && !isHost) game.box()?.syncOrder(d);
    else if (e === 'board') {
      const b = game.barriers(); if (!b) return;
      const ok = d.s === 'tear' ? b.tearChunk(d.w | 0, d.c | 0) : d.s === 'repair' ? b.repairChunk(d.w | 0, d.c | 0, !!d.fast) : false;
      if (ok) suppress.add(`${d.w | 0}:${d.c | 0}:${d.s === 'tear' ? 'mid_tear' : 'mid_repair'}`);
    }
    else if (e === 'powerup' && !isHost && from === session.hostId && KINO_POWERUPS.includes(d.name)) game.onPowerup?.(d.name, d.collector);
    // The host applied this player's grenade to its zombies: hit markers and kills for the thrower.
    else if (e === 'grenade_result' && !isHost && from === session.hostId && d.to === localId) game.onGrenadeResult?.({ hits: Math.max(0, Math.min(64, d.hits | 0)), kills: Math.max(0, Math.min(64, d.kills | 0)) });
    else if (e === 'restart') game.restart(from);
  }
  // Client: the host's AI state.
  function onSnapshot(snap) {
    view?.apply(snap);
    game.onSnapshot?.(snap);
    if (Number.isSafeInteger(snap.round) && snap.round > snapRound) { const was = snapRound; snapRound = snap.round; if (was > 0) game.roundComplete?.(snap.round - 1); game.roundStart(snap.round); lastStand.roundStart(); }
    if (snap.phase === 'intermission' && snapRound > 0) game.roundComplete?.(snapRound);
    if (snap.phase !== snapPhase) { snapPhase = snap.phase; if (snap.phase === 'over' && !gameOverShown) { gameOverShown = true; game.gameOver(snapRound); } }
  }
  // Host: a client's bullet on one of the host's actors.
  function onHit(from, d) {
    const ai = game.ai(); if (!ai || !Number.isFinite(d.handle)) return;
    if (!Number.isFinite(d.amount) || d.amount <= 0) { session.confirmHit(from, d.request, null); return; }
    try {
      const result = ai.damageActor(d.handle, { amount: Math.max(0, Math.min(100000, Number(d.amount) || 0)), weapon: String(d.weapon ?? ''), hitLocation: String(d.hitLocation ?? 'none'), mod: String(d.mod ?? 'MOD_RIFLE_BULLET'), point: Array.isArray(d.point) ? d.point : null, playerId: from });
      session.confirmHit(from, d.request, result);
    } catch (error) { console.error(error); }
  }
  function onPoints({ points, reason }) { game.economy()?.add(points, reason); }

  // Board transitions this peer made (AI tears on the host, its own rebuilds).
  function watchBoards() {
    const b = game.barriers(); if (!b) return;
    const now = b.windows.map(w => w.chunks.map(c => c.state));
    if (boardStates) now.forEach((states, wi) => states.forEach((s, ci) => {
      if (s === boardStates[wi][ci] || (s !== 'mid_tear' && s !== 'mid_repair')) return;
      const key = `${wi}:${ci}:${s}`;
      if (suppress.delete(key)) return;
      if (s === 'mid_tear' && !isHost) return; // only the host's zombies tear boards
      session.event('board', { w: wi, c: ci, s: s === 'mid_tear' ? 'tear' : 'repair', fast: !!b.windows[wi].chunks[ci].anim?.fast });
    }));
    boardStates = now;
  }

  return {
    visualPlayers:()=>session.teammates(),
    session, lastStand, view, isHost, localId,
    throwGrenade(data) { session.event('grenade', data); },
    projectile(data){session.event('projectile',data);},
    // Host: a powerup grab, replayed on every client; a client's grenade result back to it.
    powerup(name, collector) { if (isHost && KINO_POWERUPS.includes(name)) session.event('powerup', { name, ...(typeof collector === 'string' ? { collector } : {}) }); },
    grenadeResult(to, { hits = 0, kills = 0 } = {}) { if (isHost && to && to !== localId && (hits || kills)) session.event('grenade_result', { to, hits, kills }); },
    // Host: points every player earns (nuke / carpenter); the host's own share goes through its economy.
    awardAll(points, reason) { if (isHost) for (const t of session.teammates()) session.award(t.id, points, reason); },
    get round() { return snapRound; },
    // Extra AI world hooks on the host.
    aiWorld: {
      players: () => session.players(),
      damageRemotePlayer: (id, amount, info = {}) => session.event('damage', { target: id, amount: Math.round(amount), mod: String(info.mod ?? 'MOD_MELEE'), attacker: String(info.attacker ?? 'zombie') }),
      awardPoints: (id, points, reason) => session.award(id, points, reason),
    },
    // Input while downed (crawl prone, no jump/sprint) or bled out (frozen).
    filterPacket(packet) {
      if (lastStand.out) return { ...packet, moveX: 0, moveY: 0, fire: false, jump: false, jumpRequested: false, sprint: false, use: false, pressed: {} };
      if (lastStand.downed) return { ...packet, stance: 'prone', sprint: false, jump: false, jumpRequested: false, pressed: { ...(packet.pressed ?? {}), use: false, switchWeapon: false, melee: false } };
      return packet;
    },
    step(dt, { player, packet, w, yaw, pitch }) {
      // Revive a downed teammate by holding use within the original radius.
      const teammates = session.teammates().map(t => ({ id: t.id, pos: t.pos, downed: t.downed, out: t.out }));
      const revived = lastStand.step(dt, { useHeld: !!packet.use, teammates, self: { position: player.position, quickRevive: game.perks()?.has('specialty_quickrevive') } });
      if (revived) session.event('revive', { target: revived });
      const inv = game.inventory().state, perks = game.perks();
      session.step(dt, { pos: player.position, vel: player.velocity, yaw, pitch, stance: lastStand.downed ? 'prone' : player.stance, weapon: inv.weapon, ads: !!packet.ads, firing: !!w?.fireAccepted, sprint: !!player.sprint,
        health: perks?.player.health ?? 100, downed: lastStand.downed, out: lastStand.out, points: game.economy()?.points ?? 0,appearance:game.appearance,weaponFinish:game.weaponFinish?.(),emote:game.emote?.(),perks:perks?.owned??[],pc:game.playerColor?.() }, { snapshot: isHost ? () => { const snap = game.ai()?.snapshot?.() ?? null; const extra = game.worldSnapshot?.() ?? null; if (!snap && !extra) return null; return { ...(snap ?? { actors: [] }), ...(extra ?? {}) }; } : null });
      // The host's chest order once per joining player.
      if (isHost) for (const t of session.teammates()) if (!orderSent.has(t.id)) { orderSent.add(t.id); const o = game.box()?.order; if (o) session.event('box_order', o); }
      watchBoards();
    },
    // After a local buy: replay world changes on the other peers.
    bought(item, result) {
      if (!result?.bought) return;
      if (result.kind === 'box' && result.spin) session.event('box_spin', { spin: result.spin });
      else if (result.kind === 'box-weapon') session.event('box_take', {});
      else if (KINO_SHARED_KINDS.includes(item.kind)) { const i = game.interactables.indexOf(item); if (i >= 0) session.event('use', { i, kind: item.kind }); }
    },
    // Client: a local bullet on a drawn zombie goes to the host.
    hit(hit, amount) {
      if (isHost || !view) return false;
      const handle = view.remoteHandle(hit.actor.actorId); if (handle == null) return true;
      session.hit({ handle, amount, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, mod: hit.mod, point: hit.point });
      return true;
    },
    // HUD line for the co-op states (bleeding out, reviving, revive prompt).
    hint(position) {
      if (lastStand.out) return 'You bled out · you return at the start of the next round';
      if (lastStand.downed) return `Bleeding out · ${Math.ceil(lastStand.bleedout)}`;
      const r = lastStand.reviving; if (r) { const t = session.teammates().find(x => x.id === r.target); return `Reviving ${t?.name ?? 'teammate'} · ${Math.round(r.progress * 100)}%`; }
      const near = lastStand.reviveTarget(session.teammates().map(t => ({ ...t, pos: t.pos })), position);
      return near ? `Hold E to revive ${near.name}` : '';
    },
    restartRequest() { if (isHost) session.event('restart', {}); },
    // After an in-place restart: everyone up, the drawn zombies and rounds cleared.
    reset() { session.resetHits(); lastStand.reset(); view?.clear?.(); snapRound = 0; snapPhase = null; gameOverShown = false; boardStates = null; suppress.clear(); orderSent = new Set(); },
    render(dt) { view?.render(dt); session.render(dt); },
    dispose() { view?.dispose(); session.dispose(); },
  };
}
