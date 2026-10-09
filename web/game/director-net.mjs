import { createCoopSession } from './coop-session.mjs';
import { createSurvivalSnapshotView } from './survival-coop.mjs';
export function createDirectorNet({ net, sw, ai, players, stats, zombieView = null, onCampaign = () => {}, onHitResult = () => {} }) {
  const host = net.players.find(p => p.host)?.id, isHost = host === net.you;
  const view = isHost ? null : createSurvivalSnapshotView({ sw });
  let campaign = null, sequence = 0, disposed = false;
  const pending = new Map();
  const session = createCoopSession({ net, sendState: false, directorSnapshots: true,
    onSnapshot(snap) { if (snap.campaign?.sectors && snap.campaign.survivors) { campaign = { ...snap.campaign, traps: snap.traps ?? [] }; view?.apply({ ...snap, actors: snap.actors.filter(a => a.family !== 'zombie') }); zombieView?.apply({ ...snap, actors: snap.actors.filter(a => a.family === 'zombie') }); for (const event of (snap.events ?? []).slice(0,8)) if (['ai_fire','ai_explosion'].includes(event.e)) sw.onEvent?.(event.e,event); onCampaign(campaign); } },
    onHit(from, hit) {
      const source = players().find(p => p.id === from && !p.downed), weapon = stats[hit.weapon];
      if (!source || !weapon || !Number.isFinite(hit.handle) || !Number.isFinite(hit.amount) || hit.amount <= 0) { session.confirmHit(from, hit.request, null); return; }
      const target = [...(ai()?.state.survival.actors ?? []), ...(ai()?.state.zombies?.actors ?? [])].find(a => a.handle === hit.handle && !a.friendly && a.state !== 'dead');
      if (!target || Math.hypot(...source.position.map((n, i) => n - target.pos[i])) > 8500) { session.confirmHit(from, hit.request, null); return; }
      const ceiling = Math.max(1, Number(weapon.damage) || 50) * 4 * Math.max(1, Math.min(12, weapon.shotCount || 1));
      const result = ai()?.damageActor(hit.handle, { amount: Math.min(ceiling, hit.amount), playerId: from, weapon: hit.weapon, hitLocation: hit.hitLocation, mod: hit.mod, point: hit.point });
      session.confirmHit(from, hit.request, result);
    }, onHitResult,
  });
  const off = net.onRelay(message => {
    if (message.from !== host || message.kind !== 'director_action_result' || message.data?.to !== net.you) return;
    const entry = pending.get(message.data?.req); if (!entry) return;
    clearTimeout(entry.timer); pending.delete(message.data.req); entry.resolve(message.data);
  });
  return {
    get campaign() { return isHost ? ai()?.state.campaign ?? null : campaign; },
    step(dt) { session.step(dt, {}, { snapshot: isHost ? () => ai()?.snapshot?.() : null }); },
    flush() { if (isHost && !disposed) session.publishSnapshot(ai()?.snapshot?.()); },
    clearActors() { view?.clear(); zombieView?.dispose(); },
    render(dt) { view?.render(dt); zombieView?.render(dt); },
    hit(hit) { if (isHost || !view) return false; const handle = view.remoteHandle(hit.actor.actorId) ?? zombieView?.remoteHandle(hit.actor.actorId); if (handle == null) return true; session.hit({ handle, amount: hit.damage, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, point: hit.point, mod: hit.mod }); return true; },
    request(data) {
      if (disposed) return Promise.reject(Error('Match closed'));
      const req = `s${++sequence}`;
      if (isHost) return Promise.resolve(ai()?.action({ ...data, req }, true));
      return new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(req); reject(Error('Host response timed out')); }, 5000); pending.set(req, { resolve, reject, timer }); net.relay('sector_action', { ...data, req }); });
    },
    dispose() { disposed = true; off?.(); view?.dispose(); zombieView?.dispose(); session.dispose(); for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error('Match closed')); } pending.clear(); },
  };
}
