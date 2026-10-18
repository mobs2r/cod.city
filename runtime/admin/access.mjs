import { FLAG, OWNER_LOCKED, PUNITIVE, RANK_IMMUNITY, RANK_ORDER, hasFlag } from './flags.mjs';
import { steamIdOf } from './ids.mjs';

// Every privilege check goes through authorize(). Omerta roles, the root env
// list, and local groups only add grants. Nothing in here deletes a local
// assignment because a remote lookup failed or said no.

function grant(rank, source, server = '*') {
  return { rank, flags: rank === 'moderator' ? 'kmsfely' : rank === 'operator' ? 'aoicylx' : '*', immunity: RANK_IMMUNITY[rank] ?? 0, server_scope: server, source };
}

export function foldGrants(rows, serverName = null) {
  const applicable = serverName == null ? rows : rows.filter(row => {
    const scope = row.server_scope || '*';
    return scope === '*' || scope === serverName;
  });
  if (!applicable.length) return { rank: 'player', immunity: 0, flags: '', servers: [] };
  let rank = 'player';
  let immunity = 0;
  let flags = '';
  const servers = new Set();
  for (const row of applicable) {
    if (RANK_ORDER.indexOf(row.rank) > RANK_ORDER.indexOf(rank)) rank = row.rank;
    immunity = Math.max(immunity, Number(row.immunity) || 0, RANK_IMMUNITY[row.rank] ?? 0);
    const text = String(row.flags || '');
    flags = text === '*' || flags === '*' ? '*' : flags + text;
    servers.add(row.server_scope || '*');
  }
  immunity = Math.max(immunity, RANK_IMMUNITY[rank] ?? 0);
  return { rank, immunity, flags, servers: [...servers] };
}

export function mayActOn(actor, target, action) {
  if (!target || !PUNITIVE.has(action)) return { ok: true };
  if ((target.rank === 'owner' || target.ownerMarker === true) && OWNER_LOCKED.has(action)) return { ok: false, reason: 'Nobody can kick or ban the owner.' };
  if ((target.immunity ?? 0) >= (actor.immunity ?? 0)) return { ok: false, reason: 'That rank is equal or higher.' };
  return { ok: true };
}

// Match-admin kick and ban. The inspected role is the one roles.inspect
// already returned. A failed or skipped lookup refuses. Owner refuses.
// Equal or higher immunity refuses.
export function matchTargetAllowed(actorRole, looked, action = 'kick') {
  if (!looked?.ok || looked.skipped) return { ok: false, error: 'That account could not be checked. The action was refused.' };
  const targetRole = looked.role || 'player';
  const punitive = action === 'ban' ? 'ban' : 'kick';
  const verdict = mayActOn(
    { rank: actorRole || 'player', immunity: RANK_IMMUNITY[actorRole] ?? 0 },
    { rank: targetRole, immunity: RANK_IMMUNITY[targetRole] ?? 0, ownerMarker: targetRole === 'owner' },
    punitive,
  );
  if (!verdict.ok) return { ok: false, error: verdict.reason };
  return { ok: true, role: looked.role };
}

export function createAccess({ store, roles, age, rootIds, adminIds, serverName, mode = 'standalone' }) {
  const illicit = mode === 'illicit';
  async function grantsFor(identity) {
    const local = identity ? await store.membersFor({ accountId: identity.accountId || '', steamId: identity.steamId || '' }) : [];
    const rows = local.map(row => ({ rank: row.rank, flags: row.flags, immunity: row.immunity, server_scope: row.server_scope, source: 'group' }));
    // Illicit admin and owner come only from Omerta. A local group row does not grant them.
    if (illicit) {
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        if (rows[index].rank === 'owner' || rows[index].rank === 'admin') rows.splice(index, 1);
      }
    }
    const steamId = steamIdOf(identity?.steamId);
    const platformVerified = identity?.platformVerified === true;
    // Standalone still grants root from CODCITY_ROOT_ADMIN_IDS. Illicit mode
    // does not: admin comes only from access-role. The owner steamid stays an
    // immunity marker and is applied in describe().
    if (!illicit && steamId && platformVerified && rootIds.has(steamId)) rows.push(grant('owner', 'env'));
    if (!illicit && steamId && adminIds.has(steamId)) rows.push(grant('admin', 'env-admin'));
    // A punitive check already inspected this link. Use that role. Do not
    // look the role up again: a second failure would report "no rank" and
    // the owner check would fail open.
    if (identity?.roleChecked === true) {
      if (identity.checkedRole === 'owner' || identity.checkedRole === 'admin') rows.push(grant(identity.checkedRole, 'omerta'));
    } else if (identity?.accountId && identity.verified !== false) {
      const added = await roles.addition(identity.accountId);
      if (added === 'owner' || added === 'admin') rows.push(grant(added, 'omerta'));
    }
    const visible = rows.filter(row => row.rank !== 'owner' || row.source === 'omerta' || platformVerified);
    return foldGrants(visible, serverName);
  }

  async function describe(identity) {
    const folded = await grantsFor(identity);
    const steamId = steamIdOf(identity?.steamId);
    const ownerMarker = illicit && identity?.platformVerified === true && Boolean(steamId) && rootIds.has(steamId);
    const ageResult = await age.check(identity);
    return {
      accountId: identity?.accountId || '',
      steamId,
      name: identity?.name || 'Player',
      platformVerified: identity?.platformVerified === true,
      ...folded,
      ownerMarker,
      immunity: ownerMarker ? Math.max(folded.immunity, RANK_IMMUNITY.owner) : folded.immunity,
      age: ageResult,
    };
  }

  function onServer(actor, server) {
    if (!actor || actor.rank === 'player') return false;
    return actor.servers.includes('*') || actor.servers.includes(server || serverName);
  }

  async function authorize(actor, { action, target, server, flag }) {
    if (!actor) return { allowed: false, reason: 'Sign in first.' };
    if (actor.age?.enforced && !actor.age.ok) return { allowed: false, reason: 'Age check failed.', code: 'age' };
    const needed = flag || null;
    if (needed && !hasFlag(actor.flags, needed)) return { allowed: false, reason: 'Missing permission.' };
    if (!onServer(actor, server || serverName)) return { allowed: false, reason: 'Not an admin on this server.' };
    if (target) {
      const targetActor = await describe(target);
      const immunity = mayActOn(actor, targetActor, action);
      if (!immunity.ok) return { allowed: false, reason: immunity.reason };
      return { allowed: true, rank: actor.rank, target: targetActor };
    }
    return { allowed: true, rank: actor.rank };
  }

  return { describe, authorize, onServer, FLAG };
}
