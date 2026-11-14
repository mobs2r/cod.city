// Kino's theater curtain is visible from map load and opens when power turns
// on. Retail plays o_zombie_theatre_curtain (280 frames at 30 fps) and sets
// curtains_done after that. Map props have no skeletal sampler here, so the
// same interval raises the model by its height. Every peer shares the host's
// elapsed time; a late joiner applies the opened pose from the snapshot.

import { brushModelIndex } from './snd-brushes.mjs';
import { isCurtainVisual } from './tool-brushes.mjs';

export const CURTAIN_ANIM = 'o_zombie_theatre_curtain';
export const CURTAIN_OPEN_SECONDS = 280 / 30;

function vec3(value) {
  if (Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite)) return value.slice(0, 3);
  const parts = String(value ?? '').trim().split(/\s+/).map(Number);
  return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? parts.slice(0, 3) : [0, 0, 0];
}

export function curtainHeight(mins, maxs) {
  const height = (maxs?.[2] ?? 0) - (mins?.[2] ?? 0);
  return Number.isFinite(height) && height > 1 ? Math.max(48, height) : 192;
}

export function curtainOrigin(origin, progress, height) {
  const t = Math.max(0, Math.min(1, Number(progress) || 0));
  const eased = 1 - (1 - t) ** 3;
  const base = vec3(origin);
  return [base[0], base[1], base[2] + height * eased];
}

export function isCurtainStatic(placement) {
  const name = String(placement?.name ?? placement?.model ?? '').replace(/_/g, ' ');
  return /curtain/i.test(name) && !/\bclip\b/i.test(name);
}

export function createCurtainMotion() {
  let phase = 'closed', elapsed = 0;
  const progressOf = () => Math.max(0, Math.min(1, elapsed / CURTAIN_OPEN_SECONDS));
  return {
    get phase() { return phase; },
    get elapsed() { return elapsed; },
    get progress() { return progressOf(); },
    get state() {
      return { phase, elapsed: Math.round(elapsed * 1000) / 1000, progress: Math.round(progressOf() * 1000) / 1000, anim: CURTAIN_ANIM, open: phase === 'open' };
    },
    powerOn() { if (phase === 'closed') phase = 'opening'; },
    step(dt) {
      if (phase !== 'opening') return;
      elapsed += Math.max(0, Number(dt) || 0);
      if (elapsed >= CURTAIN_OPEN_SECONDS) { elapsed = CURTAIN_OPEN_SECONDS; phase = 'open'; }
    },
    // Host snapshots are authoritative. A closed phase restarts the match.
    // An opening snapshot never rewinds a peer that is already ahead.
    apply(state) {
      if (!state || typeof state !== 'object') return;
      const reported = Number(state.progress);
      if (state.phase === 'open' || reported >= 1) { phase = 'open'; elapsed = CURTAIN_OPEN_SECONDS; return; }
      if (state.phase === 'opening') {
        const fromElapsed = Number(state.elapsed);
        const t = Number.isFinite(fromElapsed) ? fromElapsed : (Number.isFinite(reported) ? reported * CURTAIN_OPEN_SECONDS : 0);
        const next = Math.min(CURTAIN_OPEN_SECONDS, Math.max(0, t));
        if (phase === 'closed' || next + 0.05 >= elapsed) { elapsed = next; phase = elapsed >= CURTAIN_OPEN_SECONDS ? 'open' : 'opening'; }
        return;
      }
      if (state.phase === 'closed') { phase = 'closed'; elapsed = 0; }
    },
    catchUp(seconds = CURTAIN_OPEN_SECONDS) {
      elapsed = Math.min(CURTAIN_OPEN_SECONDS, Math.max(0, Number(seconds) || 0));
      phase = elapsed >= CURTAIN_OPEN_SECONDS ? 'open' : (elapsed > 0 ? 'opening' : 'closed');
    },
    reset() { phase = 'closed'; elapsed = 0; },
  };
}

export function createTheaterCurtain({ entities = [], statics = [], brushModels = [], poseBrush = null, poseProp = null } = {}) {
  const motion = createCurtainMotion();
  const pieces = [];
  for (const entity of entities) {
    if (!isCurtainVisual(entity)) continue;
    const model = brushModelIndex(entity);
    const bounds = model != null ? brushModels?.[model] : null;
    const prop = model == null ? (typeof entity.model === 'string' && !entity.model.startsWith('*') ? entity.model : null) : null;
    if (model == null && !prop) continue;
    pieces.push({
      kind: model != null ? 'brush' : 'prop',
      key: entity.targetname || prop || String(model),
      model: model ?? prop,
      prop,
      origin: vec3(entity.origin),
      angles: vec3(entity.angles),
      height: curtainHeight(bounds?.mins, bounds?.maxs),
      instance: null,
    });
  }
  for (const placement of statics ?? []) {
    if (!isCurtainStatic(placement)) continue;
    pieces.push({
      kind: 'static',
      key: placement.name,
      model: placement.name,
      prop: placement.name,
      origin: vec3(placement.origin),
      angles: null,
      height: curtainHeight(null, null),
      place: placement.place,
    });
  }
  function posed() {
    const progress = motion.progress;
    return pieces.map(piece => ({ ...piece, poseOrigin: curtainOrigin(piece.origin, progress, piece.height), progress }));
  }
  return {
    pieces,
    get state() { return motion.state; },
    get progress() { return motion.progress; },
    get phase() { return motion.phase; },
    powerOn() { motion.powerOn(); },
    step(dt) { motion.step(dt); },
    apply(state) { motion.apply(state); },
    catchUp(seconds) { motion.catchUp(seconds); },
    reset() { motion.reset(); },
    poses() {
      return posed().map(piece => ({
        key: piece.key,
        model: typeof piece.model === 'number' ? piece.model : null,
        prop: piece.prop,
        origin: piece.poseOrigin,
        angles: piece.angles ?? [0, 0, 0],
        visible: true,
        progress: piece.progress,
      }));
    },
    // Visible from the closed pose onward. Power only starts the rise.
    present() {
      for (const piece of posed()) {
        if (piece.kind === 'static') piece.place?.(piece.poseOrigin);
        else if (piece.kind === 'brush') poseBrush?.(piece.model, piece.poseOrigin, piece.angles, true);
        else if (poseProp) poseProp(piece, piece.poseOrigin, piece.angles ?? [0, 0, 0], true);
        else piece.instance?.setPose?.(piece.poseOrigin, piece.angles ?? [0, 0, 0], true);
      }
    },
  };
}
