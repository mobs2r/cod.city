import { createHmac, timingSafeEqual, randomBytes, randomUUID } from 'node:crypto';
import { emoteLibrary, readOmertaChatStyle } from '../web/game/chat-protocol.mjs';
import { skinToneHex } from '../web/game/skin-tone.mjs';
import { acceptHeadId } from '../web/game/head-models.mjs';
import { normalizeXboxLicenses } from './license-status.mjs';
import { normalizeDeveloperAccess } from './developer-access.mjs';
import { createAccessRole, steamIdFromPayload, steamIdOf } from './access-role.mjs';
import { serverNameOf } from './match-servers.mjs';

const COOKIE = 'codcity_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MATCH_TICKET_SECONDS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// PastPort illicit_id is a lowercase core.accounts uuid. Any version nibble is accepted.
const CORE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TICKET = /^[A-Za-z0-9_-]{32,128}$/;
const PENDING_COOKIE = 'codcity_onboarding';
const NONCE_COOKIE = 'codcity_auth_nonce';

const b64 = value => Buffer.from(value).toString('base64url');
const unb64 = value => Buffer.from(value, 'base64url').toString('utf8');
const safeText = (value, max = 80) => String(value ?? '').replace(/<[^>]*>/g, '').replace(/[<>\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

function safeAvatar(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href.slice(0, 500) : null;
  } catch { return null; }
}

function cookies(header) {
  return Object.fromEntries(String(header || '').split(';').map(part => {
    const at = part.indexOf('=');
    if (at < 1) return null;
    return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
  }).filter(Boolean));
}

function secureEqual(a, b) {
  const left = Buffer.from(String(a || '')), right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function normalizeLocker(value) {
  const source = value && typeof value === 'object' ? value : {};
  const customization = source.customization && typeof source.customization === 'object' ? source.customization : {};
  const weaponSkins = Object.fromEntries(Object.entries(customization.weaponSkins && typeof customization.weaponSkins === 'object' ? customization.weaponSkins : {})
    .filter(([weapon, finish]) => /^[a-z0-9_]{1,48}$/i.test(weapon) && /^[a-z0-9_-]{1,64}$/i.test(String(finish)))
    .slice(0, 128));
  const chat = readOmertaChatStyle(source);
  const tone = skinToneHex(customization.skinTone);
  const head = acceptHeadId(customization.head);
  return {
    ...(chat ? { chat } : {}),
    progress: {
      level: Math.max(1, Math.min(10000, Math.floor(Number(source.progress?.level) || 1))),
      xp: Math.max(0, Math.min(1e12, Math.floor(Number(source.progress?.xp) || 0))),
      xp_into_level: Math.max(0, Math.floor(Number(source.progress?.xp_into_level) || 0)),
      xp_for_next: Math.max(0, Math.floor(Number(source.progress?.xp_for_next) || 0)),
      prestige: Math.max(0, Math.floor(Number(source.progress?.prestige) || 0)),
      prestige_available: source.progress?.prestige_available === true,
    },
    customization: {
      model: /^[a-z0-9_]{1,80}$/i.test(customization.model || '') ? customization.model : 'c_usa_cia_mp_body_camo',
      gloves: /^[a-z0-9_]{1,80}$/i.test(customization.gloves || '') ? customization.gloves : 'outfit',
      weaponSkins,
      cape: {
        style: /^[a-z0-9_-]{1,40}$/i.test(customization.cape?.style || '') ? customization.cape.style : 'none',
        emblem: customization.cape?.emblem === true,
      },
      ...(tone ? { skinTone: tone } : {}),
      ...(head && head !== 'outfit' ? { head } : {}),
    },
    items: Array.isArray(source.items) ? source.items.slice(0, 4096).map(item => ({
      instance_id: UUID.test(item?.instance_id || '') ? item.instance_id : null,
      item_id: safeText(item?.item_id, 100), name: safeText(item?.name, 100), rarity: safeText(item?.rarity, 24),
      slot: safeText(item?.slot, 64), finish: safeText(item?.finish, 64), game_id: safeText(item?.game_id, 100),
      equipped: typeof item?.equipped_slot === 'string' && item.equipped_slot === item.slot,
      developer: item?.developer === true,
    })).filter(item => item.instance_id) : [],
    weapons: Array.isArray(source.weapons) ? source.weapons.slice(0, 128).map(weapon => ({
      id: safeText(weapon?.id, 48), name: safeText(weapon?.name, 60), kind: safeText(weapon?.kind, 30),
      unlock_level: Math.max(1, Math.floor(Number(weapon?.unlock_level) || 1)), unlocked: weapon?.unlocked === true,
      skin: weapon?.skin && typeof weapon.skin === 'object' ? {
        item_id: safeText(weapon.skin.item_id, 100), name: safeText(weapon.skin.name, 100), finish: safeText(weapon.skin.finish, 64),
        rarity: safeText(weapon.skin.rarity, 24), exterior: safeText(weapon.skin.exterior, 30),
      } : null,
    })).filter(weapon => weapon.id) : [],
  };
}

export function createOmertaIntegration({ origin, apiKey, authCookieDomain = '', fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const domain = String(authCookieDomain).trim().toLowerCase().replace(/^\./, '');
  if (domain && !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw Error('CODCITY_AUTH_COOKIE_DOMAIN must be a bare domain.');
  // Only temporary login cookies cross hostnames. Existing game sessions stay
  // host-only, so their established sign-out behavior is unchanged.
  const temporaryCookie = (name, value, age = 900) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}${domain ? '; Domain=' + domain : ''}`;
  const configured = typeof apiKey === 'string' && apiKey.length >= 24 && typeof fetchImpl === 'function';
  const key = configured ? createHmac('sha256', apiKey).update('cod.city/session/v1').digest() : null;

  const sign = payload => createHmac('sha256', key).update(payload).digest('base64url');
  const signMatchTicket = payload => createHmac('sha256', key).update('cod.city/match-ticket/v1\0' + payload).digest('base64url');
  function seal(account) {
    if (!configured || !UUID.test(account?.linkId || '')) throw Error('Cod.City account integration is not configured.');
    const issued = Math.floor(now() / 1000);
    const payload = b64(JSON.stringify({ v: 1, linkId: account.linkId, name: safeText(account.name, 80) || 'Omerta player', avatar: safeAvatar(account.avatar), iat: issued, exp: issued + SESSION_SECONDS }));
    return `${payload}.${sign(payload)}`;
  }
  function open(token) {
    if (!configured || typeof token !== 'string') return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra || !secureEqual(signature, sign(payload))) return null;
    try {
      const value = JSON.parse(unb64(payload)), current = Math.floor(now() / 1000);
      if (value.v !== 1 || !UUID.test(value.linkId || '') || !Number.isSafeInteger(value.iat) || !Number.isSafeInteger(value.exp) || value.iat > current + 60 || value.exp <= current || value.exp - value.iat > SESSION_SECONDS) return null;
      return { verified: true, linkId: value.linkId, name: safeText(value.name, 80) || 'Omerta player', avatar: safeAvatar(value.avatar) };
    } catch { return null; }
  }
  function matchTicket(account) {
    if (!configured || !UUID.test(account?.linkId || '')) throw Error('Cod.City account integration is not configured.');
    const issued = Math.floor(now() / 1000), payload = b64(JSON.stringify({ v: 1, purpose: 'match', linkId: account.linkId, name: safeText(account.name, 80) || 'Omerta player', avatar: safeAvatar(account.avatar), iat: issued, exp: issued + MATCH_TICKET_SECONDS }));
    return `${payload}.${signMatchTicket(payload)}`;
  }
  function openMatchTicket(token) {
    if (!configured || typeof token !== 'string') return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra || !secureEqual(signature, signMatchTicket(payload))) return null;
    try { const value = JSON.parse(unb64(payload)), current = Math.floor(now() / 1000); return value.v === 1 && value.purpose === 'match' && UUID.test(value.linkId || '') && Number.isSafeInteger(value.iat) && Number.isSafeInteger(value.exp) && value.iat <= current + 60 && value.exp > current && value.exp - value.iat <= MATCH_TICKET_SECONDS ? { verified: true, linkId: value.linkId, name: safeText(value.name, 80) || 'Omerta player', avatar: safeAvatar(value.avatar) } : null; } catch { return null; }
  }

  async function request(path, { method = 'GET', body, timeout = 7000 } = {}) {
    if (!configured) throw Object.assign(new Error('Cod.City account integration is not configured.'), { statusCode: 503 });
    const response = await fetchImpl(origin + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeout),
      headers: { Accept: 'application/json', 'X-CodCity-Key': apiKey, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok || response.redirected) {
      const upstream = response.status;
      const statusCode = upstream >= 400 && upstream < 500 ? upstream : upstream >= 500 ? upstream : 502;
      const code = typeof data?.code === 'string' ? data.code.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 64) : '';
      throw Object.assign(new Error(safeText(data?.error, 180) || `Omerta returned ${response.status}`), { statusCode, code });
    }
    return data;
  }

  async function redeem(ticket) {
    if (!TICKET.test(String(ticket || ''))) throw Object.assign(new Error('Invalid or expired Omerta launch ticket.'), { statusCode: 400 });
    const data = await request('/api/integrations/codcity/ticket/redeem', { method: 'POST', body: { ticket } });
    if (data?.success !== true || !UUID.test(data.link_id || '')) throw Object.assign(new Error('Omerta returned an invalid account link.'), { statusCode: 502 });
    const account = { verified: true, linkId: data.link_id, name: safeText(data.identity?.name, 80) || 'Omerta player', avatar: safeAvatar(data.identity?.avatar) };
    const lockerValue = normalizeLocker(data.locker);
    const chat = lockerValue.chat || readOmertaChatStyle(data.identity) || readOmertaChatStyle(data);
    return { account, locker: chat ? { ...lockerValue, chat } : lockerValue, ...(chat ? { chat } : {}), shares: { identity: data.shares?.identity === true, loadout: data.shares?.loadout === true } };
  }

  async function locker(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return null;
    const data = await request(`/api/integrations/codcity/loadout/${encodeURIComponent(account.linkId)}`);
    return normalizeLocker(data);
  }

  const emoteCache = new Map(), emoteLoads = new Map();
  async function loadEmotes(linkId) {
    if (emoteLoads.has(linkId)) return emoteLoads.get(linkId);
    const load = request(`/api/integrations/codcity/emotes/${encodeURIComponent(linkId)}`).then(data => {
      const value = emoteLibrary(data?.emotes, { apiOrigin: origin });
      if (emoteCache.size >= 500) emoteCache.delete(emoteCache.keys().next().value);
      emoteCache.set(linkId, { at: now(), value });
      return value;
    }).finally(() => emoteLoads.delete(linkId));
    emoteLoads.set(linkId, load);
    return load;
  }
  // Fresh for a minute. After that the last good library answers at once and
  // Omerta is asked again in the background, so a slow or failed lookup never
  // holds up a chat message or strips its emotes; only a library older than
  // an hour waits on Omerta.
  async function emotes(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return [];
    const cached = emoteCache.get(account.linkId);
    if (cached && now() - cached.at < 60000) return cached.value;
    if (cached && now() - cached.at < 3600000) { loadEmotes(account.linkId).catch(() => {}); return cached.value; }
    return loadEmotes(account.linkId);
  }

  // Forwards the exact signed bytes and the four v1 headers. This process
  // does not add an API key, an xp field, or a new signature.
  async function relayMatchReport(raw, headers) {
    if (!configured) throw Object.assign(new Error('Cod.City account integration is not configured.'), { statusCode: 503 });
    const body = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const response = await fetchImpl(origin + '/api/integrations/codcity/match-reports', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: {
        'content-type': 'application/json',
        'x-codcity-key-id': String(headers?.['x-codcity-key-id'] || ''),
        'x-codcity-timestamp': String(headers?.['x-codcity-timestamp'] || ''),
        'x-codcity-nonce': String(headers?.['x-codcity-nonce'] || ''),
        'x-codcity-signature': String(headers?.['x-codcity-signature'] || ''),
      },
      body,
    });
    if (response.redirected || (response.status >= 300 && response.status < 400)) throw Object.assign(new Error('Omerta returned a redirect.'), { statusCode: 502 });
    return { status: response.status, ok: response.ok };
  }
  const BAN_REASONS = new Set(['cheating', 'exploiting', 'griefing', 'harassment', 'hate_speech', 'impersonation', 'ban_evasion', 'underage', 'spam', 'other']);
  // Omerta's audit CHECK. players, kick, ban, end, and announce are the only
  // action values that route accepts. say, restart, banall, and banid are the
  // same operations under the local command names.
  const AUDIT_ACTIONS = new Set(['announce', 'ban', 'end', 'kick', 'players']);
  const AUDIT_ALIAS = Object.freeze({ say: 'announce', restart: 'end', banall: 'ban', banid: 'ban' });
  function auditAction(value) {
    const text = String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().toLowerCase().slice(0, 32);
    const mapped = AUDIT_ALIAS[text] || text;
    return AUDIT_ACTIONS.has(mapped) ? mapped : '';
  }
  // A 409 is success. A 5xx, or a call that never got a status, is retried once.
  // A 403 and a 422 are not retried. The error text and code are returned for
  // the admin. A local ban is lifted only for 403 owner_target or protected_target.
  async function postIdempotent(path, body) {
    let last = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await request(path, { method: 'POST', body });
        return { ok: true };
      } catch (error) {
        last = error;
        if (error?.statusCode === 409) return { ok: true, duplicate: true };
        if (!(error?.statusCode >= 500 || error?.statusCode == null)) break;
      }
    }
    console.error(`Omerta ${path} failed for event ${body.event_id}: ${last?.statusCode || 'no status'} ${last?.message || 'rejected'}`);
    return {
      ok: false,
      status: Number.isInteger(last?.statusCode) ? last.statusCode : null,
      error: String(last?.message || ''),
      code: typeof last?.code === 'string' ? last.code : '',
    };
  }
  async function reportAudit(row) {
    if (!configured || !row) return null;
    const named = serverNameOf(row.server);
    // A denied probe may name no server. Omerta accepts '' for that result.
    // ok and refused still need a resolved server name.
    if (!named && row.result !== 'denied') return null;
    const action = auditAction(row.action);
    if (!action) {
      const raw = String(row.action ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
      console.error(`Omerta audit was not sent (${raw || 'empty'} ${row.result || ''}): action is not one Omerta accepts. The local audit row was kept.`);
      return { ok: false, sent: false, status: 400, error: 'unsupported action' };
    }
    const eventId = UUID.test(row.eventId || '') ? row.eventId : randomUUID();
    const targetLink = UUID.test(row.targetLinkId || '') ? row.targetLinkId : null;
    const result = await postIdempotent('/api/integrations/codcity/audit', {
      event_id: eventId,
      actor_link_id: UUID.test(row.actor?.linkId || '') ? row.actor.linkId : null,
      target_link_id: targetLink,
      action,
      target: row.target ?? null,
      server: named,
      result: row.result || '',
    });
    if (result?.ok === false) console.warn(`Omerta audit was not recorded (${row.action || ''} ${row.result || ''}): ${result.status || 'no status'} ${result.error || 'rejected'}`);
    return result;
  }
  async function reportBan({ linkId, server, actor, scope, reasonId, reason, durationSeconds } = {}) {
    if (!configured || !UUID.test(linkId || '')) return null;
    const eventId = randomUUID();
    const seconds = durationSeconds === null ? null : Number.isInteger(durationSeconds) && durationSeconds > 0 ? durationSeconds : 900;
    return postIdempotent('/api/integrations/codcity/bans', {
      event_id: eventId,
      actor_link_id: UUID.test(actor || '') ? actor : null,
      target_link_id: linkId,
      server: server || '',
      scope: scope === 'all' ? 'all' : 'server',
      reason_id: BAN_REASONS.has(reasonId) ? reasonId : 'other',
      reason: String(reason || 'Banned from this server.').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 160) || 'Banned from this server.',
      duration_seconds: seconds,
    });
  }
  async function probeEligibility() {
    if (!configured) throw Object.assign(new Error('Cod.City account integration is not configured.'), { statusCode: 503 });
    const response = await fetchImpl(origin + '/api/integrations/codcity/eligibility/00000000-0000-4000-8000-000000000000', {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json', 'X-CodCity-Key': apiKey },
    });
    return response.status;
  }
  function careerNumber(value) { return Number.isSafeInteger(value) && value >= 0 ? value : null; }
  function normalizeCareerPayload(data) {
    const progress = data?.progress && typeof data.progress === 'object' ? data.progress : data;
    if (!progress || typeof progress !== 'object') return null;
    return {
      level: careerNumber(progress.level), xp: careerNumber(progress.xp), prestige: careerNumber(progress.prestige),
      matches: careerNumber(progress.matches), kills: careerNumber(progress.kills), deaths: careerNumber(progress.deaths),
      assists: careerNumber(progress.assists), wins: careerNumber(progress.wins), headshots: careerNumber(progress.headshots),
      objectives: careerNumber(progress.objectives), bestZombieRound: careerNumber(progress.best_zombie_round ?? progress.bestZombieRound),
      weapons: Array.isArray(progress.weapons) ? progress.weapons : [],
      challenges: Array.isArray(progress.challenges) ? progress.challenges : [],
      unlocks: progress.unlocks && typeof progress.unlocks === 'object' ? progress.unlocks : {},
    };
  }
  async function career(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return null;
    return normalizeCareerPayload(await request(`/api/integrations/codcity/progress/${encodeURIComponent(account.linkId)}`));
  }

  async function heartbeat(status) {
    return request('/api/integrations/codcity/status', { method: 'POST', body: status });
  }

  // The 30-day session cookie cannot be revoked. Omerta resolves the link and
  // answers with core.resolve_account('omerta', account_id) plus
  // core.is_globally_banned. A failed lookup refuses the ticket.
  async function eligibility(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return { linked: false, banned: false };
    const server = typeof account.server === 'string' ? account.server.trim() : '';
    const query = server ? `?server=${encodeURIComponent(server)}` : '';
    const data = await request(`/api/integrations/codcity/eligibility/${encodeURIComponent(account.linkId)}${query}`);
    return { linked: data?.linked === true, banned: data?.banned === true, steamId: steamIdFromPayload(data) };
  }

  // GET /api/integrations/codcity/access-role/:link with X-CodCity-Key.
  // Grant only when allowed === true and role is owner or admin. Never call /api/private/*.
  // Draft Omerta route (crabcoin-api#192). It returns 200 {illicit_id: uuid|null}, 401, or 503.
  // Null, 401, 404, 503, a bad body, a throw, or an answer equal to the link id
  // means PastPort has no illicit_id. 404 stays unavailable too.
  async function illicitId(linkId) {
    const id = String(linkId || '');
    if (!UUID.test(id)) return { illicitId: null, unavailable: true };
    try {
      const data = await request(`/api/integrations/codcity/illicit-id/${encodeURIComponent(id)}`);
      const value = typeof data?.illicit_id === 'string' ? data.illicit_id.trim() : '';
      if (!CORE_UUID.test(value) || value.toLowerCase() === id.toLowerCase()) return { illicitId: null, unavailable: true };
      return { illicitId: value, unavailable: false };
    } catch {
      return { illicitId: null, unavailable: true };
    }
  }

  async function accessRole(linkId) {
    if (!UUID.test(linkId || '')) throw Object.assign(new Error('Link required.'), { statusCode: 400 });
    return request(`/api/integrations/codcity/access-role/${encodeURIComponent(linkId)}`);
  }
  const accessRoles = createAccessRole({
    lookup: linkId => accessRole(linkId),
    now,
  });
  // One call for the match-admin hook. A 404 from eligibility means that
  // route is not deployed yet, so the steam id may still come from
  // connections. The access-role route is the only admin grant. A 404, an
  // error, or a timeout there denies everyone.
  async function adminRole(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return { allowed: false, role: null, source: 'invalid' };
    let steamId = '';
    try {
      const standing = await eligibility(account);
      if (standing.banned) return { allowed: false, role: null, source: 'banned', error: 'This account is banned.' };
      if (!standing.linked) return { allowed: false, role: null, source: 'unlinked', error: 'This account is not linked.' };
      steamId = standing.steamId || '';
    } catch (error) {
      if (error?.statusCode !== 404) return { allowed: false, role: null, source: 'unavailable' };
    }
    if (!steamId) {
      try {
        const data = await connections(account);
        const steam = (data?.providers ?? []).find(entry => entry?.provider === 'steam');
        steamId = steamIdOf(steam?.id) || steamIdOf(steam?.account_id) || steamIdOf(steam?.steam_id) || steamIdOf(steam?.steamId) || steamIdFromPayload(steam);
      } catch { /* Eligibility is the primary source of the steamid64. */ }
    }
    return accessRoles.decide({ linkId: account.linkId, steamId });
  }

  async function prestige(account, expectedPrestige) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(new Error('Sign in through Omerta Chat first.'), { statusCode: 401 });
    return request('/api/integrations/codcity/prestige', { method: 'POST', body: { link_id: account.linkId, expected_prestige: expectedPrestige } });
  }
  async function equip(account, { slot, instance_id }) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(new Error('Sign in through Omerta Chat first.'), { statusCode: 401 });
    await request('/api/integrations/codcity/equip', { method: 'POST', body: { link_id: account.linkId, slot, instance_id } });
    return locker(account);
  }

  async function pills(account, action = null, input = {}) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(Error('Sign in through Omerta Chat first.'), { statusCode: 401 });
    if (action === null) return request(`/api/integrations/codcity/pills/${account.linkId}`);
    if (!['roll', 'draw', 'swallow'].includes(action)) throw Object.assign(Error('Unknown pill action.'), { statusCode: 400 });
    // Explicit fields only: account identity always comes from the signed cookie.
    const body = action === 'roll' ? { request_id: input.request_id }
      : action === 'draw' ? { match_id: input.match_id }
      : { match_id: input.match_id, offer_id: input.offer_id };
    return request(`/api/integrations/codcity/pills/${action}`, { method: 'POST', body: { ...body, link_id: account.linkId } });
  }
  function fromRequest(request) { return open(cookies(request?.headers?.cookie)[COOKIE]); }
  const setCookie = account => `${COOKIE}=${seal(account)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`;
  const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

  function beginSignIn(provider) {
    if (!configured) throw Object.assign(Error('Account sign-in is unavailable.'), { statusCode: 503 });
    if (!['steam', 'xbox'].includes(provider)) throw Object.assign(Error('This provider is not available yet.'), { statusCode: 400 });
    const nonce = randomBytes(32).toString('base64url');
    const url = new URL('/auth/codcity', origin);
    url.searchParams.set('provider', provider); url.searchParams.set('clientState', nonce);
    return { url: url.href, cookie: temporaryCookie(NONCE_COOKIE, nonce) };
  }
  const pendingFromRequest = req => {
    const token = cookies(req?.headers?.cookie)[PENDING_COOKIE];
    return TICKET.test(token || '') ? token : null;
  };
  const pendingCookies = token => [temporaryCookie(PENDING_COOKIE, token), temporaryCookie(NONCE_COOKIE, '', 0)];
  const clearPendingCookies = () => [temporaryCookie(PENDING_COOKIE, '', 0), temporaryCookie(NONCE_COOKIE, '', 0)];
  const onboardingStatus = token => request('/api/integrations/codcity/onboarding/status', { method: 'POST', body: { token } });
  async function claimOnboarding(ticket, req) {
    const clientState = cookies(req?.headers?.cookie)[NONCE_COOKIE];
    if (!TICKET.test(String(ticket || '')) || !TICKET.test(clientState || '')) throw Object.assign(Error('Start sign-in again on Cod.City.'), { statusCode: 401 });
    const result = await request('/api/integrations/codcity/onboarding/claim', { method: 'POST', body: { token: ticket, clientState } });
    if (!TICKET.test(result?.session || '') || !['register', 'setup', 'two_factor', 'continue'].includes(result?.profile?.step)) throw Object.assign(Error('Invalid sign-in response.'), { statusCode: 502 });
    return result;
  }
  async function completeOnboarding(token, input) {
    const result = await request('/api/integrations/codcity/onboarding/complete', { method: 'POST', body: {
      token, mode: input.mode, email: input.email, password: input.password, code: input.code,
    } });
    if (result?.requiresTwoFactor === true) return { requiresTwoFactor: true };
    let ticket;
    try { ticket = new URLSearchParams(new URL(result.url).hash.slice(1)).get('omerta_ticket'); } catch {}
    return redeem(ticket);
  }
  async function connections(account) {
    return request(`/api/integrations/codcity/connections/${encodeURIComponent(account.linkId)}`);
  }
  async function licenses(account, { includeCatalog = false } = {}) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(Error('Sign in first.'), { statusCode: 401 });
    return normalizeXboxLicenses(await request(`/api/integrations/codcity/licenses/${account.linkId}${includeCatalog ? '?catalog=1' : ''}`, { timeout: includeCatalog ? 65000 : 35000 }), now());
  }
  async function developerAccess(account) {
    if (account?.verified !== true || !UUID.test(account.linkId || '')) return normalizeDeveloperAccess(null, now());
    return normalizeDeveloperAccess(await request(`/api/integrations/codcity/developer/${account.linkId}`), now());
  }
  async function connectXboxLicenses(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(Error('Sign in first.'), { statusCode: 401 });
    const result = await request('/api/integrations/codcity/xbox-licenses/connect', { method: 'POST', body: { link_id: account.linkId } });
    let url; try { url = new URL(result.url); } catch {}
    if (!url || url.origin !== new URL(origin).origin || url.pathname !== '/auth/codcity/xbox-licenses'
        || url.username || url.password || url.hash || url.searchParams.size !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('ticket') || '')) {
      throw Object.assign(Error('Invalid Xbox consent response.'), { statusCode: 502 });
    }
    return { url: url.href };
  }
  async function disconnectXboxLicenses(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(Error('Sign in first.'), { statusCode: 401 });
    await request(`/api/integrations/codcity/xbox-licenses/${account.linkId}`, { method: 'DELETE' });
    return { disconnected: true };
  }
  async function linkConnection(account, provider) {
    if (!['steam', 'xbox', 'psn'].includes(provider)) throw Object.assign(Error('Unknown provider.'), { statusCode: 400 });
    const result = await request('/api/integrations/codcity/connections', { method: 'POST', body: { link_id: account.linkId, provider } });
    let url;
    try { url = new URL(result.url); } catch {}
    if (!url || url.origin !== new URL(origin).origin || url.pathname !== `/auth/${provider}` || url.username || url.password) throw Object.assign(Error('Invalid account-link response.'), { statusCode: 502 });
    return { url: url.href };
  }

  return { configured, redeem, locker, emotes, relayMatchReport, reportAudit, reportBan, probeEligibility, career, prestige, equip, pills, heartbeat, eligibility, illicitId, accessRole, adminRole, fromRequest, setCookie, clearCookie, seal, open, matchTicket, openMatchTicket,
    beginSignIn, pendingFromRequest, pendingCookies, clearPendingCookies, claimOnboarding, onboardingStatus, completeOnboarding, connections, linkConnection,
    licenses, developerAccess, connectXboxLicenses, disconnectXboxLicenses };
}

export { COOKIE as CODCITY_SESSION_COOKIE, SESSION_SECONDS as CODCITY_SESSION_SECONDS, normalizeLocker };
