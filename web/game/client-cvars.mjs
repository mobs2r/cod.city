// Source-style client variables. Values are presentation and input only:
// they never grant weapons, score, or an account identity.
import { connectMatchServer, listMatchServers } from './server-directory.mjs';
import { requestMatchAdmin } from './match-admin-client.mjs';
const KEY = 'cod.city.cvars.v1';
const num = (value, min, max, fallback) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const flag = (value, fallback) => value === 0 || value === 1 ? value : value === '0' || value === '1' ? Number(value) : fallback;

export const CVAR_DEFS = Object.freeze([
  { name: 'fov', kind: 'float', min: 50, max: 130, fallback: 65, help: 'Hip field of view (CoD 4:3 horizontal degrees).' },
  { name: 'sensitivity', kind: 'float', min: 0.05, max: 20, fallback: 1, help: 'Mouse look scale. 1 is the default.' },
  { name: 'cl_showpos', kind: 'bool', fallback: 0, help: 'Draw origin, view angles, and speed.' },
  { name: 'cl_showfps', kind: 'bool', fallback: 0, help: 'Draw a client frame rate.' },
  { name: 'cl_drawhud', kind: 'bool', fallback: 1, help: 'Draw the combat HUD.' },
  { name: 'cl_drawnames', kind: 'bool', fallback: 1, help: 'Draw friendly nameplates.' },
  { name: 'cl_crosshair', kind: 'bool', fallback: 1, help: 'Draw the crosshair.' },
  { name: 'cl_gun_outline', kind: 'bool', fallback: 1, help: 'Glow outline on dropped guns you can see.' },
  { name: 'cl_showscores', kind: 'bool', fallback: 0, help: 'Keep the scoreboard open. Tab still holds it.' },
  { name: 'cl_invert_mouse', kind: 'bool', fallback: 0, help: 'Invert mouse pitch.' },
  { name: 'developer', kind: 'bool', fallback: 0, help: 'Print cvar changes in the console.' },
  { name: 'r_quality', kind: 'float', min: 0, max: 2, fallback: 1, help: 'Picture quality. 0 low, 1 auto, 2 high. Low skips bloom, antialiasing, shells, and reverb.' },
  { name: 'r_postprocess', kind: 'bool', fallback: 1, help: 'Filmic colour grade and vignette. Off while quality is low.' },
  { name: 'r_bloom', kind: 'bool', fallback: 1, help: 'Soft glow on muzzle flash and bright lights.' },
  { name: 'r_aa', kind: 'float', min: 0, max: 2, fallback: 1, help: 'Edge smoothing. 0 off, 1 FXAA, 2 SMAA. Off while quality is low.' },
  { name: 'r_vignette', kind: 'bool', fallback: 1, help: 'Darken the corners a little.' },
  { name: 'r_impacts', kind: 'bool', fallback: 1, help: 'Bullet hole decals and impact sounds.' },
  { name: 'r_particles', kind: 'bool', fallback: 1, help: 'Dust, sparks, and splinters. Off while quality is low.' },
  { name: 'r_tracers', kind: 'bool', fallback: 1, help: 'Bullet tracers.' },
  { name: 'r_shells', kind: 'bool', fallback: 1, help: 'Ejected shells. Off while quality is low.' },
  { name: 'r_camkick', kind: 'bool', fallback: 1, help: 'Visual camera kick. Shots still land on the crosshair. Off for the Wii pointer.' },
  { name: 'r_muzzle', kind: 'bool', fallback: 1, help: 'Muzzle flash sprite and light pop.' },
  { name: 'snd_feel', kind: 'bool', fallback: 1, help: 'Extra impact, hit marker, footstep, and gun-tail layer.' },
  { name: 'snd_reverb', kind: 'bool', fallback: 1, help: 'Distance reverb on the gun tail. Off while quality is low.' },
]);
const BY_NAME = new Map(CVAR_DEFS.map(def => [def.name, def]));

export function clampCvar(name, value) {
  const def = BY_NAME.get(name);
  if (!def) return undefined;
  return def.kind === 'bool' ? flag(value, def.fallback) : num(value, def.min, def.max, def.fallback);
}

export function defaultCvars() {
  return Object.fromEntries(CVAR_DEFS.map(def => [def.name, def.fallback]));
}

export function readCvars(storage) {
  const values = defaultCvars();
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object') for (const def of CVAR_DEFS) if (def.name in saved) values[def.name] = clampCvar(def.name, saved[def.name]);
  } catch { /* keep defaults */ }
  return values;
}

