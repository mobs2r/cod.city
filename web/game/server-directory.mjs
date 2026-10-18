// The in-game console asks this for `connect` and `servers`. The menu registers
// the live directory after /api/instance loads. No secrets live here.

let servers = [];
let connect = () => ({ ok: false, text: 'connect is unavailable until the menu loads.' });

export function setMatchDirectory(list, onConnect) {
  servers = Array.isArray(list) ? list.filter(server => server && typeof server.name === 'string' && typeof server.host === 'string') : [];
  if (typeof onConnect === 'function') connect = onConnect;
}

export function listMatchServers() {
  return servers.map(server => ({ name: server.name, host: server.host, origin: server.origin || '' }));
}

export function connectMatchServer(query) {
  const result = connect(String(query ?? '').trim(), listMatchServers());
  return result && typeof result.text === 'string' ? result : { ok: false, text: 'Could not connect.' };
}
