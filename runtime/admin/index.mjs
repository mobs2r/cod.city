import { REQUIRED_TITLES } from '../../web/access-policy.mjs';
import { createLicenseProviders } from '../providers/index.mjs';
import { createAccess, mayActOn } from './access.mjs';
import { createAgeCheck } from './age.mjs';
import { createBanList } from './bans.mjs';
import { createCommands } from './commands.mjs';
import { createAdminHttp } from './http.mjs';
import { RANK_IMMUNITY } from './flags.mjs';
import { parseSteamIdList, steamIdFromPayload, steamIdOf } from './ids.mjs';
import { createLivePlayers } from './live.mjs';
import { createOperatorClient } from './operator-key.mjs';
import { createRoleLookup } from './roles.mjs';
import { createPlatformSession, ephemeralSecret } from './session.mjs';
import { openAdminStore } from './store.mjs';

// Integration point. server.mjs calls createAdminSuite and then:
//   await admin.handleRequest(request, response, url) at the top of the HTTP handler
//   await admin.beforeJoin(account) / beforeTicket(account) before a match ticket or socket
//   admin.attach(conn, identity) / admin.detach(conn) around the match socket
//   admin.consumeClientMessage(conn, identity, message) before the relay
//   admin.licenseResult(request) for license and content delivery
//
// The named-servers branch should keep its ticket format and its
// matchmaking.admin.apply. Pass that function as getMatchAdmin. This module
// does not import runtime/access-role.mjs. When that branch adds
// omerta.accessRole, role lookup uses it and can only add owner or admin.

function loadAdminEnv(env) {
  const server = String(env.CODCITY_SERVER_NAME || 'local').trim().toLowerCase();
  const cache = Number(env.CODCITY_BAN_CACHE_MS || 30_000);
  const ageMax = Number(env.CODCITY_AGE_MAX_AGE_SECONDS || 86_400);
  return {
    rootIds: new Set(parseSteamIdList(env.CODCITY_ROOT_ADMIN_IDS, 'CODCITY_ROOT_ADMIN_IDS')),
    adminIds: new Set(parseSteamIdList(env.CODCITY_ADMIN_ACCOUNT_IDS, 'CODCITY_ADMIN_ACCOUNT_IDS')),
    databaseUrl: env.CODCITY_DATABASE_URL || '',
    serverName: /^[a-z][a-z0-9-]{0,31}$/.test(server) ? server : 'local',
    failMode: env.CODCITY_BAN_FAIL === 'open' ? 'open' : 'closed',
    banCacheMs: Number.isInteger(cache) && cache >= 1000 && cache <= 600_000 ? cache : 30_000,
    ageCheck: ['on', 'off', 'auto'].includes(env.CODCITY_AGE_CHECK) ? env.CODCITY_AGE_CHECK : 'auto',
    gates: env.CODCITY_OMERTA_GATES === '1',
    ageMax: Number.isInteger(ageMax) && ageMax >= 300 && ageMax <= 30 * 86_400 ? ageMax : 86_400,
    operatorKeyId: env.CODCITY_OPERATOR_KEY_ID || '',
    operatorKeySecret: env.CODCITY_OPERATOR_KEY_SECRET || '',
    sessionSecret: env.CODCITY_SESSION_SECRET || '',
  };
}

function paceOk(map, id, now) {
  const previous = map.get(id) || 0;
  if (now - previous < 1000) return false;
  map.set(id, now);
  return true;
}

// PastPort's illicit_id is the core.accounts uuid from Omerta, never a client
// field and never the link id. Forks (standalone) pass pastportSubject.
// Illicit mode ignores a client subject; the suite looks the uuid up itself.
function pastPortIdentity(value, account, illicit) {
  if (illicit) return value;
  const subject = typeof account?.pastportSubject === 'string' ? account.pastportSubject.trim() : '';
  if (subject) value.pastportSubject = subject;
  return value;
}

