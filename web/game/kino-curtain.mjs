// Kino's stage curtain (zombie_theater_movie_screen.gsc). Retail waits on
// power_on, plays curtains_move on theater_curtains, then sets curtains_done
// and lowers movie_screen (clientnotify "sip" starts the projector). The
// browser prop loader returns bind-pose geometry and no xanim, so the open
// is a scripted part of the same length as o_zombie_theatre_curtain
// (280 frames at 30 fps). That keeps the AI's curtains_done clock aligned.
// The curtain is visible in its closed pose from map load. The clip brush
// stays a separate, non-drawn volume.
import { easedFraction } from './kino-box.mjs';
import { anglesToAxis } from './kino-renderer.mjs';

export const CURTAIN_OPEN_SECONDS = 280 / 30;
export const MOVIE_SCREEN_DROP = 466;
export const MOVIE_SCREEN_SECONDS = 6;
const OPEN_ACCEL = 1.2;
const OPEN_DECEL = 2;
const PART_REMAIN = 0.08;
const CURTAIN_LIFT = 28;

function clamp01(t) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

export function curtainOpenFraction(elapsed, seconds = CURTAIN_OPEN_SECONDS) {
  if (elapsed <= 0) return 0;
  if (elapsed >= seconds) return 1;
  return easedFraction(elapsed, seconds, OPEN_ACCEL, OPEN_DECEL);
}

export function createCurtainClock() {
  let elapsed = 0, running = false;
  function view() {
    const open = curtainOpenFraction(Math.min(elapsed, CURTAIN_OPEN_SECONDS));
    const dropT = Math.max(0, elapsed - CURTAIN_OPEN_SECONDS);
    const projector = elapsed >= CURTAIN_OPEN_SECONDS;
    const drop = projector ? easedFraction(Math.min(dropT, MOVIE_SCREEN_SECONDS), MOVIE_SCREEN_SECONDS, 0.4, 0.8) * MOVIE_SCREEN_DROP : 0;
    return {
      open, projector, drop,
      done: elapsed >= CURTAIN_OPEN_SECONDS + MOVIE_SCREEN_SECONDS,
    };
  }
  return {
    open() { if (running || elapsed > 0) return false; running = true; return true; },
    snapOpen() { running = true; elapsed = CURTAIN_OPEN_SECONDS + MOVIE_SCREEN_SECONDS; },
    reset() { running = false; elapsed = 0; },
    step(dt) { if (running && dt > 0) elapsed += dt; },
    view, get running() { return running; }, get elapsed() { return elapsed; },
  };
}

function vec(value, fallback = [0, 0, 0]) {
  if (Array.isArray(value) && value.length >= 3 && [0, 1, 2].every(i => Number.isFinite(Number(value[i])))) return [0, 1, 2].map(i => Number(value[i]));
  if (typeof value === 'string') {
    const n = value.trim().split(/\s+/).map(Number);
    if (n.length >= 3 && n.slice(0, 3).every(Number.isFinite)) return n.slice(0, 3);
  }
  return fallback.slice();
}

function vectorOf(value) {
  if (Array.isArray(value) && value.length >= 3 && [0, 1, 2].every(i => Number.isFinite(Number(value[i])))) return [0, 1, 2].map(i => Number(value[i]));
  if (typeof value === 'string' && value.trim()) {
    const n = value.trim().split(/\s+/).map(Number);
    if (n.length >= 3 && n.slice(0, 3).every(Number.isFinite)) return n.slice(0, 3);
  }
  return null;
}

export function entityText(entity = {}) {
  return [entity.classname, entity.targetname, entity.script_noteworthy, entity.noteworthy, entity.model, entity.script_string, entity.name].filter(Boolean).join(' ').toLowerCase();
}

export function isCurtainClip(entity) {
  const text = entityText(entity);
  return /curtain|drape/.test(text) && /\bclip\b|curtains_clip|curtain_clip/.test(text);
}

export function isCurtainVisual(entity) {
  if (isCurtainClip(entity)) return false;
  const text = entityText(entity);
  return /theater_curtains|theatre_curtain|left_curtain|right_curtain|\bcurtain\b|\bdrape\b/.test(text);
}

export function isMovieScreen(entity) {
  return /\bmovie_screen\b|theater_movie_screen/.test(entityText(entity));
}

