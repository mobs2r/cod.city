import { randomUUID } from 'node:crypto';
import { steamIdOf } from './ids.mjs';
import { banDetail, banReasonId, banReasonText } from './reasons.mjs';

// Global bans in Illicit mode come from Omerta eligibility. bans:read and
// bans:write are proposed operator scopes and are not called.
// Per-server bans always come from the local store. Trust data is never read.

export function createBanList({ store, client, omerta, serverName, mode = 'standalone', gates = false, failMode = 'closed', cacheMs = 30_000, now = Date.now, log = console } = {}) {
  const cache = new Map();
  let active = null;

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit || now() - hit.at > cacheMs) return null;
    return hit.value;
  }
  function cacheSet(key, value) { cache.set(key, { at: now(), value }); }

  function bannedFlag(data) {
    return data?.banned === true || data?.globally_banned === true || data?.is_globally_banned === true;
  }

  // Illicit mode always asks Omerta. A skipped lookup is an error, not a clean
  // bill of health, so CODCITY_BAN_FAIL can refuse the join. The owner is not
  // exempt. Standalone has no Omerta list.
  async function readOmertaBan(account) {
    if (!gates || mode !== 'illicit') return { checked: true, banned: false, error: false, source: gates ? 'standalone' : 'gates-off' };
    if (typeof omerta?.eligibility === 'function' && account.accountId) {
      try {
        const standing = await omerta.eligibility({ verified: true, linkId: account.accountId });
        return { checked: true, banned: standing?.banned === true, error: false, steamId: standing?.steamId || '', source: 'eligibility' };
      } catch {
        return { checked: false, banned: false, error: true, source: 'eligibility' };
      }
    }
    if (client?.legacyReady && account.accountId) {
      const result = await client.call({
        method: 'GET', auth: 'legacy',
        path: `/api/integrations/codcity/eligibility/${encodeURIComponent(account.accountId)}`,
      });
      if (result.ok) return { checked: true, banned: bannedFlag(result.data), error: false, steamId: result.data?.steamid64 || result.data?.steam_id || '', source: 'omerta' };
      if (result.notShared) return { checked: true, banned: false, error: false, notShared: true, source: 'omerta' };
      return { checked: false, banned: false, error: true, source: 'omerta' };
    }
    return { checked: false, banned: false, error: true, source: 'unchecked' };
  }

  async function omertaGlobal(account) {
    const key = `global:${account.accountId || ''}:${account.steamId || ''}`;
    const hit = cacheGet(key);
    if (hit) return hit;
    const value = await readOmertaBan(account);
    cacheSet(key, value);
    return value;
  }

  function matches(row, account, scope, server) {
    if (row.scope !== scope) return false;
    if (scope === 'server' && row.server_name !== server) return false;
    const steam = steamIdOf(account.steamId);
    if (steam && row.steamid64 === steam) return true;
    if (account.accountId && row.account_id === account.accountId) return true;
    return false;
  }

  function dropActive() { active = null; }

  async function activeRows() {
    if (active && now() - active.at <= cacheMs) return active.rows;
    const rows = await store.bans(new Date(now()).toISOString());
    active = { at: now(), rows };
    return rows;
  }

  async function localHits(account) {
    const rows = await activeRows();
    return {
      server: rows.find(row => matches(row, account, 'server', serverName)) || null,
      global: rows.find(row => matches(row, account, 'global', serverName)) || null,
      comms: rows.find(row => matches(row, account, 'comms', serverName)) || null,
    };
  }

  return {
    async inspect(account) {
      const local = await localHits(account || {});
      const remote = account ? await omertaGlobal(account) : { checked: false, banned: false, error: false };
      let globalBanned = Boolean(local.global) || remote.banned === true;
      let globalError = null;
      if (!local.global && remote.error && !remote.banned) {
        if (failMode === 'closed') { globalBanned = true; globalError = 'Ban list unavailable.'; }
        else log.warn?.('[cod.city] Global ban lookup failed open. Join continues without an Omerta answer.');
      }
      return {
        banned: Boolean(local.server) || globalBanned,
        serverBan: local.server,
        globalBan: local.global,
        commsBan: local.comms,
        remote,
        globalError,
      };
    },
    async blockJoin(account) {
      const status = await this.inspect(account);
      if (status.globalError) return { ok: false, status: 403, body: { error: status.globalError, reason: 'ban-unavailable' } };
      if (status.banned) return { ok: false, status: 403, body: { error: 'This account is banned.', reason: 'banned' } };
      return { ok: true };
    },
    async licenseBody(account) {
      const status = await this.inspect(account);
      if (status.banned || status.globalError) return { licensed: false, reason: 'banned' };
      return null;
    },
    async create({ accountId, steamId, playerName, scope, reason, notes, appeal, expiresAt, actorId }) {
      const id = randomUUID();
      const row = {
        id,
        account_id: accountId || null,
        steamid64: steamIdOf(steamId) || null,
        player_name: playerName || '',
        scope,
        server_name: scope === 'server' ? serverName : null,
        reason: banReasonId(reason),
        notes: banDetail(notes),
        appeal: appeal || '',
        expires_at: expiresAt,
        created_by: actorId || '',
        created_at: new Date(now()).toISOString(),
      };
      await store.addBan(row);
      dropActive();
      return row;
    },
    async reportBan(row, actor) {
      const global = row.scope === 'global';
      if (global && actor?.rank !== 'owner') return { reported: false, refused: 'owner' };
      const detail = banDetail(row.notes);
      if (typeof omerta?.reportBan === 'function') {
        const expires = row.expires_at ? Date.parse(row.expires_at) : NaN;
        const durationSeconds = row.expires_at == null ? null : Number.isFinite(expires) ? Math.max(1, Math.floor((expires - now()) / 1000)) : 900;
        const result = await omerta.reportBan({
          linkId: row.account_id,
          server: serverName,
          actor: actor?.accountId || actor?.steamId || '',
          scope: global ? 'all' : 'server',
          reasonId: row.reason,
          reason: banReasonText(row.reason, detail),
          durationSeconds,
        });
        return { reported: result?.ok === true, via: 'reportBan' };
      }
      if (!global) return { reported: false };
      const body = {
        steamid64: row.steamid64,
        account_id: row.account_id,
        reason_id: row.reason,
        reason: banReasonText(row.reason, detail),
        detail,
        source: 'cod.city',
        notes: detail,
        appeal: row.appeal,
        expires_at: row.expires_at,
        scope: 'global',
        server: serverName,
        actor_steamid64: actor?.steamId || null,
      };
      if (client?.legacyReady) {
        const result = await client.call({ method: 'POST', auth: 'legacy', path: '/api/integrations/codcity/bans', body });
        if (result.ok) return { reported: true, via: 'legacy' };
        if (result.status === 404) log.warn?.('[cod.city] Omerta has no POST /api/integrations/codcity/bans yet. The local ban stands; the report was not stored by Omerta.');
        else if (!result.featureOff) log.warn?.(`[cod.city] Global ban report failed (HTTP ${result.status || 0}). The local ban stands.`);
        if (result.featureOff) return { reported: false, via: 'legacy', featureOff: true };
      }
      return { reported: false };
    },
    async lift(id, actorId) {
      const row = await store.liftBan(id, actorId, new Date(now()).toISOString());
      dropActive();
      return row;
    },
    async list() { return store.allBans(); },
    async note(id, notes, appeal) { return store.noteBan(id, notes, appeal); },
    findActive(rows, account) { return rows.find(row => matches(row, account, row.scope, serverName)); },
  };
}
