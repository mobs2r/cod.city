// Ranks, in order. Operator is a built-in custom group under moderator.
// Owner is only counted after a platform provider has verified the id.

export const RANK_ORDER = Object.freeze(['player', 'operator', 'moderator', 'admin', 'owner']);

export const RANK_IMMUNITY = Object.freeze({
  player: 0,
  operator: 25,
  moderator: 40,
  admin: 80,
  owner: 100,
});

// One letter per privilege. `*` is every letter.
// Moderator does not get ban, cvar, map, or god. Operator does not punish players.
export const FLAG = Object.freeze({
  kick: 'k',
  ban: 'b',
  mute: 'm',
  slay: 's',
  freeze: 'f',
  teleport: 't',
  noclip: 'n',
  god: 'g',
  spectate: 'e',
  team: 'r',
  map: 'a',
  mode: 'o',
  restart: 'i',
  end: 'x',
  cvar: 'c',
  announce: 'y',
  players: 'l',
  panel: 'z',
});

export const ALL_FLAGS = Object.values(FLAG).join('');

export const COMMAND_FLAG = Object.freeze({
  kick: FLAG.kick,
  ban: FLAG.ban,
  banid: FLAG.ban,
  banall: FLAG.ban,
  unban: FLAG.ban,
  mute: FLAG.mute,
  gag: FLAG.mute,
  unmute: FLAG.mute,
  ungag: FLAG.mute,
  slay: FLAG.slay,
  slap: FLAG.slay,
  freeze: FLAG.freeze,
  unfreeze: FLAG.freeze,
  bring: FLAG.teleport,
  goto: FLAG.teleport,
  teleport: FLAG.teleport,
  noclip: FLAG.noclip,
  god: FLAG.god,
  spectate: FLAG.spectate,
  forceteam: FLAG.team,
  map: FLAG.map,
  mode: FLAG.mode,
  restart: FLAG.restart,
  end: FLAG.end,
  cvar: FLAG.cvar,
  say: FLAG.announce,
  announce: FLAG.announce,
  players: FLAG.players,
  status: FLAG.players,
  adminhelp: FLAG.players,
});

// Actions that affect another person. The actor must outrank the target.
export const PUNITIVE = new Set(['kick', 'ban', 'banid', 'banall', 'mute', 'gag', 'unmute', 'ungag', 'slay', 'slap', 'freeze', 'unfreeze', 'bring', 'teleport', 'forceteam']);

// Nobody, including another owner, may do these to an owner.
export const OWNER_LOCKED = new Set(['kick', 'ban', 'banid', 'banall', 'mute', 'gag', 'slay', 'slap', 'freeze', 'bring', 'forceteam']);

export const DEFAULT_GROUPS = Object.freeze([
  { id: 'owner', name: 'owner', rank: 'owner', flags: '*', immunity: 100, server: '*' },
  { id: 'admin', name: 'admin', rank: 'admin', flags: '*', immunity: 80, server: '*' },
  { id: 'moderator', name: 'moderator', rank: 'moderator', flags: 'kmsfely', immunity: 40, server: '*' },
  { id: 'operator', name: 'operator', rank: 'operator', flags: 'aoicylx', immunity: 25, server: '*' },
]);

export function hasFlag(flags, flag) {
  if (!flag) return false;
  const text = String(flags || '');
  return text === '*' || text.includes('*') || text.includes(flag);
}

export function rankAtLeast(rank, minimum) {
  return RANK_ORDER.indexOf(rank) >= RANK_ORDER.indexOf(minimum);
}

export function validFlags(value) {
  const text = String(value ?? '').trim();
  if (text === '*') return '*';
  if (!text || text.length > ALL_FLAGS.length) return '';
  const unique = [...new Set(text)].filter(letter => ALL_FLAGS.includes(letter));
  return unique.length === [...text].length ? unique.join('') : '';
}

export function validRank(value) {
  return RANK_ORDER.includes(value) ? value : '';
}

export function effectiveImmunity(rank, immunity) {
  const numeric = Number.isInteger(immunity) ? immunity : 0;
  return Math.max(numeric, RANK_IMMUNITY[rank] ?? 0);
}

export function rankBelow(actorRank, rank) {
  const actor = RANK_ORDER.indexOf(actorRank);
  const next = RANK_ORDER.indexOf(rank);
  return actor >= 0 && next >= 0 && next < actor;
}

export function flagsCovered(held, requested) {
  const have = String(held || '');
  const need = String(requested || '');
  if (!need) return false;
  if (have === '*' || have.includes('*')) return true;
  if (need === '*') return false;
  return [...need].every(letter => have.includes(letter));
}
