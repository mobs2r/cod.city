// Match-admin dispatch. The web route calls matchAdmin().handle after the
// session cookie is read. A replacement module (groups, bans, panel, audit,
// or a build with no Illicit API) calls installMatchAdmin with its own
// handler. The worker's live effect is matchCommand(); replace that with
// installMatchCommand when the effect itself must change.

import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { serverNameOf } from './match-servers.mjs';

export const MATCH_ADMIN_ACTIONS = Object.freeze(['players', 'kick', 'ban', 'end', 'announce']);

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

function normalizeAddress(value) {
  const text = String(value ?? '').replace(/^::ffff:/i, '').trim();
  if (!text || text.length > 64 || /[\u0000-\u001f\s]/.test(text)) return '';
  return text;
}

// Railway's public edge identifies the visitor in X-Real-IP. Trust that
// header only when this process is running on Railway (RAILWAY_ENVIRONMENT
// is set). The edge must overwrite a client-supplied X-Real-IP; a value the
// visitor chose would let them pick their own cap key. Every other host
// ignores the header and uses the socket address.
export function clientAddress(request, env = process.env) {
  const socket = normalizeAddress(request?.socket?.remoteAddress);
  if (!env?.RAILWAY_ENVIRONMENT) return socket;
  const header = request?.headers?.['x-real-ip'];
  const raw = Array.isArray(header) ? header[0] : header;
  const text = normalizeAddress(String(raw ?? '').split(',')[0]);
  if (!text || isIP(text) === 0) return socket;
  return text;
}

