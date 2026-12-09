// Casual lobby rules: map votes, kick votes, roll-the-dice, and a bigger cap.
// Ranked and skill are not inputs. Levels stay on the profile for display.

import { rtdEffect, rollRtdEffect } from '../web/game/casual-effects.mjs';

const REGION = /^[a-z0-9-]{1,12}$/;
const MAP_ID = /^[a-z0-9_]{1,32}$/;

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

export function casualRegion(value) {
  const region = text(value, 12).toLowerCase();
  return REGION.test(region) ? region : '';
}

export function createCasualChaos({ now, random = Math.random, readyMaps = () => [], immune = () => false, maxPlayers = null } = {}) {
  const rules = {
    chaos: 1,
    maxPlayers: Number.isInteger(maxPlayers) ? Math.min(24, Math.max(2, maxPlayers)) : null,
    always: 0,
    map: '',
    mode: '',
    voteKick: 1,
    voteKickPct: 60,
    voteKickMin: 3,
    voteCooldown: 60,
    mapvote: 1,
    mapvoteTime: 20,
    rtd: 1,
    rtdCooldown: 30,
    rtdTime: 12,
    community: 1,
    directory: '',
    tags: '',
    region: '',
    cheats: 0,
    thirdPerson: 0,
    title: '',
  };
  let generation = 1;

  function humans(lobby) {
    return (lobby?.members ?? []).filter(member => !member.bot);
  }

  function cap(playlist) {
    if (!playlist) return 0;
    if (playlist.coop || playlist.director || rules.chaos !== 1 || rules.maxPlayers == null) return playlist.max;
    return Math.min(24, Math.max(playlist.min, rules.maxPlayers));
  }

  function lockedMap() {
    if (rules.always !== 1 || !MAP_ID.test(rules.map)) return null;
    const known = readyMaps().find(map => map.id === rules.map);
    return { id: rules.map, name: known?.name || rules.map };
  }

  function tell(client, message) {
    try { client?.conn?.send?.({ type: 'announce', text: text(message, 180) }); } catch { /* socket already gone */ }
  }

  function publicVote(lobby, viewer) {
    const vote = lobby?.vote;
    if (!vote) return null;
    const seconds = Math.max(0, Math.ceil((vote.ends - now()) / 1000));
    const you = vote.casts.get(viewer.id) ?? null;
    if (vote.kind === 'kick') {
      return {
        kind: 'kick', target: vote.targetName, targetId: vote.targetId, yes: vote.casts.size, need: vote.need,
        seconds, you, status: vote.status, generation: vote.generation,
      };
    }
    return {
      kind: 'map',
      seconds,
      you,
      status: vote.status,
      generation: vote.generation,
      winner: vote.winner ? { id: vote.winner.id, name: vote.winner.name } : null,
      choices: vote.choices.map(choice => ({ id: choice.id, name: choice.name, votes: [...vote.casts.values()].filter(id => id === choice.id).length })),
    };
  }

  function publicRtd(member) {
    if (!member?.rtd || member.rtd.until <= now()) return null;
    return { id: member.rtd.id, name: member.rtd.name, seconds: Math.max(0, Math.ceil((member.rtd.until - now()) / 1000)) };
  }

  function startMapVote(client, lobby) {
    if (!lobby?.matchId && client.phase !== 'starting') return tell(client, 'Map vote starts at the end of a match.');
    if (rules.mapvote !== 1) return tell(client, 'Map vote is off on this server.');
    if (rules.always === 1) return tell(client, 'This server stays on one map.');
    if (lobby.vote?.status === 'open') return tell(client, 'A vote is already open.');
    const maps = [];
    const seen = new Set();
    const push = map => {
      if (!map?.id || seen.has(map.id) || maps.length >= 4) return;
      seen.add(map.id);
      maps.push({ id: map.id, name: text(map.name, 40) || map.id });
    };
    if (lobby.map) push(lobby.map);
    for (const map of readyMaps(lobby.playlist) || []) push(map);
    if (maps.length < 2) return tell(client, 'Only one map is ready, so the lobby stays on it.');
    lobby.vote = {
      kind: 'map', ends: now() + rules.mapvoteTime * 1000, choices: maps, casts: new Map(),
      status: 'open', generation: ++generation, winner: null, targetId: '', targetName: '', need: 1,
    };
  }

  function cast(client, lobby, choice) {
    const vote = lobby?.vote;
    if (!vote || vote.status !== 'open') return tell(client, 'No vote is open.');
    if (vote.casts.has(client.id)) return tell(client, 'You already voted.');
    if (vote.kind === 'kick') {
      if (choice !== 'yes') return tell(client, 'Kick votes are yes.');
      if (client.id === vote.targetId) return tell(client, 'You cannot vote on your own kick.');
      vote.casts.set(client.id, 'yes');
      if (vote.casts.size >= vote.need) vote.ends = now();
      return;
    }
    if (!vote.choices.some(entry => entry.id === choice)) return tell(client, 'That map is not in the vote.');
    vote.casts.set(client.id, choice);
    if (vote.casts.size >= humans(lobby).length) vote.ends = now();
  }

  function startKick(client, lobby, targetId) {
    if (rules.voteKick !== 1) return tell(client, 'Kick votes are off on this server.');
    if (!lobby) return tell(client, 'Join a match before calling a kick vote.');
    if (lobby.vote?.status === 'open') return tell(client, 'A vote is already open.');
    if (client.voteAt && now() - client.voteAt < rules.voteCooldown * 1000) return tell(client, 'Wait before calling another vote.');
    const target = lobby.members.find(member => member.id === targetId && !member.bot);
    if (!target) return tell(client, 'That player is not in this lobby.');
    if (target.id === client.id) return tell(client, 'You cannot kick yourself.');
    let staff = true;
    try { staff = immune(target) === true; } catch { staff = true; }
    if (staff) return tell(client, 'Staff are immune to kick votes.');
    const eligible = humans(lobby).filter(member => member.id !== target.id);
    if (eligible.length < rules.voteKickMin) return tell(client, 'Not enough players for a kick vote.');
    const need = Math.max(rules.voteKickMin, Math.ceil(eligible.length * (rules.voteKickPct / 100)));
    client.voteAt = now();
    lobby.vote = {
      kind: 'kick', ends: now() + 30 * 1000, choices: [], casts: new Map([[client.id, 'yes']]),
      status: 'open', generation: ++generation, winner: null, targetId: target.id, targetName: target.profile?.name || 'player', need,
    };
  }

  function roll(client, lobby, forced) {
    if (!lobby?.matchId) return tell(client, 'Roll the dice during a match.');
    if (rules.rtd !== 1) return tell(client, 'Roll the dice is off on this server.');
    if (client.rtd && client.rtd.until > now()) return tell(client, 'Your roll is still active.');
    if (!forced && client.rtdAt && now() - client.rtdAt < rules.rtdCooldown * 1000) return tell(client, 'Wait before rolling again.');
    if (forced && rules.cheats !== 1 && !immune(client)) return tell(client, 'Forcing a roll needs sv_cheats or an admin.');
    const effect = forced ? rtdEffect(forced) : rollRtdEffect(random);
    if (!effect) return tell(client, 'Unknown roll.');
    client.rtdAt = now();
    client.rtd = { id: effect.id, name: effect.name, until: now() + rules.rtdTime * 1000 };
    tell(client, `Rolled ${effect.name}.`);
  }

  function finish(lobby, callbacks) {
    const vote = lobby.vote;
    if (!vote || vote.status !== 'open') return;
    vote.status = 'passed';
    if (vote.kind === 'kick') {
      const yes = vote.casts.size;
      if (yes >= vote.need) {
        const target = lobby.members.find(member => member.id === vote.targetId);
        if (target && !immune(target)) callbacks.drop(target, 'Vote kick passed.');
        else vote.status = 'failed';
      } else vote.status = 'failed';
      vote.ends = now() + 4000;
      return;
    }
    const tally = new Map(vote.choices.map(choice => [choice.id, 0]));
    for (const choice of vote.casts.values()) tally.set(choice, (tally.get(choice) ?? 0) + 1);
    let winner = vote.choices[0];
    let best = -1;
    let tied = false;
    for (const choice of vote.choices) {
      const count = tally.get(choice.id) ?? 0;
      if (count > best) { best = count; winner = choice; tied = false; }
      else if (count === best) tied = true;
    }
    if (tied || best < 1) winner = vote.choices.find(choice => choice.id === lobby.map?.id) || vote.choices[0];
    vote.winner = winner;
    vote.ends = now() + 4000;
    callbacks.applyMap(lobby, { id: winner.id, name: winner.name });
  }

  return {
    rules,
    cap,
    lockedMap,
    regionOf: message => casualRegion(message?.region),
    normalizePlaylistId(message) {
      let id = text(message?.playlist?.id, 32).toLowerCase();
      if (id.startsWith('ranked_')) id = id.slice(7);
      if (id === 'ranked' || (!id && (message?.ranked === true || message?.playlist?.ranked === true))) id = 'tdm';
      return id;
    },
    pickLobby(lobbies, playlist, client) {
      const open = lobbies.filter(lobby => lobby.playlist?.id === playlist.id && !lobby.matchId && !lobby.test && lobby.members.length < (lobby.max || cap(playlist)));
      const region = client.region || '';
      open.sort((a, b) => {
        const ar = region && a.region === region ? 1 : 0;
        const br = region && b.region === region ? 1 : 0;
        return br - ar || b.members.length - a.members.length || a.id.localeCompare(b.id);
      });
      return open[0] ?? null;
    },
    prepareLobby(lobby, playlist) {
      lobby.max = cap(playlist);
      lobby.region = humans(lobby).find(member => member.region)?.region || rules.region || '';
    },
    decorate(client, lobby, state) {
      const next = state;
      if (lobby?.max) next.max = lobby.max;
      const vote = publicVote(lobby, client);
      if (vote) next.vote = vote;
      const mine = publicRtd(client);
      if (mine) next.rtd = mine;
      if (rules.always === 1) next.alwaysOn = true;
      return next;
    },
    handle(client, lobby, message) {
      const action = text(message?.action, 16).toLowerCase();
      if (message.type === 'rtd' || action === 'rtd') return roll(client, lobby, '');
      if (action === 'rtd_force') return roll(client, lobby, text(message.effect ?? message.choice, 16).toLowerCase());
      if (action === 'end' || action === 'map') return startMapVote(client, lobby);
      if (action === 'kick') return startKick(client, lobby, text(message.target, 40));
      if (action === 'cast' || action === 'yes') return cast(client, lobby, action === 'yes' ? 'yes' : text(message.choice, 40));
      tell(client, 'vote map, vote kick <id>, vote yes, or rtd.');
    },
    tick(lobbies, callbacks) {
      for (const lobby of lobbies) {
        if (lobby.vote?.status === 'open' && now() >= lobby.vote.ends) finish(lobby, callbacks);
        else if (lobby.vote && lobby.vote.status !== 'open' && now() >= lobby.vote.ends) lobby.vote = null;
        for (const member of lobby.members) if (member.rtd && member.rtd.until <= now()) member.rtd = null;
      }
    },
    applyConfig(rows) {
      const bag = new Map((rows || []).map(row => [row.key, String(row.value ?? '')]));
      const flag = (key, field) => { if (!bag.has(key)) return; rules[field] = bag.get(key) === '1' ? 1 : 0; };
      const num = (key, field, min, max) => {
        if (!bag.has(key)) return;
        const value = Number(bag.get(key));
        if (Number.isInteger(value) && value >= min && value <= max) rules[field] = value;
      };
      flag('sv_chaos', 'chaos');
      flag('sv_24_7', 'always');
      flag('sv_vote_kick', 'voteKick');
      flag('sv_mapvote', 'mapvote');
      flag('sv_rtd', 'rtd');
      flag('sv_community', 'community');
      flag('sv_cheats', 'cheats');
      flag('sv_thirdperson', 'thirdPerson');
      num('sv_maxplayers', 'maxPlayers', 2, 24);
      num('sv_vote_kick_pct', 'voteKickPct', 50, 100);
      num('sv_vote_kick_min', 'voteKickMin', 2, 12);
      num('sv_vote_cooldown', 'voteCooldown', 10, 300);
      num('sv_mapvote_time', 'mapvoteTime', 10, 45);
      num('sv_rtd_cooldown', 'rtdCooldown', 5, 180);
      num('sv_rtd_time', 'rtdTime', 5, 45);
      if (bag.has('sv_map') && (bag.get('sv_map') === '' || MAP_ID.test(bag.get('sv_map')))) rules.map = bag.get('sv_map');
      if (bag.has('sv_mode')) rules.mode = text(bag.get('sv_mode'), 24).toLowerCase();
      if (bag.has('sv_region')) rules.region = casualRegion(bag.get('sv_region'));
      if (bag.has('sv_community_tags')) rules.tags = text(bag.get('sv_community_tags'), 64);
      if (bag.has('sv_community_directory')) {
        const value = bag.get('sv_community_directory');
        if (!value) rules.directory = '';
        else {
          try {
            const url = new URL(value);
            rules.directory = url.protocol === 'https:' && !url.username && !url.password ? url.origin : rules.directory;
          } catch { /* keep the previous public directory */ }
        }
      }
      if (bag.has('sv_hostname')) rules.title = text(bag.get('sv_hostname'), 40);
    },
    listing({ name, title, players, official }) {
      const tags = ['casual'];
      if (rules.chaos === 1) tags.push('chaos');
      if (rules.always === 1) tags.push('24/7');
      if (rules.community === 1) tags.push('community');
      if (official) tags.unshift('official');
      for (const tag of rules.tags.split(',')) {
        const clean = text(tag, 16).toLowerCase();
        if (['custom', 'community', 'chaos'].includes(clean) && !tags.includes(clean)) tags.push(clean);
      }
      return {
        name, title: rules.title || title || name, map: rules.map, mapName: lockedMap()?.name || rules.map,
        mode: rules.mode || 'tdm', players, maxPlayers: rules.maxPlayers || 18, tags, region: rules.region,
        password: false,
      };
    },
  };
}
