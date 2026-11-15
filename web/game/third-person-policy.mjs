// Who may use third person. The server decides. A client preference is a
// request; a camera position is never a request the server will read.

export const THIRD_PERSON_MODES = Object.freeze([
  'tdm', 'ffa', 'dom', 'ctf', 'sd', 'hq', 'infected', 'director',
  'zombies', 'survival', 'coop', 'multiplayer',
]);

// Keys that would let a client nominate a shot or view origin. They are not
// part of the input contract. Seeing one is a forced-camera attempt.
export const SUSPICIOUS_VIEW_KEYS = Object.freeze([
  'camera', 'cameraPosition', 'viewOrigin', 'viewPosition', 'viewPos',
  'eye', 'eyePosition', 'muzzle', 'origin', 'thirdPerson',
]);

export function normalizeViewMode(value) {
  if (value === 'first' || value === 'allow') return value;
  if (value === false || value === 0 || value === '0' || value === 'fp' || value === 'firstperson') return 'first';
  if (value === true || value === 1 || value === '1' || value === 'third' || value === 'on' || value === 'thirdperson') return 'allow';
  return null;
}

// Match beats playlist beats the server allow-list. 'first' forces the eyes.
// 'allow' lets the player toggle. A mode the server did not enable stays first.
export function resolveThirdPersonPolicy({ server = {}, match = null, playlist = null, mode = null } = {}) {
  const source = server && typeof server === 'object' ? server : {};
  const enabled = source.enabled !== false;
  const modes = Array.isArray(source.modes) ? source.modes : THIRD_PERSON_MODES;
  const playlistRule = normalizeViewMode(source.playlists?.[playlist] ?? source.playlists?.[mode] ?? null);
  const matchRule = normalizeViewMode(match ?? source.match ?? null);
  if (!enabled) return { mode: 'first', reason: 'server' };
  if (matchRule === 'first') return { mode: 'first', reason: 'match' };
  if (matchRule === 'allow') return { mode: 'allow', reason: 'match' };
  if (playlistRule === 'first') return { mode: 'first', reason: 'playlist' };
  if (playlistRule === 'allow') return { mode: 'allow', reason: 'playlist' };
  const key = playlist || mode;
  if (key && modes.includes(key)) return { mode: 'allow', reason: 'server' };
  if (!key) return { mode: 'allow', reason: 'server' };
  return { mode: 'first', reason: 'mode' };
}

export function viewPolicyForMatch(config = {}) {
  return resolveThirdPersonPolicy({
    server: config.viewServer ?? {},
    match: config.thirdPerson ?? null,
    playlist: config.playlist ?? null,
    mode: config.mode ?? null,
  });
}

// Copy a server-owned policy into the shape the worker is allowed to store.
// Browser search packets are not a source for this object.
export function serverViewConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const view = {};
  if (value.enabled === false) view.enabled = false;
  if (Array.isArray(value.modes)) view.modes = value.modes.filter(mode => typeof mode === 'string' && mode.length < 32).slice(0, 32);
  if (value.playlists && typeof value.playlists === 'object' && !Array.isArray(value.playlists)) {
    const playlists = {};
    for (const [key, rule] of Object.entries(value.playlists)) {
      const mode = normalizeViewMode(rule);
      if (mode && /^[a-z0-9_-]{1,32}$/.test(key)) playlists[key] = mode;
    }
    if (Object.keys(playlists).length) view.playlists = playlists;
  }
  const match = normalizeViewMode(value.match);
  if (match) view.match = match;
  return view;
}

export function inspectViewClaim(value, policy = { mode: 'allow' }) {
  const flags = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { view: 'first', flags, reject: false };
  for (const key of SUSPICIOUS_VIEW_KEYS) {
    if (Object.prototype.hasOwnProperty.call(value, key)) flags.push({ kind: 'camera_position', key });
  }
  const claimed = value.view;
  if (claimed !== undefined && claimed !== 'first' && claimed !== 'third') flags.push({ kind: 'bad_view', key: 'view' });
  const allowed = policy?.mode !== 'first';
  if (claimed === 'third' && !allowed) flags.push({ kind: 'forced_third_person', key: 'view' });
  const reject = flags.some(flag => flag.kind === 'camera_position' || flag.kind === 'bad_view');
  const view = !allowed || claimed !== 'third' ? 'first' : 'third';
  return { view, flags, reject };
}
