import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FLAG, effectiveImmunity, flagsCovered, hasFlag, rankBelow, validFlags, validRank } from './flags.mjs';
import { BAN_REASONS, banDetail } from './reasons.mjs';
import { steamOpenIdStart, verifySteamOpenId } from './session.mjs';

const STEAM_STATE = 'codcity_steam_state';

const text = (value, max) => String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

function sameOrigin(request) {
  try {
    const origin = new URL(request.headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host;
  } catch { return false; }
}

async function readRaw(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16 * 1024) throw Error('Request body is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 32 * 1024) throw Error('Request body is too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) {
      try { return decodeURIComponent(part.slice(at + 1).trim()); }
      catch { return ''; }
    }
  }
  return '';
}

function validPosition(value) {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  const position = value.map(Number);
  if (position.some(n => !Number.isFinite(n) || Math.abs(n) > 100000)) return undefined;
  return position;
}

function scopeWithin(person, server) {
  const scope = !server || server === '*' ? '*' : server;
  const servers = Array.isArray(person?.servers) ? person.servers : [];
  if (scope === '*') return servers.includes('*');
  return servers.includes('*') || servers.includes(scope);
}

function storeDown(error) {
  return error?.code === 'admin_store_not_configured';
}

export function createAdminHttp({ rootDir, access, commands, bans, store, live, session, providers, resolveIdentity, advisoryTrust, licenseResult, serverName, mode, scopes, cvarMap, publicOrigin = '', adminStore = 'configured', audit = null }) {
  const origin = String(publicOrigin || '').replace(/\/+$/, '');
  const secureCookie = origin.startsWith('https:');
  const page = join(rootDir, 'web', 'admin', 'index.html');

  async function actor(request) {
    const identity = await resolveIdentity(request);
    if (!identity) return null;
    return access.describe(identity);
  }

  function staff(person, flag) {
    if (!person || person.rank === 'player' || !person.servers.includes('*') && !person.servers.includes(serverName)) return false;
    return hasFlag(person.flags, flag);
  }

  return async function handle(request, response, url) {
    try { return await route(request, response, url); }
    catch (error) {
      if (!response.headersSent) {
        const status = error?.code === 'admin_store_not_configured' ? 503 : 400;
        json(response, status, { error: error?.code === 'admin_store_not_configured' ? 'admin_store_not_configured' : 'Rejected.' });
      }
      return true;
    }
  };

  async function route(request, response, url) {
    const path = url.pathname;
    const adminPage = path === '/admin' || path === '/admin/';
    const api = path.startsWith('/api/admin') || path === '/api/licenses/verify' || path === '/api/local/profile' || path.startsWith('/api/auth/steam') || path === '/api/pastport/webhook';
    if (!adminPage && !api) return false;

    if (adminPage && request.method === 'GET') {
      const body = await readFile(page);
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(body);
      return true;
    }

    if (path === '/api/auth/steam/start' && request.method === 'GET') {
      if (mode === 'illicit') { json(response, 404, { error: 'Not found.' }); return true; }
      if (!session.configured) { json(response, 503, { error: 'Steam sign-in needs CODCITY_SESSION_SECRET.' }); return true; }
      if (!origin) { json(response, 503, { error: 'Steam sign-in needs CODCITY_PUBLIC_ORIGIN.' }); return true; }
      const state = randomBytes(16).toString('base64url');
      const returnTo = `${origin}/api/auth/steam/return?state=${state}`;
      response.writeHead(302, {
        Location: steamOpenIdStart(returnTo, origin),
        'Set-Cookie': `${STEAM_STATE}=${state}; Path=/api/auth/steam; HttpOnly; SameSite=Lax; Max-Age=600${secureCookie ? '; Secure' : ''}`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return true;
    }
    if (path === '/api/auth/steam/return' && request.method === 'GET') {
      if (mode === 'illicit') { json(response, 404, { error: 'Not found.' }); return true; }
      try {
        if (!origin) { json(response, 503, { error: 'Steam sign-in needs CODCITY_PUBLIC_ORIGIN.' }); return true; }
        const state = url.searchParams.get('state') || '';
        const cookieState = cookieValue(request.headers.cookie, STEAM_STATE);
        if (!state || state !== cookieState) { json(response, 403, { error: 'Steam sign-in did not start in this browser.' }); return true; }
        const expected = `${origin}/api/auth/steam/return?state=${state}`;
        const returnTo = url.searchParams.get('openid.return_to') || '';
        if (returnTo !== expected) { json(response, 400, { error: 'Steam return did not match this host.' }); return true; }
        const verified = await verifySteamOpenId(url.searchParams, { returnTo: expected });
        if (!verified) { json(response, 401, { error: 'Steam did not verify this sign-in.' }); return true; }
        response.writeHead(302, { Location: '/admin', 'Set-Cookie': session.setCookie(verified, { secure: secureCookie }), 'Cache-Control': 'no-store' });
        response.end();
      } catch { json(response, 401, { error: 'Steam did not verify this sign-in.' }); }
      return true;
    }

    if (path === '/api/pastport/webhook' && request.method === 'POST') {
      try {
        const raw = await readRaw(request);
        const result = providers.webhook(request.headers, raw, path);
        json(response, result.status, result.body);
      } catch { json(response, 400, { ok: false, error: 'PastPort webhook body is not usable.' }); }
      return true;
    }

    if (path === '/api/licenses/verify' && request.method === 'GET') {
      const result = await licenseResult(request);
      json(response, result.status, result.body);
      return true;
    }

    if (path === '/api/local/profile') {
      if (mode !== 'standalone') { json(response, 404, { error: 'Illicit mode keeps progression on Omerta.' }); return true; }
      const person = await actor(request);
      if (!person) { json(response, 401, { error: 'Sign in first.' }); return true; }
      if (request.method === 'GET') {
        const row = await store.profile(person.accountId || person.steamId);
        json(response, 200, row ? { progression: JSON.parse(row.progression), loadout: JSON.parse(row.loadout) } : { progression: { xp: 0, level: 1, matches: 0 }, loadout: { classes: [] } });
        return true;
      }
      if (request.method === 'PUT') {
        if (!sameOrigin(request)) { json(response, 403, { error: 'Open this server to change your profile.' }); return true; }
        const body = await readJson(request);
        const progression = { xp: Math.max(0, Math.min(1e9, Math.floor(Number(body?.progression?.xp) || 0))), level: Math.max(1, Math.min(1000, Math.floor(Number(body?.progression?.level) || 1))), matches: Math.max(0, Math.min(1e7, Math.floor(Number(body?.progression?.matches) || 0))) };
        const loadout = { classes: Array.isArray(body?.loadout?.classes) ? body.loadout.classes.slice(0, 8) : [] };
        try {
          await store.saveProfile({ account_id: person.accountId || person.steamId, progression: JSON.stringify(progression), loadout: JSON.stringify(loadout).slice(0, 20000), updated_at: new Date().toISOString() });
        } catch (error) {
          if (storeDown(error)) { json(response, 503, { error: 'admin_store_not_configured' }); return true; }
          throw error;
        }
        json(response, 200, { progression, loadout });
        return true;
      }
      json(response, 405, { error: 'Use GET or PUT.' });
      return true;
    }

    if (path === '/api/admin/cvars' && request.method === 'GET') { json(response, 200, { server: serverName, cvars: await cvarMap() }); return true; }

    if (!path.startsWith('/api/admin')) return false;
    const person = await actor(request);
    if (!person) { json(response, 401, { error: 'Sign in first.' }); return true; }

    if (path === '/api/admin/me' && request.method === 'GET') {
      const trust = await advisoryTrust(person.steamId);
      json(response, 200, {
        name: person.name, rank: person.rank, flags: person.flags, immunity: person.immunity, steamId: person.steamId,
        platformVerified: person.platformVerified, server: serverName, mode, adminStore, scopes: scopes(),
        staff: person.rank !== 'player', trust,
      });
      return true;
    }
    if (path === '/api/admin/reasons' && request.method === 'GET') { json(response, 200, { reasons: BAN_REASONS }); return true; }

    if (!staff(person, FLAG.players) && !staff(person, FLAG.panel)) { json(response, 403, { error: 'Admin permission required.' }); return true; }

    if (path === '/api/admin/overview' && request.method === 'GET') {
      json(response, 200, { server: serverName, players: live.list(), cvars: await cvarMap(), mode });
      return true;
    }
    if (path === '/api/admin/command' && request.method === 'POST') {
      if (!sameOrigin(request)) { json(response, 403, { error: 'Use the console on this server.' }); return true; }
      const body = await readJson(request);
      const position = validPosition(body.position);
      if (position === undefined) { json(response, 400, { error: 'Position must be three finite coordinates.' }); return true; }
      const result = await commands.execute(person, { line: text(body.line, 400), position });
      if (result.error === 'admin_store_not_configured') { json(response, 503, { error: 'admin_store_not_configured' }); return true; }
      json(response, result.status || (result.ok ? 200 : 400), { ok: result.ok === true, text: result.text, players: result.players });
      return true;
    }
    if (path === '/api/admin/bans' && request.method === 'GET') {
      if (!staff(person, FLAG.ban) && !staff(person, FLAG.panel)) { json(response, 403, { error: 'Ban permission required.' }); return true; }
      json(response, 200, { bans: await bans.list() });
      return true;
    }
    if (path === '/api/admin/bans/note' && request.method === 'POST') {
      if (!sameOrigin(request) || !staff(person, FLAG.ban)) { json(response, 403, { error: 'Ban permission required.' }); return true; }
      const body = await readJson(request);
      const detail = banDetail(body.notes);
      let row;
      try { row = await bans.note(text(body.id, 80), detail, text(body.appeal, 500)); }
      catch (error) {
        if (storeDown(error)) { json(response, 503, { error: 'admin_store_not_configured' }); return true; }
        throw error;
      }
      if (row) {
        const entry = { id: randomUUID(), actor_id: person.steamId || person.accountId, actor_name: person.name, action: 'ban-note', target: body.id, reason: row.reason || '', server_name: serverName, detail, ok: 1, created_at: new Date().toISOString() };
        await store.addAudit(entry);
        await audit?.(entry);
      }
      json(response, row ? 200 : 404, row ? { ok: true } : { error: 'Unknown ban.' });
      return true;
    }
    if (path === '/api/admin/groups' && request.method === 'GET') {
      if (!staff(person, FLAG.panel)) { json(response, 403, { error: 'Panel permission required.' }); return true; }
      json(response, 200, { groups: await store.groups(), members: await store.members() });
      return true;
    }
    if (path === '/api/admin/groups' && request.method === 'POST') {
      if (!sameOrigin(request) || !staff(person, FLAG.panel)) { json(response, 403, { error: 'Panel permission required.' }); return true; }
      const body = await readJson(request);
      const rank = validRank(body.rank);
      const flags = validFlags(body.flags);
      const immunity = Number(body.immunity);
      const name = text(body.name, 32);
      const server = text(body.server || '*', 32) || '*';
      if (!scopeWithin(person, server)) { json(response, 403, { error: 'That server is outside your scope.' }); return true; }
      if (!rank || !flags || !name || !Number.isInteger(immunity) || immunity < 0 || immunity > 99) { json(response, 400, { error: 'Group needs a name, rank, flags, and immunity below the owner.' }); return true; }
      if (rank === 'owner' || text(body.id, 40) === 'owner') { json(response, 400, { error: 'The owner rank is seeded from CODCITY_ROOT_ADMIN_IDS and a verified platform id.' }); return true; }
      if (!rankBelow(person.rank, rank) || effectiveImmunity(rank, immunity) >= person.immunity || !flagsCovered(person.flags, flags)) {
        json(response, 403, { error: 'That group is equal or higher than you.' });
        return true;
      }
      const requestedId = text(body.id, 40);
      const existing = requestedId ? await store.group(requestedId) : null;
      if (existing && !scopeWithin(person, existing.server_scope || '*')) {
        json(response, 403, { error: 'That server is outside your scope.' });
        return true;
      }
      // Holding '*' does not let an admin give it away. Only the owner can write that scope.
      if (server === '*' && person.rank !== 'owner') {
        json(response, 403, { error: 'Only the owner can grant a scope of every server.' });
        return true;
      }
      if (existing && (existing.id === 'owner' || existing.rank === 'owner' || !rankBelow(person.rank, existing.rank) || effectiveImmunity(existing.rank, existing.immunity) >= person.immunity)) {
        json(response, 403, { error: 'That group is equal or higher than you.' });
        return true;
      }
      if (mode === 'illicit' && (rank === 'admin' || rank === 'owner')) {
        json(response, 403, { error: 'Illicit mode takes admin and owner from Omerta, not a local group.' });
        return true;
      }
      const id = existing ? existing.id : randomUUID();
      try {
        await store.saveGroup({ id, name, rank, flags, immunity, server_scope: server === '*' ? '*' : server });
        const entry = { id: randomUUID(), actor_id: person.steamId || person.accountId, actor_name: person.name, action: 'group', target: name, reason: '', server_name: serverName, detail: flags, ok: 1, created_at: new Date().toISOString() };
        await store.addAudit(entry);
        await audit?.(entry);
      } catch (error) {
        if (storeDown(error)) { json(response, 503, { error: 'admin_store_not_configured' }); return true; }
        throw error;
      }
      json(response, 200, { ok: true, id });
      return true;
    }
    if (path === '/api/admin/members' && request.method === 'POST') {
      if (!sameOrigin(request) || !staff(person, FLAG.panel)) { json(response, 403, { error: 'Panel permission required.' }); return true; }
      const body = await readJson(request);
      const group = await store.group(text(body.groupId, 40));
      if (!group || group.rank === 'owner' || group.id === 'owner') { json(response, 400, { error: 'Pick a group below owner.' }); return true; }
      if (!rankBelow(person.rank, group.rank) || effectiveImmunity(group.rank, group.immunity) >= person.immunity || !flagsCovered(person.flags, group.flags)) {
        json(response, 403, { error: 'That group is equal or higher than you.' });
        return true;
      }
      const memberScope = text(body.server || group.server_scope, 32) || '*';
      if (!scopeWithin(person, memberScope) || !scopeWithin(person, group.server_scope || '*')) { json(response, 403, { error: 'That server is outside your scope.' }); return true; }
      if (memberScope === '*' && person.rank !== 'owner') { json(response, 403, { error: 'Only the owner can grant a scope of every server.' }); return true; }
      if (mode === 'illicit' && (group.rank === 'admin' || group.rank === 'owner')) { json(response, 403, { error: 'Illicit mode takes admin and owner from Omerta, not a local group.' }); return true; }
      try {
        const accountId = text(body.accountId, 80);
        await store.addMember({ id: randomUUID(), account_id: accountId ? accountId.toLowerCase() : null, steamid64: text(body.steamId, 20) || null, display_name: text(body.name, 40), group_id: group.id, server_scope: memberScope, created_at: new Date().toISOString() });
        const entry = { id: randomUUID(), actor_id: person.steamId || person.accountId, actor_name: person.name, action: 'assign', target: body.steamId || body.accountId, reason: '', server_name: serverName, detail: group.name, ok: 1, created_at: new Date().toISOString() };
        await store.addAudit(entry);
        await audit?.(entry);
      } catch (error) {
        if (storeDown(error)) { json(response, 503, { error: 'admin_store_not_configured' }); return true; }
        throw error;
      }
      json(response, 200, { ok: true });
      return true;
    }
    if (path === '/api/admin/members/remove' && request.method === 'POST') {
      if (!sameOrigin(request) || !staff(person, FLAG.panel)) { json(response, 403, { error: 'Panel permission required.' }); return true; }
      const body = await readJson(request);
      const id = text(body.id, 80);
      const member = (await store.members()).find(row => row.id === id);
      if (!member) { json(response, 404, { error: 'Unknown assignment.' }); return true; }
      if (!scopeWithin(person, member.server_scope || '*')) { json(response, 403, { error: 'That server is outside your scope.' }); return true; }
      if (!rankBelow(person.rank, member.rank) || effectiveImmunity(member.rank, member.immunity) >= person.immunity) {
        json(response, 403, { error: 'That group is equal or higher than you.' });
        return true;
      }
      let removed = false;
      try {
        removed = await store.removeMember(id);
        if (removed) {
          const entry = { id: randomUUID(), actor_id: person.steamId || person.accountId, actor_name: person.name, action: 'unassign', target: member.steamid64 || member.account_id || id, reason: '', server_name: serverName, detail: member.group_name || member.group_id || '', ok: 1, created_at: new Date().toISOString() };
          await store.addAudit(entry);
          await audit?.(entry);
        }
      } catch (error) {
        if (storeDown(error)) { json(response, 503, { error: 'admin_store_not_configured' }); return true; }
        throw error;
      }
      json(response, removed ? 200 : 404, removed ? { ok: true } : { error: 'Unknown assignment.' });
      return true;
    }
    if (path === '/api/admin/audit' && request.method === 'GET') {
      if (!staff(person, FLAG.panel)) { json(response, 403, { error: 'Panel permission required.' }); return true; }
      json(response, 200, { audit: await store.audit(200) });
      return true;
    }
    if (path === '/api/admin/config' && request.method === 'GET') {
      json(response, 200, { server: serverName, mode, cvars: await cvarMap(), providers: providers.describe(), scopes: scopes() });
      return true;
    }
    json(response, 404, { error: 'Unknown admin route.' });
    return true;
  };
}