function formatValue(def, value) {
  return def.kind === 'float' ? String(Math.round(value * 1000) / 1000) : String(value);
}

// One command line. Returns { lines, changed }.
export function execCvarLine(state, line) {
  const text = String(line ?? '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!text) return { lines: [], changed: false };
  const [head, ...rest] = text.split(/\s+/);
  const command = head.toLowerCase();
  const arg = rest.join(' ');
  if (command === 'clear') return { lines: [{ cls: 'echo', text: '' }], changed: false, clear: true };
  if (command === 'echo') return { lines: [{ cls: 'echo', text: arg }], changed: false };
  if (command === 'help' || command === 'cvarlist' || command === 'list') {
    const lines = [{ cls: 'echo', text: 'Client commands — help, connect <host>, servers, players, kick, ban, end, announce, find <text>, toggle <cvar>, clear, echo <text>' }];
    for (const def of CVAR_DEFS) lines.push({ cls: 'echo', text: `${def.name.padEnd(16)} ${formatValue(def, state[def.name])}   default ${def.fallback}   ${def.help}` });
    return { lines, changed: false };
  }
  if (command === 'find') {
    const q = arg.toLowerCase();
    const lines = CVAR_DEFS.filter(def => !q || def.name.includes(q) || def.help.toLowerCase().includes(q)).map(def => ({ cls: 'echo', text: `${def.name} = ${formatValue(def, state[def.name])}  (${def.help})` }));
    return { lines: lines.length ? lines : [{ cls: 'error', text: `No cvar matches "${arg}".` }], changed: false };
  }
  if (command === 'servers') {
    const rows = listMatchServers();
    return { lines: rows.length ? rows.map(server => ({ cls: 'echo', text: `${server.name.padEnd(12)} ${server.host}` })) : [{ cls: 'echo', text: 'No match servers are configured.' }], changed: false };
  }
  if (command === 'connect') {
    if (!arg) return { lines: [{ cls: 'error', text: 'connect <host>. Type servers for the list.' }], changed: false };
    const result = connectMatchServer(arg);
    return { lines: [{ cls: result.ok === false ? 'error' : 'echo', text: result.text }], changed: false };
  }
  if (command === 'players' || command === 'kick' || command === 'ban' || command === 'end' || command === 'announce') {
    if ((command === 'kick' || command === 'ban') && !arg) return { lines: [{ cls: 'error', text: `${command} <name or id>. Type players.` }], changed: false };
    if (command === 'announce' && !arg) return { lines: [{ cls: 'error', text: 'announce <text>' }], changed: false };
    const result = requestMatchAdmin(command, arg);
    return { lines: [{ cls: 'echo', text: result.text }], changed: false };
  }
  if (command === 'toggle') {
    const def = BY_NAME.get(arg.toLowerCase());
    if (!def || def.kind !== 'bool') return { lines: [{ cls: 'error', text: `toggle needs a bool cvar. Try: ${CVAR_DEFS.filter(d => d.kind === 'bool').map(d => d.name).join(', ')}` }], changed: false };
    state[def.name] = state[def.name] ? 0 : 1;
    return { lines: [{ cls: 'echo', text: `${def.name} ${state[def.name]}` }], changed: true };
  }
  const def = BY_NAME.get(command);
  if (!def) return { lines: [{ cls: 'error', text: `Unknown command: ${head}. Type help.` }], changed: false };
  if (!rest.length) return { lines: [{ cls: 'echo', text: `"${def.name}" = "${formatValue(def, state[def.name])}" ( def. "${def.fallback}" ) — ${def.help}` }], changed: false };
  const next = clampCvar(def.name, rest[0]);
  if (next === undefined || (def.kind === 'float' && !Number.isFinite(Number(rest[0])))) return { lines: [{ cls: 'error', text: `${def.name} is out of range (${def.min}–${def.max}).` }], changed: false };
  if (def.kind === 'bool' && flag(rest[0], null) === null) return { lines: [{ cls: 'error', text: `${def.name} is 0 or 1.` }], changed: false };
  state[def.name] = next;
  return { lines: [{ cls: 'echo', text: `${def.name} ${formatValue(def, next)}` }], changed: true };
}

export function createClientCvars(storage) {
  const state = readCvars(storage);
  const listeners = new Set();
  const persist = () => { try { storage?.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ } };
  return {
    get: name => state[name],
    values: () => ({ ...state }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    exec(line) {
      const result = execCvarLine(state, line);
      if (result.changed) { persist(); for (const fn of listeners) fn(state); }
      return result;
    },
  };
}
