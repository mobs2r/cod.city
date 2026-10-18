// Match-admin dispatch. The web route calls matchAdmin().handle after the
// session cookie is read. A replacement module (groups, bans, panel, audit,
// or a build with no Illicit API) calls installMatchAdmin with its own
// handler. The worker's live effect is matchCommand(); replace that with
// installMatchCommand when the effect itself must change.

import { randomUUID } from 'node:crypto';

export const MATCH_ADMIN_ACTIONS = Object.freeze(['players', 'kick', 'ban', 'end', 'announce']);

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

export function createMatchAdmin({ authorize, apply, audit, now = () => Date.now(), paceMs = 1000 } = {}) {
  if (typeof authorize !== 'function' || typeof apply !== 'function') throw Error('Match admin needs authorize and apply.');
  const pace = new Map();
  const entries = [];
  function record({ actor, action, target, targetLinkId, server, result }) {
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
    if (typeof audit === 'function') Promise.resolve(audit(row)).catch(error => console.error(`Match admin audit failed: ${error?.message || 'rejected'}`));
  }
  return {
    recent() { return entries.map(row => ({ ...row })); },
    async handle(account, input = {}) {
      const actor = account?.linkId ? { linkId: account.linkId, name: account.name || '' } : null;
      const action = input?.action;
      const target = clean(input?.target, 80);
      const server = typeof input?.server === 'string' ? input.server : '';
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
      const result = await apply({
        action, target, text,
        actor: { linkId: account.linkId, name: account.name, role: decision.role || '' },
        server,
      });
      const safe = result && typeof result === 'object' ? result : { ok: false, error: 'The match server rejected the admin command.' };
      note(safe.ok === false ? 'refused' : 'ok', safe.linkId || null);
      const { linkId: _linkId, ...publicResult } = safe;
      return { status: safe.ok === false ? 409 : 200, body: { admin: true, ...publicResult } };
    },
  };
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