export function isProjectorImage(entity) {
  return (entity?.targetname ?? '') === 'screen_image';
}

export function curtainRole(entity) {
  const text = entityText(entity);
  if (/left[_\s-]*curtain|curtain[_\s-]*left|\bleft_curtain\b/.test(text)) return 'left';
  if (/right[_\s-]*curtain|curtain[_\s-]*right|\bright_curtain\b/.test(text)) return 'right';
  return 'traveler';
}

export function modelIndex(entity) {
  if (Number.isInteger(entity?.model)) return entity.model;
  const model = String(entity?.model ?? '');
  return /^\*(\d+)$/.test(model) ? Number(model.slice(1)) : null;
}

function widthAxis(mins, maxs) {
  const size = [0, 1].map(i => Math.abs((maxs?.[i] ?? 0) - (mins?.[i] ?? 0)));
  if (size[0] === 0 && size[1] === 0) return 0;
  return size[0] >= size[1] ? 0 : 1;
}

function scaleAround(origin, angles, scale, mins, maxs) {
  const center = [0, 1, 2].map(i => ((mins?.[i] ?? 0) + (maxs?.[i] ?? 0)) / 2);
  const { forward, right, up } = anglesToAxis(angles);
  const columns = [forward, right.map(n => -n), up];
  const shifted = origin.slice();
  for (let axis = 0; axis < 3; axis++) {
    const pull = center[axis] * (1 - (scale[axis] ?? 1));
    if (!pull) continue;
    for (let i = 0; i < 3; i++) shifted[i] += columns[axis][i] * pull;
  }
  return shifted;
}

// Closed is the authored pose. One curtain parts toward its center. Split
// left/right brushes travel along local right (the commented retail movex
// ±300, in the curtain's own axes). script_vector, when MapEnts has one,
// is the retail MoveTo delta.
export function curtainPose(piece, open) {
  const t = clamp01(open);
  const origin = piece.origin ?? [0, 0, 0];
  const angles = piece.angles ?? [0, 0, 0];
  if (piece.scriptVector) {
    return { origin: origin.map((n, i) => n + piece.scriptVector[i] * t), angles, scale: [1, 1, 1], visible: true };
  }
  if (piece.role === 'left' || piece.role === 'right') {
    const { right } = anglesToAxis(angles);
    const span = (piece.role === 'left' ? -300 : 300) * t;
    return { origin: origin.map((n, i) => n + right[i] * span), angles, scale: [1, 1, 1], visible: true };
  }
  const scale = [1, 1, 1];
  scale[widthAxis(piece.mins, piece.maxs)] = 1 - (1 - PART_REMAIN) * t;
  const shifted = scaleAround(origin, angles, scale, piece.mins, piece.maxs);
  shifted[2] += CURTAIN_LIFT * t;
  return { origin: shifted, angles, scale, visible: true };
}

export function movieScreenPose(piece, drop) {
  const origin = (piece.origin ?? [0, 0, 0]).slice();
  origin[2] -= drop;
  return { origin, angles: piece.angles ?? [0, 0, 0], scale: [1, 1, 1], visible: true };
}

function applyStatic(piece, open) {
  const t = clamp01(open);
  const axis = (piece.axis ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]]).map(column => column.slice());
  let origin = (piece.origin ?? [0, 0, 0]).slice();
  if (piece.scriptVector) origin = origin.map((n, i) => n + piece.scriptVector[i] * t);
  else if (piece.role === 'left' || piece.role === 'right') {
    const span = (piece.role === 'left' ? -300 : 300) * t;
    origin = origin.map((n, i) => n + (axis[1]?.[i] ?? 0) * span);
  } else if (t > 0) {
    const length = [0, 1].map(i => Math.hypot(...(axis[i] ?? [0, 0, 0])));
    const wide = length[0] >= length[1] ? 0 : 1;
    const scale = 1 - (1 - PART_REMAIN) * t;
    axis[wide] = axis[wide].map(n => n * scale);
    origin[2] += CURTAIN_LIFT * t;
  }
  if (piece.instance.setPlacement) piece.instance.setPlacement(origin, axis, piece.authoredScale ?? 1, true);
  else piece.instance.setPose?.(origin, [0, 0, 0], true);
}

