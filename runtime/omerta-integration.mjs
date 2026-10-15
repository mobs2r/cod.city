import { createHmac, timingSafeEqual } from 'node:crypto';
import { emoteLibrary } from '../web/game/chat-protocol.mjs';

const COOKIE = 'codcity_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MATCH_TICKET_SECONDS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TICKET = /^[A-Za-z0-9_-]{32,128}$/;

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
  return {
    progress: {
      level: Math.max(1, Math.min(10000, Math.floor(Number(source.progress?.level) || 1))),
      xp: Math.max(0, Math.min(1e12, Math.floor(Number(source.progress?.xp) || 0))),
      xp_into_level: Math.max(0, Math.floor(Number(source.progress?.xp_into_level) || 0)),
      xp_for_next: Math.max(0, Math.floor(Number(source.progress?.xp_for_next) || 0)),
      prestige: Math.max(0, Math.floor(Number(source.progress?.prestige) || 0)),
      prestige_available: source.progress?.prestige_available === true,
    },
    customization: {
      model: /^[a-z0-9_]{1,80}$/i.test(customization.model || '') ? customization.model : 'c_usa_cia_mp_body_standard',
      gloves: /^[a-z0-9_]{1,80}$/i.test(customization.gloves || '') ? customization.gloves : 'outfit',
      weaponSkins,
      cape: {
        style: /^[a-z0-9_-]{1,40}$/i.test(customization.cape?.style || '') ? customization.cape.style : 'none',
        emblem: customization.cape?.emblem === true,
      },
    },
    items: Array.isArray(source.items) ? source.items.slice(0, 1000).map(item => ({
      instance_id: UUID.test(item?.instance_id || '') ? item.instance_id : null,
      item_id: safeText(item?.item_id, 100), name: safeText(item?.name, 100), rarity: safeText(item?.rarity, 24),
      slot: safeText(item?.slot, 64), finish: safeText(item?.finish, 64), game_id: safeText(item?.game_id, 100),
      equipped: typeof item?.equipped_slot === 'string' && item.equipped_slot === item.slot,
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

export function createOmertaIntegration({ origin, apiKey, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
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

  async function request(path, { method = 'GET', body } = {}) {
    if (!configured) throw Object.assign(new Error('Cod.City account integration is not configured.'), { statusCode: 503 });
    const response = await fetchImpl(origin + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json', 'X-CodCity-Key': apiKey, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok || response.redirected) throw Object.assign(new Error(safeText(data?.error, 180) || `Omerta returned ${response.status}`), { statusCode: response.status >= 400 && response.status < 500 ? response.status : 502 });
    return data;
  }

  async function redeem(ticket) {
    if (!TICKET.test(String(ticket || ''))) throw Object.assign(new Error('Invalid or expired Omerta launch ticket.'), { statusCode: 400 });
    const data = await request('/api/integrations/codcity/ticket/redeem', { method: 'POST', body: { ticket } });
    if (data?.success !== true || !UUID.test(data.link_id || '')) throw Object.assign(new Error('Omerta returned an invalid account link.'), { statusCode: 502 });
    const account = { verified: true, linkId: data.link_id, name: safeText(data.identity?.name, 80) || 'Omerta player', avatar: safeAvatar(data.identity?.avatar) };
    return { account, locker: normalizeLocker(data.locker), shares: { identity: data.shares?.identity === true, loadout: data.shares?.loadout === true } };
  }

  async function locker(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return null;
    const data = await request(`/api/integrations/codcity/loadout/${encodeURIComponent(account.linkId)}`);
    return normalizeLocker(data);
  }

  const emoteCache = new Map();
  async function emotes(account) {
    if (!account?.verified || !UUID.test(account.linkId || '')) return [];
    const cached = emoteCache.get(account.linkId);
    if (cached && now() - cached.at < 60000) return cached.value;
    const data = await request(`/api/integrations/codcity/emotes/${encodeURIComponent(account.linkId)}`);
    const value = emoteLibrary(data?.emotes, { apiOrigin: origin });
    if (emoteCache.size >= 500) emoteCache.delete(emoteCache.keys().next().value);
    emoteCache.set(account.linkId, { at: now(), value });
    return value;
  }

  async function reportMatch(account, match) {
    if (!account?.verified || !UUID.test(account.linkId || '')) throw Object.assign(new Error('Sign in through Omerta Chat first.'), { statusCode: 401 });
    return request('/api/integrations/codcity/matches', { method: 'POST', body: { ...match, link_id: account.linkId } });
  }

  async function heartbeat(status) {
    return request('/api/integrations/codcity/status', { method: 'POST', body: status });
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

  function fromRequest(request) { return open(cookies(request?.headers?.cookie)[COOKIE]); }
  const setCookie = account => `${COOKIE}=${seal(account)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`;
  const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

  return { configured, redeem, locker, emotes, reportMatch, prestige, equip, heartbeat, fromRequest, setCookie, clearCookie, seal, open, matchTicket, openMatchTicket };
}

export { COOKIE as CODCITY_SESSION_COOKIE, SESSION_SECONDS as CODCITY_SESSION_SECONDS, normalizeLocker };
