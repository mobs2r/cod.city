// Kino co-op client: draws the host's zombies from ai.snapshot() (relayed by
// coop-session.mjs) with the original bodies and the original clips sampled by
// the AI's motion packs. Positions ease toward each snapshot; each clip keeps
// running locally between snapshots and re-syncs when it drifts.
import { loadZombieMotion } from './ai/zombie-motion.mjs';
import { setZombieEyeRoundState } from './zombie-eye-tracers.mjs';

export const KINO_COOP_MODELS = Object.freeze({
  zombie: Object.freeze({ model: 'c_ger_honorguard_body1_zt', heads: Object.freeze(['c_ger_zombie_head1', 'c_ger_zombie_head2', 'c_ger_zombie_head3', 'c_ger_zombie_head4']) }),
  quad: Object.freeze({ model: 'c_zom_quad_body', heads: Object.freeze(['c_zom_quad_head']) }),
  dog: Object.freeze({ model: 'zombie_wolf', heads: Object.freeze([]) }),
});
// Remote players: the four Kino characters, by lobby order.
export const KINO_COOP_BODIES = Object.freeze([
  Object.freeze({ model: 'c_usa_dempsey_fb' }), Object.freeze({ model: 'c_rus_nikolai_fb' }), Object.freeze({ model: 'c_jap_takeo_fb' }),
  Object.freeze({ model: 'c_ger_richtofen_zombie_body', attachments: Object.freeze(['c_ger_richtofen_head']) }),
]);
export const kinoCoopBody = i => KINO_COOP_BODIES[i % KINO_COOP_BODIES.length];
export const kinoCoopModel = a => { const m = KINO_COOP_MODELS[a.kind] ?? KINO_COOP_MODELS.zombie; return { model: m.model, attachments: m.heads.length ? [m.heads[Math.abs(a.id | 0) % m.heads.length]] : [] }; };

export async function loadKinoCoopMotions(fetcher = fetch) {
  const [zombie, dog, quad] = await Promise.all([loadZombieMotion(fetcher), loadZombieMotion(fetcher, 'ai-dog-motion').catch(() => null), loadZombieMotion(fetcher, 'ai-quad-motion').catch(() => null)]);
  return { zombie, dog, quad };
}

export function createKinoSnapshotView({ actors, motions }) {
  const live = new Map(), byLocal = new Map();
  let round = 0, phase = null, roundHint = null;
  function ensure(a) {
    let v = live.get(a.id);
    if (v) return v;
    v = { id: a.id, kind: a.kind, handle: null, remote: a.handle, pos: a.pos.slice(), target: a.pos.slice(), yaw: a.yaw, clip: null, time: 0, dead: false, hidden: !!a.hidden, seen: true, pose: null, gone: 0 };
    live.set(a.id, v);
    actors.spawn({ ...kinoCoopModel(a), origin: a.pos, yaw: a.yaw,appearance:a.appearance }).then(h => {
      if (!live.has(a.id)) { h.remove(); return; }
      v.handle = h; byLocal.set(h.id, v); h.setVisible(!v.hidden);
    }, error => console.error('Co-op zombie failed to spawn.', error));
    return v;
  }
  const libFor = kind => motions[kind] ?? motions.zombie;
  return {
    get round() { return round; }, get phase() { return phase; }, get count() { return live.size; },
    apply(snap) {
      round = snap.round ?? round; phase = snap.phase ?? phase;
      roundHint = typeof snap.dogs === 'boolean' || typeof snap.quads === 'boolean' ? { dogs: snap.dogs === true, quads: snap.quads === true } : null;
      const seen = new Set();
      for (const a of snap.actors ?? []) {
        if (!Number.isFinite(a.id) || !Array.isArray(a.pos) || a.pos.length !== 3) continue;
        seen.add(a.id);
        const v = ensure(a); v.target = a.pos.slice(); v.yawTarget = a.yaw; v.remote = a.handle; v.dead = !!a.dead; v.hidden = !!a.hidden; v.gone = 0;
        const lib = libFor(v.kind);
        if (a.clip && lib?.has(a.clip)) {
          const d = lib.duration(a.clip) || 0, at = Number.isFinite(a.at) ? a.at : 0;
          if (v.clip !== a.clip) { v.clip = a.clip; v.time = at; }
          else { const drift = d > 0 ? Math.abs(((v.time - at) % d + d * 1.5) % d - d / 2) : Math.abs(v.time - at); if (drift > .25) v.time = at; }
        }
      }
      // Actors the host removed: drop them (after a short grace for lost parts).
      for (const v of live.values()) if (!seen.has(v.id)) v.gone++;
      for (const [id, v] of live) if (v.gone > 3) { v.handle?.remove(); if (v.handle) byLocal.delete(v.handle.id); live.delete(id); }
    },
    render(dt) {
      if (roundHint) setZombieEyeRoundState(roundHint);
      else {
        let dogs = 0, quads = 0, other = 0;
        for (const v of live.values()) {
          if (v.dead) continue;
          if (v.kind === 'dog') dogs++;
          else if (v.kind === 'quad') quads++;
          else other++;
        }
        if (dogs + quads + other) setZombieEyeRoundState({ dogs: dogs > 0 && other === 0, quads: quads > 0 && other === 0 && dogs === 0 });
      }
      for (const v of live.values()) {
        const h = v.handle; if (!h) continue;
        const k = Math.min(1, dt * 10);
        v.pos = v.pos.map((n, i) => n + (v.target[i] - n) * k);
        let dy = ((v.yawTarget ?? v.yaw) - v.yaw + 540) % 360 - 180; v.yaw += dy * k;
        h.setTransform(v.pos, v.yaw); h.setVisible(!v.hidden); h.setEyeAlive?.(!v.dead);
        const lib = libFor(v.kind); if (!lib || !v.clip) continue;
        const d = lib.duration(v.clip) || 0; v.time += dt;
        if (d > 0) v.time = v.dead ? Math.min(v.time, d) : v.time % d;
        v.pose ??= new Float32Array(lib.bones * 8);
        try { h.setPose(lib.samplePose(v.clip, v.time, v.pose)); } catch { /* skeleton mismatch: keep the bind pose */ }
      }
    },
    // A local bullet hit a drawn zombie: the host's actor handle for zhit.
    remoteHandle(localHandleId) { const v = byLocal.get(localHandleId); return v && !v.dead ? v.remote : null; },
    clear() { for (const v of live.values()) v.handle?.remove(); live.clear(); byLocal.clear(); round = 0; phase = null; },
    dispose() { for (const v of live.values()) v.handle?.remove(); live.clear(); byLocal.clear(); },
  };
}