export function createMatchAdmin({ authorize, apply, audit, resolveServer, now = () => Date.now(), paceMs = 1000, denyGapMs = 10_000, denyWindowMs = 60_000, refuseLimit = 8, ipDenyLimit = 30, allowedForMs = 3_600_000 } = {}) {
  if (typeof authorize !== 'function' || typeof apply !== 'function') throw Error('Match admin needs authorize and apply.');
  const pace = new Map();
  const deniedAt = new Map();
  const refusals = new Map();
  const ipHits = new Map();
  // Link ids authorized within the last hour. The address cap does not apply
  // to them, so other visitors on a shared address cannot lock an admin out.
  const allowedAt = new Map();
  // One role check at a time per link. A second command from that link, while
  // the check is still running, is refused here. In-flight checks are not
  // counted toward the address cap.
  const inflight = new Set();
  const entries = [];
  function trim(map) {
    if (map.size > 4000) map.delete(map.keys().next().value);
  }
  function prune(map, key, windowMs) {
    const cutoff = now() - windowMs;
    const hits = (map.get(key) || []).filter(at => at > cutoff);
    if (hits.length) map.set(key, hits);
    else map.delete(key);
    return hits;
  }
  // Link id when the attempt has one. The socket address is the fallback,
  // and it is also a cap across accounts that share an address.
  function clientIp(value) {
    return normalizeAddress(value);
  }
  function denialKey(link, ip) {
    if (link) return `link:${link}`;
    if (ip) return `ip:${ip}`;
    return '';
  }
  function recentlyAllowed(link) {
    if (!link || allowedForMs <= 0) return false;
    const at = allowedAt.get(link);
    if (at == null) return false;
    if (now() - at >= allowedForMs) {
      allowedAt.delete(link);
      return false;
    }
    return true;
  }
  function noteAllowed(link) {
    if (!link || allowedForMs <= 0) return;
    allowedAt.delete(link);
    allowedAt.set(link, now());
    trim(allowedAt);
    deniedAt.delete(`link:${link}`);
  }
  function blocked(link, ip) {
    const key = denialKey(link, ip);
    if (key && inflight.has(key)) return true;
    const denied = key ? deniedAt.get(key) : undefined;
    if (denied != null && denyGapMs > 0 && now() - denied < denyGapMs) return true;
    if (link && refuseLimit > 0 && prune(refusals, link, denyWindowMs).length >= refuseLimit) return true;
    // A link authorized within the last hour is not gated by the shared address.
    if (recentlyAllowed(link)) return false;
    if (ip && ipDenyLimit > 0 && prune(ipHits, ip, denyWindowMs).length >= ipDenyLimit) return true;
    return false;
  }
  function claim(link) {
    const key = link ? `link:${link}` : '';
    if (key) inflight.add(key);
    return key;
  }
  function release(key) {
    if (key) inflight.delete(key);
  }
  function remember(link, ip, result) {
    if (result === 'denied') {
      const key = denialKey(link, ip);
      if (key && denyGapMs > 0) {
        deniedAt.set(key, now());
        trim(deniedAt);
      }
    } else if (result === 'refused' && link && refuseLimit > 0) {
      const hits = prune(refusals, link, denyWindowMs);
      hits.push(now());
      refusals.set(link, hits);
      trim(refusals);
    }
    // Denied results only. In-flight role checks and validation refusals
    // do not fill the address cap.
    if (ip && ipDenyLimit > 0 && result === 'denied') {
      const hits = prune(ipHits, ip, denyWindowMs);
      hits.push(now());
      ipHits.set(ip, hits);
      trim(ipHits);
    }
  }
  function record({ actor, action, target, targetLinkId, server, result }, { report = true } = {}) {
    const row = {
      eventId: randomUUID(),
      actor: actor || null,
      action: action || '',
      target: target || null,
      targetLinkId: targetLinkId || null,
      server: server || '',
      result: result || 'refused',
      time: new Date(now()).toISOString(),
    };
    entries.push(row);
    if (entries.length > 200) entries.shift();
    console.log(JSON.stringify({ audit: 'cod.city.match', ...row }));
    // Omerta accepts server '' only on a denied row, so a probe that names
    // nothing still appears there. ok and refused stay local when no server resolved.
    const post = report && typeof audit === 'function' && (server || result === 'denied');
    if (post) Promise.resolve(audit(row)).catch(error => console.error(`Match admin audit failed: ${error?.message || 'rejected'}`));
  }
  return {
    recent() { return entries.map(row => ({ ...row })); },
    async handle(account, input = {}, context = {}) {
      const link = typeof account?.linkId === 'string' ? account.linkId.trim().toLowerCase() : '';
      const ip = clientIp(context?.ip);
      // Denied and validation-refused attempts are paced before authorize.
      // Over the limit there is no role lookup, no audit row, and no Omerta call.
      if (blocked(link, ip)) return { status: 429, body: { error: 'Wait a moment before another admin command.' } };
      const actor = account?.linkId ? { linkId: account.linkId, name: account.name || '' } : null;
      const action = input?.action;
      const target = clean(input?.target, 80);
      const requested = typeof input?.server === 'string' ? input.server : '';
      const named = typeof resolveServer === 'function' ? resolveServer(requested) : '';
      const server = serverNameOf(named && typeof named === 'object' ? named.name : named);
      const text = clean(input?.text, 200);
      const note = (result, targetLinkId = null) => record({ actor, action, target: target || text || null, targetLinkId, server, result });
      const stop = (result, status, body) => {
        remember(link, ip, result);
        note(result);
        return { status, body };
      };
      if (!account?.verified || !account.linkId) return stop('denied', 401, { error: 'Sign in through Omerta Chat first.' });
      const held = claim(link);
      let decision;
      try {
        decision = await authorize(account);
        if (!decision?.allowed) {
          allowedAt.delete(link);
          return stop('denied', 403, { admin: false, error: decision?.error || 'Admin role required.' });
        }
        noteAllowed(link);
      } finally {
        release(held);
      }
      const previous = pace.get(link) ?? 0;
      if (paceMs > 0 && now() - previous < paceMs) return { status: 429, body: { admin: true, error: 'Wait a moment before another admin command.' } };
      if (paceMs > 0) pace.set(link, now());
      if (!MATCH_ADMIN_ACTIONS.includes(action)) return stop('refused', 400, { admin: true, error: 'Unknown admin command.' });
      if ((action === 'kick' || action === 'ban') && !target) return stop('refused', 400, { admin: true, error: `${action} needs a player name or id.` });
      if (action === 'announce' && !text) return stop('refused', 400, { admin: true, error: 'Announcement is empty.' });
      // checkTargetRank is set only after this process has already guarded the
      // target. A client field of that name is not copied onto the command.
      const result = await apply({
        action, target, text,
        actor: { linkId: account.linkId, name: account.name, role: decision.role || '', immunity: decision.immunity },
        server: requested,
        scope: input?.scope,
        reason_id: input?.reason_id,
        reason: input?.reason,
      });
      const safe = result && typeof result === 'object' ? result : { ok: false, error: 'The match server rejected the admin command.' };
      const targetLinkId = safe.linkId ? String(safe.linkId).toLowerCase() : null;
      const dropped = (safe.lifted === true || safe.localBan === true) && targetLinkId;
      if (dropped) record({ actor, action: 'kick', target: target || null, targetLinkId, server, result: 'ok' });
      if (safe.localBan === true) {
        record({ actor, action, target: target || text || null, targetLinkId, server, result: 'refused' });
        record({ actor, action, target: target || text || null, targetLinkId, server, result: 'partial' }, { report: false });
      } else note(safe.ok === false ? 'refused' : 'ok', targetLinkId);
      const { linkId: _linkId, ...publicResult } = safe;
      return { status: safe.ok === false ? 409 : 200, body: { admin: true, ...publicResult } };
    },
  };
}

