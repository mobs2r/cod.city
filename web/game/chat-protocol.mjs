export const EMOTE_NAME = /^[A-Za-z0-9_\-]{1,80}$/;
export const emoteUrl = name => EMOTE_NAME.test(name) ? `https://community.cloudflare.steamstatic.com/economy/emoticon/${encodeURIComponent(name)}` : null;
export function chatText(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 240) : '';
}
export function steamLibrary(rows) {
  const owned = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = String(row?.code ?? row?.name ?? row?.emote_name ?? '').replace(/^:|:$/g, '');
    if (EMOTE_NAME.test(name) && (!row.provider || row.provider === 'steam') && Number(row.count) > 0) owned.set(name, { name, code: `:${name}:`, url: emoteUrl(name) });
  }
  return [...owned.values()];
}
export function ownedTokens(text, library) {
  const names = new Set(library.map(e => e.name));
  return [...new Set([...text.matchAll(/:([A-Za-z0-9_\-]{1,80}):/g)].map(m => m[1]).filter(n => names.has(n)))].slice(0, 16);
}
export function sameChatTeam(playlist, a, b) {
  if (playlist === 'director') return a.role === b.role;
  if (playlist === 'zombies' || playlist === 'survival_coop') return true;
  return a.id === b.id || !!a.team && a.team === b.team;
}
