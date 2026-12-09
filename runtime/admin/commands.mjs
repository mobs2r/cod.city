import { randomUUID } from 'node:crypto';
import { COMMAND_FLAG, FLAG, hasFlag } from './flags.mjs';
import { banDetail, banReasonId } from './reasons.mjs';
import { steamIdOf } from './ids.mjs';

const HELP = [
  'players',
  'kick <player> [reason]',
  'ban <player> <duration> <reason> [notes]',
  'banall <player> <duration> <reason> [notes]',
  'banid <steamid64|account> <duration> <reason> [notes]',
  'unban <ban id>',
  'mute <player> <duration> [reason]',
  'gag <player> <duration> [reason]',
  'unmute <player>',
  'ungag <player>',
  'slay <player>',
  'slap <player> [damage]',
  'freeze <player>',
  'unfreeze <player>',
  'bring <player>',
  'goto <player>',
  'teleport <player> <x> <y> <z>',
  'noclip',
  'god',
  'spectate <player>',
  'forceteam <player> <a|b|spec>',
  'map <map>',
  'mode <mode>',
  'restart',
  'end',
  'cvar <name> <value>',
  'say <text>',
  'status',
].join('\n');

export const SERVER_CVARS = Object.freeze({
  sv_max_fov: { min: 60, max: 120, fallback: 90 },
  sv_friendlyfire: { min: 0, max: 1, fallback: 0 },
  sv_roundtime: { min: 1, max: 60, fallback: 10 },
  sv_timelimit: { min: 0, max: 120, fallback: 10 },
  sv_scorelimit: { min: 0, max: 500, fallback: 75 },
  sv_chaos: { min: 0, max: 1, fallback: 1 },
  sv_maxplayers: { min: 2, max: 24, fallback: 18 },
  sv_24_7: { min: 0, max: 1, fallback: 0 },
  sv_vote_kick: { min: 0, max: 1, fallback: 1 },
  sv_vote_kick_pct: { min: 50, max: 100, fallback: 60 },
  sv_vote_kick_min: { min: 2, max: 12, fallback: 3 },
  sv_vote_cooldown: { min: 10, max: 300, fallback: 60 },
  sv_mapvote: { min: 0, max: 1, fallback: 1 },
  sv_mapvote_time: { min: 10, max: 45, fallback: 20 },
  sv_rtd: { min: 0, max: 1, fallback: 1 },
  sv_rtd_cooldown: { min: 5, max: 180, fallback: 30 },
  sv_rtd_time: { min: 5, max: 45, fallback: 12 },
  sv_community: { min: 0, max: 1, fallback: 1 },
  sv_cheats: { min: 0, max: 1, fallback: 0 },
  sv_thirdperson: { min: 0, max: 1, fallback: 0 },
});

// Text server settings. Stored in the existing config rows. No secrets.
export const TEXT_CVARS = Object.freeze({
  sv_hostname: { max: 40 },
  sv_community_tags: { max: 64 },
  sv_region: { max: 12 },
  sv_community_directory: { max: 120 },
});

const COMMANDS = new Set(Object.keys(COMMAND_FLAG));
const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
const UNRESOLVED = 'That account could not be resolved to a verified Steam id.';
const UNCHECKED = 'That account could not be checked. The action was refused.';

export function parseDuration(token, now) {
  const text = String(token || '').toLowerCase();
  if (['perm', 'permanent', '0'].includes(text)) return null;
  const match = /^(\d{1,5})(m|h|d|w)$/.exec(text);
  if (!match) return undefined;
  const amount = Number(match[1]) * { m: 60, h: 3600, d: 86400, w: 604800 }[match[2]] * 1000;
  if (amount < 60_000 || amount > 365 * 24 * 3600 * 1000) return undefined;
  return new Date(now + amount).toISOString();
}

export function parseCommand(line) {
  let text = String(line ?? '').replace(/[\u0000-\u001f]/g, '').trim();
  if (text.startsWith('!')) text = text.slice(1).trim();
  if (!text) return null;
  const parts = text.split(/\s+/);
  const name = parts[0].toLowerCase();
  if (!COMMANDS.has(name) && name !== 'adminhelp') return null;
  return { name, args: parts.slice(1), rest: parts.slice(1).join(' ') };
}

function coords(args) {
  if (args.length !== 3) return null;
  const position = args.map(Number);
  if (position.some(n => !Number.isFinite(n) || Math.abs(n) > 100000)) return null;
  return position;
}

function storeDown(error) {
  return error?.code === 'admin_store_not_configured';
}

