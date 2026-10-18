// Match-admin dispatch. The web route calls matchAdmin().handle after the
// session cookie is read. A replacement module (groups, bans, panel, audit,
// or a build with no Illicit API) calls installMatchAdmin with its own
// handler. The worker's live effect is matchCommand(); replace that with
// installMatchCommand when the effect itself must change.

export const MATCH_ADMIN_ACTIONS = Object.freeze(['players', 'kick', 'ban', 'end', 'announce']);

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

export function createMatchAdmin({ authorize, apply, now = () => Date.now(), paceMs = 1000 } = {}) {
  if (typeof authorize !== 'function' || typeof apply !== 'function') throw Error('Match admin needs authorize and apply.');
  const pace = new Map();
  return {
    async handle(account, input = {}) {
      if (!account?.verified || !account.linkId) return { status: 401, body: { error: 'Sign in through Omerta Chat first.' } };
      const decision = await authorize(account);
      if (!decision?.allowed) return { status: 403, body: { admin: false, error: decision?.error || 'Admin role required.' } };
      const previous = pace.get(account.linkId) ?? 0;
      if (now() - previous < paceMs) return { status: 429, body: { admin: true, error: 'Wait a moment before another admin command.' } };
      pace.set(account.linkId, now());
      const action = input?.action;
      if (!MATCH_ADMIN_ACTIONS.includes(action)) return { status: 400, body: { admin: true, error: 'Unknown admin command.' } };
      const target = clean(input?.target, 80);
      const text = clean(input?.text, 200);
      if ((action === 'kick' || action === 'ban') && !target) return { status: 400, body: { admin: true, error: `${action} needs a player name or id.` } };
      if (action === 'announce' && !text) return { status: 400, body: { admin: true, error: 'Announcement is empty.' } };
      const result = await apply({
        action, target, text,
        actor: { linkId: account.linkId, name: account.name },
        server: typeof input?.server === 'string' ? input.server : '',
      });
      const safe = result && typeof result === 'object' ? result : { ok: false, error: 'The match server rejected the admin command.' };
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
