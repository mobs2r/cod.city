// Match-admin dispatch. The web route calls matchAdmin().handle after the
// session cookie is read. A replacement module (groups, bans, panel, audit,
// or a build with no Illicit API) calls installMatchAdmin with its own
// handler. The worker's live effect is matchCommand(); replace that with
// installMatchCommand when the effect itself must change.

import { randomUUID } from 'node:crypto';
import { serverNameOf } from './match-servers.mjs';

export const MATCH_ADMIN_ACTIONS = Object.freeze(['players', 'kick', 'ban', 'end', 'announce']);

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

export function createMatchAdmin({ authorize, apply, audit, resolveServer, now = () => Date.now(), paceMs = 1000 } = {}) {
  if (typeof authorize !== 'function' || typeof apply !== 'function') throw Error('Match admin needs authorize and apply.');
  const pace = new Map();
  const entries = [];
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
    async handle(account, input = {}) {
      const actor = account?.linkId ? { linkId: account.linkId, name: account.name || '' } : null;
      const action = input?.action;
      const target = clean(input?.target, 80);
      const requested = typeof input?.server === 'string' ? input.server : '';
      const named = typeof resolveServer === 'function' ? resolveServer(requested) : '';
      const server = serverNameOf(named && typeof named === 'object' ? named.name : named);
      const text = clean(input?.text, 200);
      const note = (result, targetLinkId = null) => record({ actor, action, target: target || text || null, targetLinkId, server, result });
      if (!account?.verified || !account.linkId) { note('denied'); return { status: 401, body: { error: 'Sign in through Omerta Chat first.' } }; }
      const decision = await authorize(account);
      if (!decision?.allowed) { note('denied'); return { status: 403, body: { admin: false, error: decision?.error || 'Admin role required.' } }; }
      const previous = pace.get(account.linkId) ?? 0;
      if (now() - previous < paceMs) { note('refused'); return { status: 429, body: { admin: true, error: 'Wait a moment before another admin command.' } }; }
      pace.set(account.linkId, now());
      if (!MATCH_ADMIN_ACTIONS.includes(action)) { note('refused'); return { status: 400, body: { admin: true, error: 'Unknown admin command.' } }; }
      if ((action === 'kick' || action === 'ban') && !target) { note('refused'); return { status: 400, body: { admin: true, error: `${action} needs a player name or id.` } }; }
      if (action === 'announce' && !text) { note('refused'); return { status: 400, body: { admin: true, error: 'Announcement is empty.' } }; }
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
