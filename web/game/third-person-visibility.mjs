// What the character can see, from the eye. The camera is not an input.
// A wall between the eyes and an enemy keeps that enemy out of the snapshot
// even when an over-the-shoulder camera would be looking around the corner.

const finitePoint = value => Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite);

export function eyeOf(body) {
  const pos = body?.position ?? body?.pos;
  if (!finitePoint(pos)) return null;
  const stance = body?.stance;
  const fallback = stance === 'prone' ? 16 : stance === 'crouch' ? 40 : 60;
  const height = Number.isFinite(body?.eyeHeight) ? body.eyeHeight : fallback;
  return [pos[0], pos[1], pos[2] + height];
}

export function eyeCanSee(eye, target, trace) {
  if (!finitePoint(eye) || !finitePoint(target)) return false;
  const dest = target.slice(0, 3);
  const delta = dest.map((n, i) => n - eye[i]);
  const distance = Math.hypot(delta[0], delta[1], delta[2]);
  if (distance < 8) return true;
  if (typeof trace !== 'function') return true;
  let hit = null;
  try { hit = trace({ start: eye, end: dest, mins: [0, 0, 0], maxs: [0, 0, 0], mask: 0x2810011, skipActors: true }); }
  catch { return true; }
  if (!hit) return true;
  if (hit.startSolid || hit.allSolid) return false;
  return !(Number.isFinite(hit.fraction) && hit.fraction < 0.98);
}

function bodyPoints(body) {
  const pos = body?.position ?? body?.pos;
  if (!finitePoint(pos)) return [];
  const eye = eyeOf(body);
  const chest = [pos[0], pos[1], pos[2] + Math.min(36, Math.max(12, (eye?.[2] ?? pos[2] + 36) - pos[2]) * 0.6)];
  return [eye, chest].filter(Boolean);
}

export function enemyVisible(viewer, enemy, trace) {
  const eye = eyeOf(viewer);
  if (!eye) return false;
  return bodyPoints(enemy).some(point => eyeCanSee(eye, point, trace));
}

export function sameSide(mode, viewer, other) {
  if (!viewer || !other || viewer.id === other.id) return true;
  if (mode === 'zombies' || mode === 'coop' || mode === 'survival') return true;
  if (mode === 'ffa' || mode === 'infected' || mode === 'director') return false;
  return viewer.team != null && viewer.team === other.team;
}

function conceal(player) {
  const rest = { ...player, hidden: true };
  delete rest.position;
  delete rest.velocity;
  delete rest.motion;
  delete rest.yaw;
  delete rest.pitch;
  delete rest.eyeHeight;
  return rest;
}

// Self and teammates always stay. Enemies the eye cannot see stay on the
// scoreboard without a position, facing, or velocity.
export function presentedPlayers(players, viewer, options = {}) {
  const shown = new Set(visiblePlayers(players, viewer, options).map(player => player.id));
  return (players ?? []).map(player => (player && shown.has(player.id) ? player : conceal(player)));
}

export function visiblePlayers(players, viewer, { mode = 'tdm', trace = null } = {}) {
  if (!Array.isArray(players) || !viewer) return Array.isArray(players) ? players.slice() : [];
  return players.filter(player => {
    if (!player || player.id === viewer.id) return player?.id === viewer.id || player === viewer;
    if (sameSide(mode, viewer, player)) return true;
    return enemyVisible(viewer, player, trace);
  });
}

export function visibleActors(actors, viewer, trace) {
  if (!Array.isArray(actors)) return actors ?? null;
  const eye = eyeOf(viewer);
  if (!eye) return actors.filter(actor => actor?.dead);
  return actors.filter(actor => {
    const pos = actor?.pos ?? actor?.position;
    if (!finitePoint(pos)) return false;
    const head = [pos[0], pos[1], pos[2] + 48];
    const chest = [pos[0], pos[1], pos[2] + 28];
    return eyeCanSee(eye, head, trace) || eyeCanSee(eye, chest, trace);
  });
}

export function eventsForViewer(events, visibleIds, viewerId) {
  const visible = new Set(visibleIds ?? []);
  return (events ?? []).filter(event => {
    if (event?.type !== 'shot') return true;
    return event.player === viewerId || visible.has(event.player);
  });
}