// The web route hides auth failures. An authorized admin (body.admin === true)
// sees the real error: a kept 15-minute ban, Omerta's lift text, or an owner
// refusal. An unauthenticated or unauthorized caller, and any other non-admin
// error body, stays {error:'Rejected.'}.
export function matchAdminRouteResult(result) {
  if (result?.body?.admin === true) return { status: Number.isInteger(result.status) ? result.status : 400, body: result.body };
  if (!result || result.status >= 400) return { status: Number.isInteger(result?.status) ? result.status : 400, body: { error: 'Rejected.' } };
  return { status: result.status, body: result.body };
}

let installed = null;
let command = null;

export function installMatchAdmin(admin) {
  installed = admin || null;
  return installed;
}

export function matchAdmin() {
  return installed;
}

// Worker-side effect. The signed internal route calls this and does not
// repeat the role check. The default drops or announces on the live lobby.
export function installMatchCommand(apply) {
  command = typeof apply === 'function' ? apply : null;
  return command;
}

export function matchCommand() {
  return command;
}

const UNCHECKED = 'That account could not be checked. The action was refused.';

// Lift only a 403 whose code is owner_target or protected_target.
// protected_target is "Only an owner can ban an owner or admin": a staff
// target when the actor is not the owner. That case lifts. The error text
// is not consulted. Other codes keep the local ban.
const BAN_LIFT_CODES = new Set(['owner_target', 'protected_target']);

export function banReportLiftsLocal(report) {
  if (report?.status !== 403) return false;
  return BAN_LIFT_CODES.has(String(report.code || ''));
}

// Kick and ban resolve the target and run guard before apply. apply is what
// drops the connection. The forwarded command names the link id and sets
// checkTargetRank false so the worker does not repeat the lookup. A name is
// never deferred. rememberBan runs only after that guard passes.
export async function runMatchAdminAction({ command, resolveLocal, guard, apply, rememberBan, reportBan, liftBan } = {}) {
  const action = command?.action;
  const punitive = action === 'kick' || action === 'ban';
  let checked = '';
  let next = {
    action: command?.action,
    target: command?.target,
    text: command?.text,
    actor: command?.actor,
    server: command?.server,
    scope: command?.scope,
    reason_id: command?.reason_id,
    reason: command?.reason,
  };
  if (punitive) {
    let found = null;
    try { found = typeof resolveLocal === 'function' ? await resolveLocal(command) : null; }
    catch { return { ok: false, error: UNCHECKED }; }
    if (found?.error) return { ok: false, error: found.error };
    const linkId = String(found?.linkId || '');
    if (!linkId) return { ok: false, error: UNCHECKED };
    let verdict = null;
    try {
      verdict = await guard({
        linkId,
        steamId: found.steamId || '',
        name: found.name || '',
        actorRole: command.actor?.role,
        actorImmunity: command.actor?.immunity,
        action,
      });
    } catch { return { ok: false, error: UNCHECKED }; }
    if (!verdict?.ok) return { ok: false, error: verdict?.error || UNCHECKED };
    checked = linkId.toLowerCase();
    next = { ...next, target: linkId, checkTargetRank: false };
  }
  const data = await apply(next);
  if (!data || data.ok === false) return data || { ok: false, error: 'The match server rejected the admin command.' };
  if (punitive && data.linkId && String(data.linkId).toLowerCase() !== checked) {
    let verdict = null;
    try {
      verdict = await guard({
        linkId: data.linkId,
        actorRole: command.actor?.role,
        actorImmunity: command.actor?.immunity,
        action,
      });
    } catch { verdict = null; }
    if (!verdict?.ok) {
      await liftBan?.(data.linkId);
      return { ok: false, error: verdict?.error || UNCHECKED };
    }
  }
  if (action !== 'ban' || !data.linkId) return data;
  rememberBan?.(data.linkId);
  let reported = null;
  try { reported = typeof reportBan === 'function' ? await reportBan(data) : null; }
  catch { reported = null; }
  if (!reported || reported.ok === true) return data;
  const detail = String(reported.error || '').replace(/[\u0000-\u001f]/g, '').trim();
  const linkId = String(data.linkId).toLowerCase();
  if (banReportLiftsLocal(reported)) {
    await liftBan?.(data.linkId);
    return { ok: false, lifted: true, linkId, error: detail || 'Omerta refused this ban.' };
  }
  const sentence = detail ? (detail.endsWith('.') ? detail : `${detail}.`) : '';
  const name = String(data.name || '').replace(/[\u0000-\u001f]/g, '').trim();
  const lead = `Banned ${name || 'that player'} here for 15 minutes.`;
  const error = sentence
    ? `${lead} ${sentence} Omerta did not record this ban.`
    : `${lead} Omerta did not record this ban.`;
  return { ok: false, localBan: true, linkId, error };
}
