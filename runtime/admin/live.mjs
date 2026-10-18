import { randomUUID } from 'node:crypto';

// Players attached to this process. Effects are server orders. A client frame
// cannot set them; the socket only delivers what execute() already authorized.

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

export function createLivePlayers({ serverName }) {
  const players = new Map();

  function publicPlayer(player) {
    return {
      id: player.id,
      name: player.name,
      accountId: player.accountId || '',
      steamId: player.steamId || '',
      team: player.team,
      rank: player.rank || 'player',
      muted: player.muted === true,
      gagged: player.gagged === true,
      frozen: player.frozen === true,
      god: player.god === true,
      noclip: player.noclip === true,
      spectating: player.spectating || '',
    };
  }

  function send(player, message) {
    try { if (player?.conn && !player.conn.closed) player.conn.send(message); } catch { /* socket already gone */ }
  }

  return {
    attach(conn, identity = {}) {
      const player = {
        id: randomUUID(),
        conn,
        name: text(identity.name, 40) || 'Player',
        accountId: identity.accountId || identity.linkId || '',
        steamId: identity.steamId || '',
        team: identity.team || '',
        rank: 'player',
        platformVerified: identity.platformVerified === true,
        position: null,
        muted: false,
        gagged: false,
        frozen: false,
        god: false,
        noclip: false,
        spectating: '',
        server: serverName,
      };
      players.set(conn, player);
      return player;
    },
    detach(conn) { players.delete(conn); },
    get(conn) { return players.get(conn) || null; },
    list() { return [...players.values()].map(publicPlayer); },
    find(token) {
      const query = String(token ?? '').trim();
      const lower = query.toLowerCase();
      if (!query) return { error: 'Name or id required.' };
      const hits = [...players.values()].filter(player => player.id === query || player.accountId === query || player.steamId === query || player.name.toLowerCase() === lower);
      if (hits.length > 1) return { error: 'That name is not unique. Use the id from players.' };
      if (!hits.length) return { error: 'That player is not on this server.' };
      return { player: hits[0] };
    },
    identityOf(player) {
      if (!player) return null;
      return { accountId: player.accountId, steamId: player.steamId, name: player.name, platformVerified: player.platformVerified === true };
    },
    drop(player, message) {
      send(player, { type: 'announce', text: message });
      try { player.conn.close(4403); } catch { /* already closed */ }
      players.delete(player.conn);
    },
    announce(textValue) {
      const body = { type: 'announce', text: text(textValue, 200) };
      for (const player of players.values()) send(player, body);
      return body.text;
    },
    effect(player, effect) {
      if (effect.effect === 'freeze') player.frozen = true;
      if (effect.effect === 'unfreeze') player.frozen = false;
      if (effect.effect === 'god') player.god = effect.enabled === true;
      if (effect.effect === 'noclip') player.noclip = effect.enabled === true;
      if (effect.effect === 'mute') player.muted = true;
      if (effect.effect === 'unmute') player.muted = false;
      if (effect.effect === 'gag') player.gagged = true;
      if (effect.effect === 'ungag') player.gagged = false;
      if (effect.effect === 'team') player.team = effect.team;
      if (effect.effect === 'spectate') player.spectating = effect.targetId || '';
      if (Array.isArray(effect.position)) player.position = effect.position;
      send(player, { type: 'admin_effect', ...effect });
    },
    rememberPosition(conn, position) {
      const player = players.get(conn);
      if (!player || !Array.isArray(position) || position.length !== 3 || !position.every(n => Number.isFinite(n) && Math.abs(n) <= 100000)) return;
      player.position = position.map(n => Math.round(n * 10) / 10);
    },
    broadcast(message) { for (const player of players.values()) send(player, message); },
  };
}
