// Source-style client variables and the console. Values are presentation,
// input, and practice tools. Cheat and server commands are gated. They never
// grant a public-match player a weapon, a score, or an identity.
import { connectMatchServer, listMatchServers } from './server-directory.mjs';
import { requestMatchAdmin } from './match-admin-client.mjs';
import { EXTRA_CVARS, handleConsoleCommand, splitConsoleLines, findCommands, describeGate, cheatsOpen, serverOpen } from './console-commands.mjs';
import { customizationColor as storedCustomizationColor, mirrorPlayerColor, parsePlayerColorCvar } from './player-color.mjs';
import { applyLookCvars, registerCvarState } from './look-sync.mjs';

const KEY = 'cod.city.cvars.v1';
const num = (value, min, max, fallback) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const flag = (value, fallback) => value === 0 || value === 1 ? value : value === '0' || value === '1' ? Number(value) : fallback;
const integer = (value, min, max, fallback) => Math.round(num(value, min, max, fallback));

const BASE_CVARS = Object.freeze([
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

export const CVAR_DEFS = Object.freeze([...BASE_CVARS, ...EXTRA_CVARS]);
const BY_NAME = new Map(CVAR_DEFS.map(def => [def.name, def]));
const CLIP_PAIR = ['cl_draw_clipbrushes', 'r_drawclipbrushes'];
const COLOR_PAIR = ['cl_color', 'cl_playercolor'];

function assignCvar(state, name, value) {
  state[name] = value;
  if (CLIP_PAIR.includes(name)) state[CLIP_PAIR[0]] = state[CLIP_PAIR[1]] = value;
  if (COLOR_PAIR.includes(name)) state[COLOR_PAIR[0]] = state[COLOR_PAIR[1]] = value;
}

export function clampCvar(name, value) {
  const def = BY_NAME.get(name);
  if (!def) return undefined;
  if (def.kind === 'text') return typeof def.normalize === 'function' ? def.normalize(value) : String(value ?? '').slice(0, 64);
  if (def.kind === 'bool') return flag(value, def.fallback);
  if (def.kind === 'color') {
    const parsed = parsePlayerColorCvar(value ?? '');
    return parsed === undefined ? def.fallback : parsed;
  }
  if (def.kind === 'int') return integer(value, def.min, def.max, def.fallback);
  return num(value, def.min, def.max, def.fallback);
}

export function defaultCvars() {
  return Object.fromEntries(CVAR_DEFS.map(def => [def.name, def.fallback]));
}

export function readCvars(storage) {
  const values = defaultCvars();
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    const bag = saved?.cvars && typeof saved.cvars === 'object' ? saved.cvars : saved;
    if (bag && typeof bag === 'object') for (const def of CVAR_DEFS) if (def.name in bag) {
      const next = clampCvar(def.name, bag[def.name]);
      if (next !== undefined) values[def.name] = next;
    }
  } catch { /* keep defaults */ }
  const savedColor = values.cl_playercolor || values.cl_color || storedCustomizationColor(storage) || '';
  values.cl_playercolor = values.cl_color = savedColor;
  return values;
}

function formatValue(def, value) {
  if (def.kind === 'text') return value == null || value === '' ? '' : String(value);
  return def.kind === 'float' ? String(Math.round(value * 1000) / 1000) : String(value);
}

function gateAllows(def, state, gate) {
  if (def.gate === 'cheat') return cheatsOpen(gate, state);
  if (def.gate === 'server') return serverOpen(gate);
  if (def.gate === 'private') return !(gate?.publicMatch || gate?.ranked) && serverOpen(gate);
  if (def.name === 'sv_cheats') return !(gate?.publicMatch && !gate?.admin);
  return true;
}

function oneLine(state, line, context) {
  const text = String(line ?? '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!text) return { lines: [], changed: false };
  const handled = handleConsoleCommand(state, text, context);
  if (handled?.expand) {
    if ((context.depth ?? 0) > 8) return { lines: [{ cls: 'error', text: 'Alias nested too deep.' }], changed: false };
    context.depth = (context.depth ?? 0) + 1;
    const lines = handled.lines.slice();
    let changed = false;
    for (const part of splitConsoleLines(handled.expand)) {
      const next = oneLine(state, part, context);
      lines.push(...next.lines);
      changed = changed || next.changed;
      if (next.effect) (handled.effects ??= []).push(next.effect);
    }
    return { ...handled, lines, changed };
  }
  if (handled?.increment) {
    const spec = handled.increment;
    const def = BY_NAME.get(spec.name);
    if (def?.kind === 'color') return { lines: [{ cls: 'error', text: `${def.name} is a colour. Use a hex value or three 0-1 channels.` }], changed: false };
    if (!def || ![spec.min, spec.max, spec.delta].every(Number.isFinite)) return { lines: [{ cls: 'error', text: 'incrementvar <cvar> <min> <max> <delta>' }], changed: false };
    if (!gateAllows(def, state, context.gate)) return { lines: [{ cls: 'error', text: `${def.name} is ${describeGate(def.gate ?? 'cheat')}.` }], changed: false };
    let value = Number(state[def.name]);
    value += spec.delta;
    if (value > spec.max) value = spec.min;
    if (value < spec.min) value = spec.max;
    state[def.name] = clampCvar(def.name, value);
    return { lines: [{ cls: 'echo', text: `${def.name} ${formatValue(def, state[def.name])}` }], changed: true };
  }
  if (handled) return handled;
  const [head, ...rest] = text.split(/\s+/);
  const command = head.toLowerCase();
  const arg = rest.join(' ');
  if (command === 'clear') return { lines: [{ cls: 'echo', text: '' }], changed: false, clear: true };
  if (command === 'echo') return { lines: [{ cls: 'echo', text: arg }], changed: false };
  if (command === 'help' && arg) {
    const named = BY_NAME.get(arg.toLowerCase());
    if (named) return { lines: [{ cls: 'echo', text: `${named.name} — ${named.help} Default ${named.fallback}. Gate: ${describeGate(named.gate ?? 'any')}.` }], changed: false };
  }
  if (command === 'help' || command === 'cvarlist' || command === 'list') {
    const lines = [{ cls: 'echo', text: 'Commands — help <command> for one. Cheat commands need sv_cheats or an admin. Server commands need the host or an admin.' }];
    if (command !== 'cvarlist') for (const row of findCommands('')) lines.push({ cls: 'echo', text: `${row[0].padEnd(28)} ${row[2]}` });
    for (const def of CVAR_DEFS) lines.push({ cls: 'echo', text: `${def.name.padEnd(28)} ${formatValue(def, state[def.name])}   default ${def.fallback}   ${def.help}` });
    return { lines, changed: false };
  }
  if (command === 'find') {
    const q = arg.toLowerCase();
    const lines = [];
    for (const row of findCommands(q)) lines.push({ cls: 'echo', text: `${row[0]} — ${row[2]}` });
    for (const def of CVAR_DEFS) if (!q || def.name.includes(q) || def.help.toLowerCase().includes(q)) lines.push({ cls: 'echo', text: `${def.name} = ${formatValue(def, state[def.name])}  (${def.help})` });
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
    const name = rest[0]?.toLowerCase();
    const def = BY_NAME.get(name);
    if (!def) return { lines: [{ cls: 'error', text: `toggle needs a cvar. Try help.` }], changed: false };
    if (!gateAllows(def, state, context.gate)) return { lines: [{ cls: 'error', text: `${def.name} is ${describeGate(def.gate ?? 'cheat')}.` }], changed: false };
    if (rest.length > 1) {
      const options = rest.slice(1);
      const current = formatValue(def, state[def.name]);
      const index = options.findIndex(option => option === current);
      const next = options[(index + 1) % options.length];
      assignCvar(state, def.name, clampCvar(def.name, next));
      return { lines: [{ cls: 'echo', text: `${def.name} ${formatValue(def, state[def.name])}` }], changed: true };
    }
    if (def.kind !== 'bool') return { lines: [{ cls: 'error', text: `toggle ${def.name} needs values to cycle, or a bool cvar.` }], changed: false };
    assignCvar(state, def.name, state[def.name] ? 0 : 1);
    return { lines: [{ cls: 'echo', text: `${def.name} ${state[def.name]}` }], changed: true };
  }
  const def = BY_NAME.get(command);
  if (!def) return { lines: [{ cls: 'error', text: `Unknown command: ${head}. Type help.` }], changed: false };
  if (!rest.length) return { lines: [{ cls: 'echo', text: `"${def.name}" = "${formatValue(def, state[def.name])}" ( def. "${def.fallback}" ) — ${def.help}` }], changed: false };
  if (def.kind === 'text') {
    if (!gateAllows(def, state, context.gate)) return { lines: [{ cls: 'error', text: `${def.name} is locked (${describeGate(def.gate ?? 'cheats-switch')}).` }], changed: false };
    const text = clampCvar(def.name, rest[0]);
    if (text === undefined) return { lines: [{ cls: 'error', text: `${def.name} was not accepted.` }], changed: false };
    state[def.name] = text;
    return { lines: [{ cls: 'echo', text: `${def.name} ${formatValue(def, text)}` }], changed: true };
  }
  if (!gateAllows(def, state, context.gate)) return { lines: [{ cls: 'error', text: `${def.name} is locked (${describeGate(def.gate ?? 'cheats-switch')}).` }], changed: false };
  if (def.kind === 'color') {
    const parsed = parsePlayerColorCvar(arg);
    if (parsed === undefined) return { lines: [{ cls: 'error', text: `${def.name} needs a hex colour (#rrggbb) or three 0-1 channels.` }], changed: false };
    assignCvar(state, def.name, parsed);
    return { lines: [{ cls: 'echo', text: `${def.name} ${parsed || '""'}` }], changed: true };
  }
  const next = clampCvar(def.name, rest[0]);
  if (next === undefined || ((def.kind === 'float' || def.kind === 'int') && !Number.isFinite(Number(rest[0])))) return { lines: [{ cls: 'error', text: `${def.name} is out of range (${def.min}–${def.max}).` }], changed: false };
  if (def.kind === 'bool' && flag(rest[0], null) === null) return { lines: [{ cls: 'error', text: `${def.name} is 0 or 1.` }], changed: false };
  assignCvar(state, def.name, next);
  return { lines: [{ cls: 'echo', text: `${def.name} ${formatValue(def, next)}` }], changed: true };
}

// One command line, or several separated by semicolons. Returns { lines, changed }.
export function execCvarLine(state, line, context = {}) {
  const parts = splitConsoleLines(line);
  if (!parts.length) return { lines: [], changed: false };
  if (!context.aliases) context.aliases = {};
  if (!context.defaults) context.defaults = defaultCvars();
  if (parts.length === 1) return oneLine(state, parts[0], context);
  const lines = [], effects = [];
  let changed = false, clear = false;
  for (const part of parts) {
    const result = oneLine(state, part, context);
    if (result.clear) clear = true;
    lines.push(...result.lines);
    changed = changed || !!result.changed;
    if (result.effect) effects.push(result.effect);
    if (result.effects) effects.push(...result.effects);
  }
  return { lines, changed, clear, ...(effects.length ? { effect: effects[0], effects } : {}) };
}

export function createClientCvars(storage, { onEffect } = {}) {
  const state = readCvars(storage);
  const aliases = {};
  const listeners = new Set();
  let gate = { publicMatch: false, admin: false, host: true };
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (saved?.aliases && typeof saved.aliases === 'object') Object.assign(aliases, saved.aliases);
  } catch { /* keep empty aliases */ }
  const persist = () => {
    let prev = {};
    try { prev = JSON.parse(storage?.getItem(KEY) ?? 'null') || {}; } catch { prev = {}; }
    const next = { cvars: state, aliases };
    if (prev?.crosshairProfiles) next.crosshairProfiles = prev.crosshairProfiles;
    if (typeof prev?.crosshairUndo === 'string') next.crosshairUndo = prev.crosshairUndo;
    try { storage?.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
    mirrorPlayerColor(storage, state.cl_playercolor);
  };
  const dropCvars = registerCvarState(storage, state, persist);
  const context = () => ({ gate, aliases, defaults: defaultCvars() });
  return {
    get: name => state[name],
    values: () => ({ ...state }),
    gate: () => ({ ...gate }),
    setGate(next = {}) {
      gate = {
        publicMatch: !!next.publicMatch, admin: !!next.admin, host: next.host !== false,
        ranked: !!next.ranked, thirdPersonAllowed: next.thirdPersonAllowed === true,
      };
      if ((gate.publicMatch || gate.ranked) && !gate.thirdPersonAllowed && state.sv_thirdperson) { state.sv_thirdperson = 0; persist(); }
      if (gate.publicMatch && !gate.admin && state.sv_cheats) { state.sv_cheats = 0; persist(); }
    },
    cheats: () => cheatsOpen(gate, state),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    replace(partial) {
      let changed = false;
      for (const [name, value] of Object.entries(partial || {})) {
        if (!(name in state)) continue;
        const next = clampCvar(name, value);
        if (next === undefined || state[name] === next) continue;
        state[name] = next;
        changed = true;
      }
      if (changed) { persist(); for (const fn of listeners) fn(state); }
      return changed;
    },
    dispose: dropCvars,
    exec(line) {
      const beforeSkin = state.cl_skintone, beforeHead = state.cl_head;
      const result = execCvarLine(state, line, context());
      const touched = new Set();
      if (state.cl_skintone !== beforeSkin) touched.add('cl_skintone');
      if (state.cl_head !== beforeHead) touched.add('cl_head');
      if (touched.size) applyLookCvars(storage, state, touched);
      if (result.changed || result.persistAliases) { persist(); for (const fn of listeners) fn(state); }
      const effects = result.effects ?? (result.effect ? [result.effect] : []);
      for (const effect of effects) {
        const note = onEffect?.(effect, state);
        if (note?.text) result.lines.push({ cls: 'echo', text: note.text });
      }
      return result;
    },
  };
}