function storedFailure(error) {
  if (!storeDown(error)) throw error;
  return { ok: false, status: 503, error: 'admin_store_not_configured', text: 'Admin storage is not configured.' };
}

export function createCommands({ access, bans, live, store, audit, roles, serverName, getMatchAdmin, resolveAccount, mode = 'standalone', now = Date.now }) {
  const illicit = mode === 'illicit';
  async function cvarMap() {
    const rows = await store.configRows(serverName);
    const values = Object.fromEntries(Object.entries(SERVER_CVARS).map(([key, def]) => [key, def.fallback]));
    for (const row of rows) if (row.key in values) values[row.key] = Number(row.value);
    return values;
  }

  async function writeAudit(actor, action, target, reason, detail, ok) {
    const row = {
      id: randomUUID(), actor_id: actor?.steamId || actor?.accountId || '', actor_name: actor?.name || '',
      action, target: target || '', reason: reason || '', server_name: serverName, detail: clean(detail, 400),
      ok, created_at: new Date(now()).toISOString(),
    };
    try { await store.addAudit(row); }
    catch (error) { if (!storeDown(error)) throw error; }
    await audit?.(row);
    return row;
  }

  async function confirmTarget(target) {
    let next = target || {};
    const known = next.platformVerified === true && steamIdOf(next.steamId);
    if (!known) {
      if (typeof resolveAccount !== 'function') return { ok: false, text: UNRESOLVED };
      let resolved;
      try { resolved = await resolveAccount(next, { strict: true }); }
      catch { return { ok: false, text: UNRESOLVED }; }
      if (!resolved || resolved.error || resolved.platformVerified !== true || !steamIdOf(resolved.steamId)) return { ok: false, text: UNRESOLVED };
      next = { ...next, ...resolved, name: next.name || resolved.name };
    }
    // The PastPort uuid is a licence label. It is never the role target.
    // A live player with no link is still checked for the owner marker.
    // banid's strict resolve refuses a SteamID that never produced a link id.
    const link = LINK_ID.test(String(next.accountId || '')) ? String(next.accountId) : '';
    if (link && typeof roles?.inspect === 'function') {
      const looked = await roles.inspect(link);
      if (!looked?.ok) return { ok: false, text: UNCHECKED };
      if (!looked.skipped) next = { ...next, accountId: link, roleChecked: true, checkedRole: looked.role || null };
    }
    return { ok: true, target: next };
  }

  async function punish(actor, action, token, apply) {
    const found = live.find(token);
    if (found.error) return { ok: false, text: found.error };
    const checked = await confirmTarget(live.identityOf(found.player));
    if (!checked.ok) return checked;
    const decision = await access.authorize(actor, { action, target: checked.target, server: serverName, flag: COMMAND_FLAG[action] });
    if (!decision.allowed) return { ok: false, text: decision.reason, audit: true };
    return apply(found.player, decision);
  }

  async function issueBan(actor, { token, durationToken, reasonToken, notes, scope, offlineId = false }) {
    const reason = banReasonId(reasonToken);
    const detail = banDetail(notes);
    if (!reason) return { ok: false, text: 'Unknown ban reason. See docs/ban-reasons.md.' };
    const expiresAt = parseDuration(durationToken, now());
    if (expiresAt === undefined) return { ok: false, reasonId: reason, detailText: detail, text: 'Duration is perm, or a number with m, h, d, or w.' };
    const action = scope === 'global' ? 'banall' : 'ban';
    let target = { accountId: '', steamId: '', name: token, platformVerified: false };
    if (offlineId) {
      const steamId = steamIdOf(token);
      const accountId = steamId ? '' : clean(token, 80);
      if (!steamId && !accountId) return { ok: false, text: UNRESOLVED };
      let resolved;
      try {
        resolved = typeof resolveAccount === 'function'
          ? await resolveAccount({ steamId, accountId, linkId: accountId, name: token, verified: true }, { strict: true })
          : null;
      } catch { return { ok: false, text: UNRESOLVED }; }
      if (resolved?.unchecked) return { ok: false, text: UNCHECKED };
      const id = steamIdOf(resolved?.steamId);
      if (!resolved || resolved.error || !id || resolved.platformVerified !== true) return { ok: false, text: UNRESOLVED };
      const resolvedLink = LINK_ID.test(String(resolved.accountId || '')) ? resolved.accountId : '';
      if (illicit && !resolvedLink) return { ok: false, text: UNCHECKED };
      target = { steamId: id, accountId: resolvedLink || resolved.accountId || accountId || id, name: token, platformVerified: true };
    } else {
      const found = live.find(token);
      if (found.error) return { ok: false, text: found.error };
      const identity = live.identityOf(found.player);
      target = { ...identity, name: found.player.name, player: found.player };
    }
    const checked = await confirmTarget(target);
    if (!checked.ok) return { ...checked, reasonId: reason, detailText: detail };
    target = { ...target, ...checked.target, player: target.player, name: target.name };
    const decision = await access.authorize(actor, { action, target, server: serverName, flag: FLAG.ban });
    if (!decision.allowed) return { ok: false, reasonId: reason, detailText: detail, text: decision.reason };
    if (scope === 'global' && actor?.rank !== 'owner') return { ok: false, reasonId: reason, detailText: detail, text: 'Only the owner can ban every server.' };
    let row;
    try {
      row = await bans.create({ ...target, playerName: target.name, scope: scope === 'global' ? 'global' : 'server', reason, notes: detail, expiresAt, actorId: actor.steamId || actor.accountId });
    } catch (error) { return { ...storedFailure(error), reasonId: reason, detailText: detail }; }
    let report = null;
    if (typeof bans.reportBan === 'function') report = await bans.reportBan(row, actor);
    if (target.player) live.drop(target.player, scope === 'global' ? 'You are banned from all servers.' : 'You are banned from this server.');
    const forwarded = await forward(action === 'banall' ? 'ban' : action, target.name, actor);
    const text = `${scope === 'global' ? 'Banned from all servers' : 'Banned'}: ${target.name} (${reason}).`;
    return { ok: true, reasonId: reason, detailText: detail, text: report?.featureOff ? `${text} Omerta did not accept the report. The local ban stands.` : text, detail: forwarded?.text || '' };
  }

  async function forward(action, target, actor, text = '') {
    const apply = getMatchAdmin?.();
    if (typeof apply !== 'function') return null;
    try { return await apply({ action, target, text, actor: { linkId: actor.accountId, name: actor.name, role: actor.rank } }); }
    catch { return null; }
  }

  async function execute(actor, input) {
    const parsed = parseCommand(input?.line || input?.command || '');
    if (!parsed) return { ok: false, status: 400, text: 'Unknown admin command. Type adminhelp.' };
    const { name, args } = parsed;
    const flag = COMMAND_FLAG[name] || FLAG.players;
    if (name !== 'adminhelp') {
      const gate = await access.authorize(actor, { action: name, server: serverName, flag });
      if (!gate.allowed) {
        await writeAudit(actor, name, args[0] || '', '', gate.reason, false);
        return { ok: false, status: gate.code === 'age' ? 403 : 403, text: gate.reason };
      }
    }

    if (name === 'adminhelp' || name === 'status') {
      const cvars = await cvarMap();
      const lines = name === 'adminhelp' ? HELP : `server ${serverName}\n${live.list().length} players\n` + Object.entries(cvars).map(([key, value]) => `${key} ${value}`).join('\n');
      return { ok: true, status: 200, text: lines };
    }
    if (name === 'players') {
      const rows = live.list();
      const forwarded = await forward('players', '', actor);
      const fromMatch = Array.isArray(forwarded?.players) ? forwarded.players.map(player => `${player.id}  ${player.name}`).join('\n') : '';
      const local = rows.length ? rows.map(player => `${player.id}  ${player.name}  ${player.steamId || player.accountId || '-'}`).join('\n') : '';
      return { ok: true, status: 200, text: [local, fromMatch].filter(Boolean).join('\n') || 'No players on this server.', players: rows };
    }
    if (name === 'say' || name === 'announce') {
      const text = clean(parsed.rest, 200);
      if (!text) return { ok: false, status: 400, text: 'Announcement is empty.' };
      live.announce(text);
      await forward('say', '', actor, text);
      await writeAudit(actor, 'say', '', '', text, true);
      return { ok: true, status: 200, text };
    }
    if (name === 'kick') {
      const reason = clean(args.slice(1).join(' '), 120) || 'Kicked by an admin.';
      const result = await punish(actor, 'kick', args[0], player => {
        live.drop(player, reason);
        return { ok: true, text: `Kicked ${player.name}.` };
      });
      if (result.ok) await forward('kick', args[0], actor);
      await writeAudit(actor, 'kick', args[0] || '', reason, result.text, result.ok);
      return { ...result, status: result.status || (result.ok ? 200 : 409) };
    }
    if (name === 'ban' || name === 'banall') {
      const result = await issueBan(actor, { token: args[0], durationToken: args[1], reasonToken: args[2], notes: args.slice(3).join(' '), scope: name === 'banall' ? 'global' : 'server' });
      await writeAudit(actor, name, args[0] || '', result.reasonId || '', result.detailText || '', result.ok);
      return { ...result, status: result.status || (result.ok ? 200 : 409) };
    }
    if (name === 'banid') {
      const result = await issueBan(actor, { token: args[0], durationToken: args[1], reasonToken: args[2], notes: args.slice(3).join(' '), scope: 'global', offlineId: true });
      await writeAudit(actor, 'banid', args[0] || '', result.reasonId || '', result.detailText || '', result.ok);
      return { ...result, status: result.status || (result.ok ? 200 : 409) };
    }
    if (name === 'unban') {
      let row;
      try { row = await bans.lift(clean(args[0], 80), actor.steamId || actor.accountId); }
      catch (error) { return storedFailure(error); }
      const text = row ? `Unbanned ${row.player_name || row.steamid64 || row.account_id}.` : 'No active ban with that id.';
      await writeAudit(actor, 'unban', args[0] || '', '', text, Boolean(row));
      return { ok: Boolean(row), status: row ? 200 : 404, text };
    }
    if (name === 'mute' || name === 'gag') {
      const expiresAt = parseDuration(args[1] || '30m', now());
      if (expiresAt === undefined) return { ok: false, status: 400, text: 'Duration is perm, or a number with m, h, d, or w.' };
      const reason = banReasonId(args[2] || 'harassment') || 'harassment';
      const result = await punish(actor, name, args[0], async player => {
        try {
          await bans.create({ accountId: player.accountId, steamId: player.steamId, playerName: player.name, scope: 'comms', reason, notes: name, expiresAt, actorId: actor.steamId || actor.accountId });
        } catch (error) { return storedFailure(error); }
        live.effect(player, { effect: name === 'mute' ? 'mute' : 'gag' });
        return { ok: true, text: `${name === 'mute' ? 'Muted' : 'Gagged'} ${player.name}.` };
      });
      await writeAudit(actor, name, args[0] || '', reason, result.text, result.ok);
      return { ...result, status: result.status || (result.ok ? 200 : 409) };
    }
    if (name === 'unmute' || name === 'ungag') {
      const result = await punish(actor, name, args[0], player => {
        live.effect(player, { effect: name === 'unmute' ? 'unmute' : 'ungag' });
        return { ok: true, text: `Cleared ${name.slice(2)} on ${player.name}.` };
      });
      await writeAudit(actor, name, args[0] || '', '', result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'slay' || name === 'freeze' || name === 'unfreeze') {
      const result = await punish(actor, name, args[0], player => {
        live.effect(player, { effect: name });
        return { ok: true, text: `${name} ${player.name}.` };
      });
      await writeAudit(actor, name, args[0] || '', '', result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'slap') {
      const damage = args[1] == null ? 5 : Number(args[1]);
      if (!Number.isInteger(damage) || damage < 1 || damage > 100) return { ok: false, status: 400, text: 'Slap damage is 1–100.' };
      const result = await punish(actor, 'slap', args[0], player => {
        live.effect(player, { effect: 'slap', damage });
        return { ok: true, text: `Slapped ${player.name} for ${damage}.` };
      });
      await writeAudit(actor, 'slap', args[0] || '', '', result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'bring' || name === 'goto') {
      const actorPlayer = live.find(actor.steamId || actor.accountId || actor.name);
      const result = await punish(actor, name === 'bring' ? 'bring' : 'goto', args[0], player => {
        if (name === 'bring') {
          const position = input?.position || actorPlayer.player?.position;
          if (!position) return { ok: false, text: 'Your client has not reported a position yet.' };
          live.effect(player, { effect: 'teleport', position });
          return { ok: true, text: `Brought ${player.name}.` };
        }
        const position = player.position || input?.position;
        if (!position) return { ok: false, text: 'That player has not reported a position.' };
        if (actorPlayer.player) live.effect(actorPlayer.player, { effect: 'teleport', position });
        return { ok: true, text: `Moved to ${player.name}.` };
      });
      await writeAudit(actor, name, args[0] || '', '', result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'teleport') {
      const position = coords(args.slice(1));
      if (!position) return { ok: false, status: 400, text: 'teleport <player> <x> <y> <z>' };
      const result = await punish(actor, 'teleport', args[0], player => {
        live.effect(player, { effect: 'teleport', position });
        return { ok: true, text: `Teleported ${player.name}.` };
      });
      await writeAudit(actor, 'teleport', args[0] || '', '', result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'noclip' || name === 'god') {
      const self = live.find(actor.steamId || actor.accountId || actor.name);
      if (self.error) return { ok: false, status: 409, text: 'Join the server before using ' + name + '.' };
      const enabled = args[0] === '0' || args[0] === 'off' ? false : self.player[name] !== true;
      live.effect(self.player, { effect: name, enabled });
      const text = `${name} ${enabled ? 'on' : 'off'}.`;
      await writeAudit(actor, name, self.player.id, '', text, true);
      return { ok: true, status: 200, text };
    }
    if (name === 'spectate') {
      const result = await punish(actor, 'spectate', args[0], player => {
        const self = live.find(actor.steamId || actor.accountId || actor.name);
        if (self.player) live.effect(self.player, { effect: 'spectate', targetId: player.id });
        return { ok: true, text: `Spectating ${player.name}.` };
      });
      await writeAudit(actor, 'spectate', args[0] || '', '', result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'forceteam') {
      const team = String(args[1] || '').toLowerCase();
      if (!['a', 'b', 'spec'].includes(team)) return { ok: false, status: 400, text: 'forceteam <player> <a|b|spec>' };
      const result = await punish(actor, 'forceteam', args[0], player => {
        live.effect(player, { effect: 'team', team });
        return { ok: true, text: `Moved ${player.name} to team ${team}.` };
      });
      await writeAudit(actor, 'forceteam', args[0] || '', team, result.text, result.ok);
      return { ...result, status: result.ok ? 200 : 409 };
    }
    if (name === 'map' || name === 'mode') {
      const value = clean(args[0], 64);
      if (!/^[a-z0-9_]{1,64}$/i.test(value)) return { ok: false, status: 400, text: `${name} needs a map or mode id.` };
      const key = name === 'map' ? 'sv_map' : 'sv_mode';
      try { await store.setConfig(serverName, key, value); }
      catch (error) { return storedFailure(error); }
      live.broadcast({ type: 'admin_effect', effect: name, value });
      await writeAudit(actor, name, value, '', `${key} ${value}`, true);
      return { ok: true, status: 200, text: `${key} ${value}` };
    }
    if (name === 'cvar') {
      const key = String(args[0] || '');
      if (key in TEXT_CVARS) {
        const spec = TEXT_CVARS[key];
        const value = clean(args.slice(1).join(' '), spec.max);
        if (key === 'sv_community_directory' && value) {
          try {
            const url = new URL(value);
            if (url.protocol !== 'https:' || url.username || url.password) return { ok: false, status: 400, text: 'sv_community_directory is an https origin.' };
          } catch { return { ok: false, status: 400, text: 'sv_community_directory is an https origin.' }; }
        }
        if (key === 'sv_region' && value && !/^[a-z0-9-]{1,12}$/i.test(value)) return { ok: false, status: 400, text: 'sv_region is a short name such as na, eu, or apac.' };
        try { await store.setConfig(serverName, key, value); }
        catch (error) { return storedFailure(error); }
        await writeAudit(actor, 'cvar', key, '', `${key} ${value}`, true);
        return { ok: true, status: 200, text: `${key} ${value}` };
      }
      const def = SERVER_CVARS[key];
      const value = Number(args[1]);
      if (!def || !Number.isInteger(value) || value < def.min || value > def.max) return { ok: false, status: 400, text: `cvar is one of ${[...Object.keys(SERVER_CVARS), ...Object.keys(TEXT_CVARS)].join(', ')}.` };
      try { await store.setConfig(serverName, key, String(value)); }
      catch (error) { return storedFailure(error); }
      live.broadcast({ type: 'admin_effect', effect: 'cvar', key, value });
      await writeAudit(actor, 'cvar', key, '', `${key} ${value}`, true);
      return { ok: true, status: 200, text: `${key} ${value}` };
    }
    if (name === 'restart' || name === 'end') {
      live.announce(name === 'end' ? 'An admin ended this match.' : 'An admin restarted this match.');
      await forward('end', '', actor);
      const players = live.list();
      for (const row of players) {
        const found = live.find(row.id);
        if (found.player) live.drop(found.player, name === 'end' ? 'An admin ended this match.' : 'An admin restarted this match.');
      }
      await writeAudit(actor, name, '', '', name, true);
      return { ok: true, status: 200, text: name === 'end' ? 'Match ended.' : 'Match restarted.' };
    }
    return { ok: false, status: 400, text: 'Unknown admin command.' };
  }

  return { execute, cvarMap, parseCommand };
}

export function isStaffCommand(line) {
  return Boolean(parseCommand(line));
}