function pieceFromEntity(entity, instance, brushModels) {
  const index = modelIndex(entity);
  const model = index == null ? null : brushModels?.[index];
  return {
    kind: instance ? 'brush' : 'missing',
    role: curtainRole(entity),
    instance,
    origin: vec(entity.origin),
    angles: vec(entity.angles ?? (entity.angle != null ? `0 ${entity.angle} 0` : null)),
    scriptVector: vectorOf(entity.script_vector ?? entity.scriptVector),
    mins: model?.mins ?? entity.mins ?? null,
    maxs: model?.maxs ?? entity.maxs ?? null,
  };
}

export function createTheaterCurtain({ entities = [], brushInstance = () => null, brushModels = [], staticLoose = [] } = {}) {
  const clock = createCurtainClock();
  const pieces = [];
  const screens = [];
  let projectorImage = null;
  for (const entity of entities) {
    if (isProjectorImage(entity)) {
      const instance = brushInstance(modelIndex(entity));
      if (instance) projectorImage = { instance, origin: vec(entity.origin), angles: vec(entity.angles) };
      continue;
    }
    if (isMovieScreen(entity)) {
      const instance = brushInstance(modelIndex(entity));
      if (instance) screens.push({ instance, origin: vec(entity.origin), angles: vec(entity.angles) });
      continue;
    }
    if (!isCurtainVisual(entity)) continue;
    const index = modelIndex(entity);
    if (index == null) continue;
    const instance = brushInstance(index);
    if (!instance) continue;
    pieces.push(pieceFromEntity(entity, instance, brushModels));
  }
  for (const loose of staticLoose) {
    const name = loose?.name ?? loose?.model ?? '';
    if (!/curtain|drape/i.test(name) || /clip/i.test(name)) continue;
    if (!loose.instance) continue;
    pieces.push({
      kind: 'static', role: curtainRole({ model: name, targetname: name }), instance: loose.instance,
      origin: vec(loose.origin), angles: [0, 0, 0], axis: loose.axis, authoredScale: loose.scale ?? 1,
      scriptVector: null, mins: null, maxs: null,
    });
  }
  function apply(view = clock.view()) {
    for (const piece of pieces) {
      if (piece.kind === 'static') { applyStatic(piece, view.open); continue; }
      const pose = curtainPose(piece, view.open);
      piece.instance.setPose(pose.origin, pose.angles, true, pose.scale);
    }
    for (const screen of screens) {
      const pose = movieScreenPose(screen, view.drop);
      screen.instance.setPose(pose.origin, pose.angles, true, pose.scale);
    }
    if (projectorImage) projectorImage.instance.setPose(projectorImage.origin, projectorImage.angles, !!view.projector);
  }
  apply();
  return {
    pieces, screens, get projector() { return projectorImage; },
    step(dt) { clock.step(dt); apply(); },
    open() { const started = clock.open(); apply(); return started; },
    snapOpen() { clock.snapOpen(); apply(); },
    reset() { clock.reset(); apply(); },
    applyServer(view) {
      if (!view || !Number.isFinite(view.open)) return;
      apply({
        open: clamp01(view.open),
        drop: Number.isFinite(view.drop) ? view.drop : 0,
        projector: !!view.projector,
      });
    },
    addPropPiece(piece) { pieces.push(piece); apply(); },
    get view() { return clock.view(); },
    get running() { return clock.running; },
  };
}

export async function attachCurtainModels(curtain, entities, { loadProp, addProp } = {}) {
  if (!curtain || !loadProp || !addProp) return [];
  const placed = [];
  for (const entity of entities ?? []) {
    if (!isCurtainVisual(entity) || modelIndex(entity) != null) continue;
    const name = entity.model;
    if (!name) continue;
    try {
      const prop = await loadProp(name);
      const origin = vec(entity.origin);
      const angles = vec(entity.angles ?? (entity.angle != null ? `0 ${entity.angle} 0` : null));
      const instance = addProp(prop);
      instance.setPose(origin, angles, true);
      curtain.addPropPiece({
        kind: 'prop', role: curtainRole(entity), instance, origin, angles,
        scriptVector: vectorOf(entity.script_vector ?? entity.scriptVector),
        mins: prop.mins ?? null, maxs: prop.maxs ?? null,
      });
      placed.push(name);
    } catch (error) {
      console.warn(`Theater curtain model ${name} is not in the verified prop set (${error.message}). A curtain brush still opens when MapEnts has one.`);
    }
  }
  return placed;
}