export async function createAdminSuite({ config, omerta, rootDir, env = process.env, fetchImpl = globalThis.fetch, getMatchAdmin = () => null, log = console, now = Date.now } = {}) {
  const adminEnv = loadAdminEnv(env);
  if (config.hosted && config.mode === 'standalone' && adminEnv.sessionSecret.length < 24) {
    throw Error('CODCITY_SESSION_SECRET is required for a hosted standalone instance.');
  }
  const sessionSecret = adminEnv.sessionSecret.length >= 24 ? adminEnv.sessionSecret : ephemeralSecret();
  const client = createOperatorClient({
    origin: config.illicitApiUrl,
    keyId: adminEnv.operatorKeyId,
    secret: adminEnv.operatorKeySecret,
    legacyKey: config.codcityApiSecret,
    fetchImpl, log, now,
  });
  const store = await openAdminStore({ databaseUrl: adminEnv.databaseUrl, standalone: config.mode === 'standalone', rootDir });
  const adminStore = store.kind === 'unconfigured' ? 'not_configured' : 'configured';
  if (adminStore === 'not_configured') {
    log.warn?.('[cod.city] CODCITY_DATABASE_URL is not set. Admin writes return 503 admin_store_not_configured. Bans and groups are not stored.');
  }
  const roles = createRoleLookup({ client, omerta, serverName: adminEnv.serverName, gates: adminEnv.gates, now, log });
  const age = createAgeCheck({ client, mode: config.mode, setting: adminEnv.ageCheck, gates: adminEnv.gates, maxAgeSeconds: adminEnv.ageMax, now, log });
  await age.probe();
  if (config.mode === 'illicit' && client.operatorReady && !client.legacyReady) {
    const line = '[cod.city] ILLICIT SIGN-IN MISSING: operator keys are set but CODCITY_API_SECRET is not. There is no Omerta session sign-in path. id:read can resolve an account, and players cannot start a session from Illicit sign-in.';
    console.error(line);
    log.error?.(line);
  }
  const access = createAccess({ store, roles, age, rootIds: adminEnv.rootIds, adminIds: adminEnv.adminIds, serverName: adminEnv.serverName, mode: config.mode });
  // The age probe can turn the 18+ check off. It does not turn the ban check off.
  const banList = createBanList({ store, client, omerta, serverName: adminEnv.serverName, mode: config.mode, gates: adminEnv.gates, failMode: adminEnv.failMode, cacheMs: adminEnv.banCacheMs, now, log });
  const live = createLivePlayers({ serverName: adminEnv.serverName });
  const platformSession = createPlatformSession({ secret: sessionSecret, now });
  const session = config.mode === 'illicit'
    ? { ...platformSession, configured: false, fromRequest() { return null; } }
    : platformSession;
  const providers = createLicenseProviders(env, { fetchImpl, log, now });
  const identityCache = new Map();
  const commandPace = new Map();
  const illicitIds = new Map();
  const ILLICIT_ID_MS = 60_000;
  const CORE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const illicitMode = config.mode === 'illicit';

  // License label only. The uuid does not authenticate the player, and ban
  // resolution does not call this. Cached ~60s per verified session link.
  async function attachIllicitId(identity, account) {
    if (!identity || identity.error || !illicitMode) return identity;
    const linkId = String(account?.linkId || '').trim();
    if (!LINK_ID.test(linkId) || typeof omerta?.illicitId !== 'function') {
      return { ...identity, pastportUnavailable: true };
    }
    let hit = illicitIds.get(linkId);
    if (!hit || now() - hit.at >= ILLICIT_ID_MS) {
      let value = { illicitId: null, unavailable: true };
      try {
        const looked = await omerta.illicitId(linkId);
        if (looked && typeof looked === 'object') value = looked;
      } catch { /* a thrown lookup is the same as no mapping */ }
      hit = { at: now(), value };
      illicitIds.set(linkId, hit);
    }
    const uuid = typeof hit.value?.illicitId === 'string' ? hit.value.illicitId.trim() : '';
    if (hit.value?.unavailable === true || !CORE_UUID.test(uuid) || uuid.toLowerCase() === linkId.toLowerCase()) return { ...identity, pastportUnavailable: true };
    return { ...identity, illicitId: uuid };
  }

  async function resolveStrict(account) {
    const steamHint = steamIdOf(account?.steamId);
    const rawId = String(account?.linkId || account?.accountId || '');
    const uuid = LINK_ID.test(rawId) ? rawId : '';
    const canEligibility = Boolean(uuid) && typeof omerta?.eligibility === 'function';
    const canId = client.operatorReady && Boolean(uuid || steamHint);
    if (!canEligibility && !canId) {
      if (config.mode !== 'illicit' && steamHint) {
        return pastPortIdentity({ accountId: account.accountId || steamHint, steamId: steamHint, name: account.name || 'Steam player', platformVerified: true, resolvedBy: 'standalone' }, account, illicitMode);
      }
      return { error: true };
    }
    if (canEligibility) {
      try {
        const standing = await omerta.eligibility({ verified: true, linkId: uuid, server: adminEnv.serverName });
        const steamId = steamIdOf(standing?.steamId) || steamHint;
        if (steamId && standing?.linked !== false) {
          return pastPortIdentity({ accountId: uuid, steamId, name: account.name || 'Player', platformVerified: true, resolvedBy: 'eligibility' }, account, illicitMode);
        }
      } catch { return { error: true }; }
    }
    if (canId) {
      try {
        const result = await client.call({ method: 'GET', path: `/api/private/identity/${encodeURIComponent(uuid || steamHint)}`, scope: 'id:read' });
        if (!result?.ok || result.error) return { error: true };
        const steamId = steamIdFromPayload(result.data);
        if (result.data?.platform_verified === true && steamId) {
          const payloadLink = String(result.data.link_id || result.data.linkId || '').trim();
          const link = uuid || (LINK_ID.test(payloadLink) ? payloadLink : '');
          // id:read's illicit_id is not a link id and not a PastPort id. A steamid
          // with no link never skips the owner-role check.
          if (illicitMode && !link) return { error: true, unchecked: true };
          return pastPortIdentity({ accountId: link || steamId, steamId, name: account.name || 'Player', platformVerified: true, resolvedBy: 'id:read' }, account, illicitMode);
        }
      } catch { return { error: true }; }
    }
    return { error: true };
  }

  async function resolveAccount(account, options = {}) {
    if (!account) return options.strict ? { error: true } : null;
    if (options.strict) return resolveStrict(account);
    if (account.platformVerified === true && steamIdOf(account.steamId)) {
      return pastPortIdentity({ accountId: account.accountId || account.steamId, steamId: steamIdOf(account.steamId), name: account.name || 'Steam player', platformVerified: true }, account, illicitMode);
    }
    const accountId = account.linkId || account.accountId || '';
    const cacheKey = accountId || steamIdOf(account.steamId);
    const hit = identityCache.get(cacheKey);
    if (hit && now() - hit.at < 5 * 60 * 1000) return hit.value;
    let steamId = steamIdOf(account.steamId);
    let platformVerified = false;
    if (!steamId && accountId && typeof omerta?.eligibility === 'function') {
      try {
        const standing = await omerta.eligibility({ verified: true, linkId: accountId, server: adminEnv.serverName });
        steamId = steamIdOf(standing?.steamId);
        platformVerified = Boolean(steamId);
      } catch { /* eligibility errors are handled by the ban check */ }
    }
    if (!steamId && client.operatorReady && accountId) {
      const result = await client.call({ method: 'GET', path: `/api/private/identity/${encodeURIComponent(accountId)}`, scope: 'id:read' });
      if (result.ok) {
        steamId = steamIdFromPayload(result.data);
        platformVerified = result.data?.platform_verified === true && Boolean(steamId);
      }
    }
    if (!steamId && account?.verified && typeof omerta?.connections === 'function') {
      try {
        const data = await omerta.connections(account);
        const rows = Array.isArray(data?.connections) ? data.connections : [];
        const steam = rows.find(row => row?.provider === 'steam') || data?.steam;
        steamId = steamIdOf(steam?.id || steam?.steamid64 || data?.steam_id);
        platformVerified = Boolean(steamId);
      } catch { /* connections stay off when the scope is missing */ }
    }
    const value = pastPortIdentity({ accountId, steamId, name: account.name || 'Player', platformVerified, xuid: account.xuid || '', psnId: account.psnId || '' }, account, illicitMode);
    if (cacheKey) identityCache.set(cacheKey, { at: now(), value });
    return value;
  }

  async function resolveIdentity(request) {
    const omertaAccount = omerta?.fromRequest?.(request);
    if (omertaAccount) {
      const resolved = await resolveAccount(omertaAccount);
      if (resolved === null) return null;
      return resolved;
    }
    return resolveAccount(session.fromRequest(request));
  }

  async function advisoryTrust(steamId) {
    if (!steamIdOf(steamId) || !client.operatorReady) return null;
    const result = await client.call({ method: 'GET', path: `/api/private/trust/${encodeURIComponent(steamId)}`, scope: 'trust:read' });
    if (!result.ok || !result.data?.trust) return null;
    const trust = result.data.trust;
    return {
      band: ['low', 'medium', 'high', 'unknown'].includes(trust.band) ? trust.band : 'unknown',
      score_bucket: Number.isInteger(trust.score_bucket) ? Math.max(0, Math.min(4, trust.score_bucket)) : 0,
      review_status: ['none', 'pending', 'cleared', 'confirmed'].includes(trust.review_status) ? trust.review_status : 'unknown',
      has_active_global_ban: trust.has_active_global_ban === true,
      advisory: true,
    };
  }

  async function reportAudit(row) {
    if (typeof omerta?.reportAudit === 'function') {
      try {
        await omerta.reportAudit({
          eventId: row.id,
          actor: { linkId: row.actor_id },
          targetLinkId: row.target,
          action: row.action,
          target: row.target,
          server: row.server_name,
          result: row.ok ? 'ok' : 'denied',
        });
      } catch { /* route may not exist yet */ }
    } else if (typeof omerta?.audit === 'function') {
      try { await omerta.audit({ product: 'cod.city', ...row }); } catch { /* route may not exist yet */ }
    }
    log.info?.(JSON.stringify({ audit: 'cod.city.admin', ...row }));
  }

  const commands = createCommands({
    access, bans: banList, live, store, roles, serverName: adminEnv.serverName, getMatchAdmin, resolveAccount, mode: config.mode, now,
    audit: reportAudit,
  });
  const paced = {
    async execute(actor, input) {
      const id = actor?.steamId || actor?.accountId || 'anon';
      if (!paceOk(commandPace, id, now())) return { ok: false, status: 429, text: 'Wait a moment before another admin command.' };
      return commands.execute(actor, input);
    },
    cvarMap: () => commands.cvarMap(),
  };

  async function licenseResult(request) {
    const source = omerta?.fromRequest?.(request) || session.fromRequest(request);
    const identity = await resolveAccount(source);
    if (!identity) return { status: 401, body: { error: 'Sign in first.' } };
    const banned = await banList.licenseBody(identity);
    if (banned) return { status: 200, body: banned };
    const ageResult = await age.check(identity);
    if (ageResult.enforced && !ageResult.ok) return { status: 200, body: { licensed: false, reason: 'age' } };
    const verified = await providers.verify(await attachIllicitId(identity, source));
    const pastportDown = verified.reports?.some(item => item.id === 'pastport' && item.status === 'unavailable');
    if (verified.optedOut) return { status: 200, body: { licensed: verified.licensed === true } };
    if (!verified.licensed && pastportDown) return { status: 200, body: { licensed: false, reason: 'unavailable' } };
    return { status: 200, body: { licensed: verified.licensed, reason: verified.licensed ? 'ok' : 'unlicensed', titles: verified.titles } };
  }

  const handleRequest = createAdminHttp({
    rootDir, access, commands: paced, bans: banList, store, live, session, providers, resolveIdentity, advisoryTrust, licenseResult,
    serverName: adminEnv.serverName, mode: config.mode, scopes: () => client.disabled(), cvarMap: () => commands.cvarMap(),
    publicOrigin: config.publicOrigin || '', adminStore, audit: reportAudit,
  });

  return {
    serverName: adminEnv.serverName,
    mode: config.mode,
    adminStore,
    store,
    access,
    live,
    session,
    handleRequest,
    async beforeJoin(account, server) {
      const identity = await resolveAccount(account);
      if (!identity?.accountId && !identity?.steamId) return { ok: false, status: 401, body: { error: 'Sign in first.' } };
      const block = await banList.blockJoin(identity, server || adminEnv.serverName);
      if (!block.ok) return block;
      // CODCITY_ROOT_ADMIN_IDS does not skip this. The owner takes the same 18+ check.
      const ageResult = await age.check(identity);
      if (ageResult.enforced && !ageResult.ok) return { ok: false, status: 403, body: { error: 'Age check failed.', reason: 'age' } };
      return { ok: true, identity };
    },
    async beforeTicket(account, server) { return this.beforeJoin(account, server); },
    async attach(conn, identity) {
      const resolved = identity?.platformVerified === true && identity?.steamId ? identity : await resolveAccount(identity);
      const bound = resolved || identity || {};
      const player = live.attach(conn, bound);
      if (identity || resolved) {
        const described = await access.describe(bound);
        player.rank = described.rank;
        const status = await banList.inspect(bound);
        if (status.commsBan) { player.muted = true; player.gagged = true; }
      }
      return player;
    },
    detach(conn) { live.detach(conn); },
    consumeClientMessage(conn, account, message) {
      if (!message || typeof message !== 'object') return false;
      if (message.type === 'admin_effect' || message.type === 'admin') return true;
      if (message.type === 'admin_pos') { live.rememberPosition(conn, message.position); return true; }
      const player = live.get(conn);
      if (message.type === 'relay' && message.kind === 'director_voice' && player?.muted) return true;
      if (message.type !== 'relay' || message.kind !== 'chat') return false;
      if (player?.gagged) return true;
      const text = typeof message.data?.text === 'string' ? message.data.text.trim() : '';
      if (!text.startsWith('!')) return false;
      void (async () => {
        const identity = await resolveAccount(account);
        const actor = identity ? await access.describe(identity) : null;
        const result = await paced.execute(actor, { line: text, source: 'chat' });
        try { conn.send({ type: 'announce', text: String(result.text || '').slice(0, 500) }); } catch { /* closed */ }
      })().catch(error => log.error?.(`[cod.city] Admin chat command failed: ${error?.message || error}`));
      return true;
    },
    licenseResult,
    async contentBlock(account) {
      const identity = await resolveAccount(account);
      if (!identity) return null;
      const banned = await banList.licenseBody(identity);
      if (banned) return banned;
      const ageResult = await age.check(identity);
      if (ageResult.enforced && !ageResult.ok) return { licensed: false, reason: 'age' };
      return null;
    },
    async applyLicenses(status, account) {
      if (account?.verified !== true || status?.identity?.sessionShared !== true) return status;
      const identity = await attachIllicitId(await resolveAccount(account), account);
      if (!identity) return status;
      const verified = await providers.verify(identity);
      const pastportDown = verified.reports?.some(item => item.id === 'pastport' && item.status === 'unavailable');
      const titles = {};
      for (const [id, row] of Object.entries(status.access?.titles || {})) {
        if (row?.status === 'verified') titles[id] = row;
      }
      for (const title of verified.titles) {
        if (title.status === 'verified') titles[title.id] = { status: 'verified', provider: title.provider || 'disc', expiresAt: title.expiresAt || now() + 60_000 };
      }
      const licensed = REQUIRED_TITLES.every(title => titles[title]?.status === 'verified');
      if (licensed && status.access?.status !== 'verified') {
        status.access = { status: 'verified', requiredTitles: [...REQUIRED_TITLES], expiresAt: now() + 60_000, titles, licensed: true, reason: 'ok' };
      } else if (status.access) {
        const reason = licensed ? 'ok' : pastportDown ? 'unavailable' : 'unlicensed';
        status.access = { ...status.access, licensed, titles: { ...status.access.titles, ...titles }, reason };
      }
      status.providers = { ...status.providers, pastport: { configured: providers.describe().some(item => item.id === 'pastport' && item.enabled), status: pastportDown ? 'unavailable' : 'disc' } };
      return status;
    },
    providers,
    async pastportLicensed(account) {
      const identity = await attachIllicitId(await resolveAccount(account), account);
      if (!identity) return false;
      const result = await providers.pastport.verify(identity);
      return result?.licensed === true;
    },
    // Exposed so the named-servers web route can delegate after its own parse.
    execute: (actor, input) => paced.execute(actor, input),
    // Owner lock and rank lock for match-admin kick and ban. Illicit mode
    // inspects access-role first and refuses when that lookup fails. The
    // decision itself is mayActOn, so an owner marker and an equal immunity
    // refuse before anyone is dropped.
    async guardMatchTarget({ linkId, steamId = '', name = '', actorRole, actorImmunity, action = 'kick' } = {}) {
      const id = String(linkId || '').trim().toLowerCase();
      if (!id) return { ok: false, error: 'That account could not be checked. The action was refused.' };
      const punitive = action === 'ban' ? 'ban' : 'kick';
      let roleChecked = false;
      let checkedRole = null;
      if (illicitMode) {
        const looked = await roles.inspect(id);
        if (!looked?.ok || looked.skipped) return { ok: false, error: 'That account could not be checked. The action was refused.' };
        roleChecked = true;
        checkedRole = looked.role || null;
      }
      let steam = steamIdOf(steamId);
      if (!steam && illicitMode && typeof omerta?.eligibility === 'function') {
        try {
          const standing = await omerta.eligibility({ verified: true, linkId: id, server: adminEnv.serverName });
          steam = steamIdOf(standing?.steamId);
        } catch (error) {
          if (error?.statusCode !== 404) return { ok: false, error: 'That account could not be checked. The action was refused.' };
        }
      }
      const target = await access.describe({
        accountId: id,
        steamId: steam,
        name: name || '',
        verified: true,
        platformVerified: Boolean(steam),
        roleChecked,
        checkedRole,
      });
      const immunity = Number.isInteger(actorImmunity) ? actorImmunity : (RANK_IMMUNITY[actorRole] ?? 0);
      const verdict = mayActOn({ rank: actorRole || 'player', immunity }, target, punitive);
      if (!verdict.ok) return { ok: false, error: verdict.reason };
      return { ok: true, role: target.rank };
    },
    async close() { await store.close(); },
  };
}
