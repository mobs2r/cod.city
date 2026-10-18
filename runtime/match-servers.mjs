// Public match-server directory. Names and origins come from CODCITY_MATCH_SERVERS.
// This module stays free of Node builtins so the browser can resolve a name too.

const NAME = /^[a-z][a-z0-9-]{0,31}$/;

export function parseMatchServers(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  const servers = [];
  for (const part of value.split(',')) {
    const text = part.trim();
    if (!text) continue;
    const eq = text.indexOf('=');
    const namePart = (eq === -1 ? text.split('.')[0] : text.slice(0, eq)).trim().toLowerCase();
    const urlPart = (eq === -1 ? (text.includes('://') ? text : `https://${text}`) : text.slice(eq + 1)).trim();
    if (!NAME.test(namePart)) throw Error(`CODCITY_MATCH_SERVERS name is invalid: ${namePart}`);
    let url;
    try { url = new URL(urlPart); } catch { throw Error(`CODCITY_MATCH_SERVERS URL is invalid: ${urlPart}`); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error(`CODCITY_MATCH_SERVERS entries must be origins: ${urlPart}`);
    servers.push({ name: namePart, origin: url.origin, host: url.host });
  }
  if (servers.length > 16) throw Error('CODCITY_MATCH_SERVERS lists more than 16 servers.');
  const seen = new Set();
  for (const server of servers) {
    if (seen.has(server.name)) throw Error(`Duplicate match server name: ${server.name}`);
    seen.add(server.name);
  }
  return servers;
}

export function resolveMatchServer(servers, query) {
  const text = String(query ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!text || !Array.isArray(servers)) return null;
  return servers.find(server => server.name === text || server.host.toLowerCase() === text || server.host.split(':')[0].toLowerCase() === text) ?? null;
}

export function serverNameOf(value) {
  const name = String(value ?? '').trim().toLowerCase();
  return NAME.test(name) ? name : '';
}
