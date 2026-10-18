// Objective gametypes for the MP bots (mp-bots.mjs): Domination, Search & Destroy and
// Headquarters on each map's ORIGINAL gametype entities (MapEnts):
//   dom  trigger_radius 'flag_primary' (script_gameobjectname has 'dom'), script_label _a/_b/_c,
//        its radius/height; spawns mp_dom_spawn_{allies,axis}_start, mp_dom_spawn(_flag_a/_c)
//   sd   trigger_use_touch 'bombzone' (script_gameobjectname 'bombzone') _a/_b, script_model
//        'sd_bomb'; spawns mp_sd_spawn_attacker / mp_sd_spawn_defender (no respawn in a round)
//   hq   script_model 'hq_hardpoint' (script_gameobjectname 'hq'); spawns as TDM
// The Wii BO1 gametype scripts are compiled into the executable, so timings and scores are
// BORROWED from the PC BO1 gametype dvar defaults where known, else APPROXIMATED (marked).
export const OBJECTIVE_RULES = Object.freeze({
  dom: { captureTime: 10, tickEvery: 5, scoreLimit: 200, timeLimit: 600, contest: true }, // APPROXIMATED: BO1 dom (flag capture ~10 s, 1 pt per held flag every 5 s, 200)
  sd: { roundTime: 150, plantTime: 5, defuseTime: 5, bombTimer: 45, roundsToWin: 4, switchEvery: 3, pickupRadius: 48, siteRadius: 72 }, // BORROWED: BO1 PC sd dvars (2.5 min, plant 5, defuse 5, bomb 45); APPROXIMATED: 4 rounds to win, sides swap every 3
  hq: { captureTime: 10, destroyTime: 10, lifetime: 60, pointsPerSecond: 1, radius: 128, scoreLimit: 250, timeLimit: 600, setupTime: 5 }, // APPROXIMATED: BO1 Headquarters (capture/destroy 10 s, HQ moves after 60 s, owners do not respawn while it stands)
});

const vec = s => String(s ?? '0 0 0').trim().split(/\s+/).map(Number);
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const spawnOf = e => ({ classname: e.classname, origin: vec(e.origin), angles: e.angles ? vec(e.angles) : [0, 0, 0] });
const of = (ents, cls) => ents.filter(e => e.classname === cls).map(spawnOf);

export function parseObjectives(entities, mode) {
  if (mode === 'dom') {
    const flags = entities.filter(e => e.targetname === 'flag_primary' && /\bdom\b/.test(e.script_gameobjectname ?? '')).map(e => ({ label: (e.script_label ?? '').replace('_', '') || '?', origin: vec(e.origin), radius: Number(e.radius ?? 160), height: Number(e.height ?? 128) })).sort((a, b) => a.label.localeCompare(b.label));
    const respawn = [...of(entities, 'mp_dom_spawn'), ...of(entities, 'mp_dom_spawn_flag_a'), ...of(entities, 'mp_dom_spawn_flag_c')];
    return { mode, flags, spawns: { start: [of(entities, 'mp_dom_spawn_allies_start'), of(entities, 'mp_dom_spawn_axis_start')], respawn } };
  }
  if (mode === 'sd') {
    const sites = entities.filter(e => e.targetname === 'bombzone' && e.script_gameobjectname === 'bombzone' && e.classname === 'trigger_use_touch').map(e => ({ label: (e.script_label ?? '').replace('_', '') || '?', origin: vec(e.origin) })).sort((a, b) => a.label.localeCompare(b.label));
    const bomb = entities.find(e => e.targetname === 'sd_bomb');
    return { mode, sites, bomb: bomb ? vec(bomb.origin) : null, spawns: { attackers: of(entities, 'mp_sd_spawn_attacker'), defenders: of(entities, 'mp_sd_spawn_defender') } };
  }
  if (mode === 'hq') {
    const points = entities.filter(e => e.targetname === 'hq_hardpoint').map(e => ({ origin: vec(e.origin) }));
    return { mode, points, spawns: { start: [of(entities, 'mp_tdm_spawn_allies_start'), of(entities, 'mp_tdm_spawn_axis_start')], respawn: of(entities, 'mp_tdm_spawn') } };
  }
  throw new Error(`No objective mode ${mode}.`);
}

// ctx: { time(), random(), emit(e, p), combatants() [{id, team, position, downed, botId?}], bots() (live bot objects),
//        addScore(team, n), endMatch(winner), resetRound() (everyone back to a spawn, alive) }
export function createObjective(mode, entities, ctx, overrides = {}) {
  const data = parseObjectives(entities, mode), R = { ...OBJECTIVE_RULES[mode], ...overrides };
  const teams = ['allies', 'axis'], other = t => t === 'allies' ? 'axis' : 'allies';
  const inside = (p, o, r, h = 128) => d2(p, o) <= r && Math.abs(p[2] - o[2]) <= h;
  const live = () => ctx.combatants().filter(c => !c.downed);
  const events = [];
  const event = (type, extra = {}) => { const e = { t: Math.round(ctx.time() * 10) / 10, type, ...extra }; events.push(e); if (events.length > 200) events.shift(); ctx.emit('mp_objective', e); };
  const pick = (list, i) => list[((i % list.length) + list.length) % list.length];

  // ---------------------------------------------------------------- dom
  if (mode === 'dom') {
    if (data.flags.length < 2) throw new Error('Original domination flags are absent.');
    const flags = data.flags.map(f => ({ ...f, owner: null, capturing: null, progress: 0 }));
    let tickAt = R.tickEvery;
    return {
      mode, rules: R, data, events,
      spawns(team, first) { if (first) return data.spawns.start[team === 'allies' ? 0 : 1]; return data.spawns.respawn; },
      canRespawn: () => true,
      step(dt) {
        const people = live();
        for (const f of flags) {
          const on = people.filter(c => inside(c.position, f.origin, f.radius, f.height)), n = { allies: 0, axis: 0 }; for (const c of on) n[c.team] = (n[c.team] ?? 0) + 1;
          const team = n.allies && !n.axis ? 'allies' : n.axis && !n.allies ? 'axis' : null;
          if (!team || team === f.owner) { if (!n.allies && !n.axis) { f.progress = Math.max(0, f.progress - dt / R.captureTime); if (!f.progress) f.capturing = null; } continue; } // contested or held: frozen
          if (f.capturing !== team) { f.capturing = team; f.progress = 0; event('dom_capturing', { flag: f.label, team }); }
          f.progress += dt * Math.min(3, n[team]) / R.captureTime; // APPROXIMATED: more capturers capture faster (up to 3)
          if (f.progress >= 1) { const was = f.owner; f.owner = team; f.progress = 0; f.capturing = null; event('dom_captured', { flag: f.label, team, from: was }); }
        }
        if (ctx.time() >= tickAt) { tickAt += R.tickEvery; for (const t of teams) { const held = flags.filter(f => f.owner === t).length; if (held) ctx.addScore(t, held); } }
      },
      // Spread a team over A/B/C: bot i of its team takes the i-th flag of the team's preference list
      // (not yet owned first, nearest first); with every flag owned, a third defend each.
      // The choice sticks for 8 s (or until that flag is taken): two flags at about the same distance
      // must not swap the goal every tick.
      goalFor(b, index) {
        const now = ctx.time(), held = b.domFlag && flags.find(f => f.label === b.domFlag);
        const valid = held && (b.domDefend ? held.owner === b.team : held.owner !== b.team);
        let f = valid && now < (b.domUntil ?? 0) ? held : null;
        if (!f) {
          const mine = flags.filter(g => g.owner !== b.team).sort((x, y) => d2(x.origin, b.pos) - d2(y.origin, b.pos)), owned = flags.filter(g => g.owner === b.team);
          b.domDefend = !mine.length || (index % 3 === 2 && owned.length > 0);
          f = b.domDefend ? pick(owned.length ? owned : flags, index) : pick(mine, index);
          b.domFlag = f.label; b.domUntil = now + 8;
        }
        const here = inside(b.pos, f.origin, f.radius, f.height);
        return { origin: f.origin, radius: Math.min(f.radius, 120), hold: here, key: 'flag_' + f.label };
      },
      get state() { return { flags: flags.map(f => ({ label: f.label, owner: f.owner, capturing: f.capturing, progress: Math.round(f.progress * 100) / 100 })) }; },
    };
  }

  // ----------------------------------------------------------------- sd
  if (mode === 'sd') {
    if (!data.sites.length || !data.bomb) throw new Error('Original S&D bomb sites / bomb are absent.');
    let round = 1, attackers = 'allies', roundStart = 0, bomb, roundWins = { allies: 0, axis: 0 }, over = false, betweenUntil = 0;
    const startRound = () => {
      roundStart = ctx.time(); over = false;
      bomb = { carrier: null, at: data.bomb.slice(), planted: null, plantProgress: 0, defuseProgress: 0, site: null, target: pick(data.sites, Math.floor(ctx.random() * data.sites.length)) };
      event('sd_round_start', { round, attackers });
    };
    startRound();
    const endRound = (winner, why) => {
      if (over) return; over = true; roundWins[winner]++; ctx.addScore(winner, 1); event('sd_round_end', { round, winner, why });
      if (roundWins[winner] >= R.roundsToWin) { ctx.endMatch(winner); return; }
      betweenUntil = ctx.time() + 3;
    };
    return {
      mode, rules: R, data, events,
      spawns(team) { return team === attackers ? data.spawns.attackers : data.spawns.defenders; },
      canRespawn: () => false, // eliminated players wait for the next round
      step(dt) {
        const now = ctx.time();
        if (over) { if (now >= betweenUntil) { round++; if ((round - 1) % R.switchEvery === 0) attackers = other(attackers); ctx.resetRound(); startRound(); } return; }
        const people = live(), att = people.filter(c => c.team === attackers), def = people.filter(c => c.team !== attackers);
        // eliminations (a planted bomb still has to be defused)
        if (!def.length) return endRound(attackers, 'eliminated');
        if (!att.length && !bomb.planted) return endRound(other(attackers), 'eliminated');
        if (!bomb.planted && now - roundStart >= R.roundTime) return endRound(other(attackers), 'time');
        // the bomb: carried / dropped / picked up by the nearest attacker over it
        if (bomb.carrier && !att.some(c => c.id === bomb.carrier)) { const c = ctx.lastPosition?.(bomb.carrier); bomb.at = c ?? bomb.at; event('sd_bomb_dropped', { by: bomb.carrier }); bomb.carrier = null; }
        if (!bomb.carrier && !bomb.planted) { const c = att.find(x => inside(x.position, bomb.at, R.pickupRadius, 64)); if (c) { bomb.carrier = c.id; event('sd_bomb_taken', { by: c.id }); } }
        if (bomb.carrier) { const c = att.find(x => x.id === bomb.carrier); bomb.at = c.position.slice(); const site = data.sites.find(s => inside(c.position, s.origin, R.siteRadius, 96));
          if (site) { bomb.plantProgress += dt / R.plantTime; if (bomb.plantProgress >= 1) { bomb.planted = now; bomb.site = site; bomb.at = site.origin.slice(); bomb.carrier = null; event('sd_planted', { site: site.label, by: c.id }); } } else bomb.plantProgress = 0; }
        if (bomb.planted) {
          if (now - bomb.planted >= R.bombTimer) { event('sd_detonated', { site: bomb.site.label }); return endRound(attackers, 'detonated'); }
          const defuser = def.find(x => inside(x.position, bomb.site.origin, R.siteRadius, 96));
          if (defuser) { bomb.defuseProgress += dt / R.defuseTime; if (bomb.defuseProgress >= 1) { event('sd_defused', { site: bomb.site.label, by: defuser.id }); return endRound(other(attackers), 'defused'); } } else bomb.defuseProgress = 0;
        }
      },
      goalFor(b, index) {
        if (over) return null;
        if (b.team === attackers) {
          if (bomb.planted) return { origin: bomb.site.origin, radius: 260, hold: d2(b.pos, bomb.site.origin) < 300, key: 'guard' }; // guard the planted bomb
          if (bomb.carrier === 'bot' + b.id) return { origin: bomb.target.origin, radius: 24, hold: inside(b.pos, bomb.target.origin, R.siteRadius, 96), key: 'plant' };
          if (!bomb.carrier) {
            // One attacker keeps the pickup. Swapping the nearest bot every tick makes
            // two paths that cross the bomb walk back and forth and never pick it up.
            const near = ctx.bots().filter(o => o.team === attackers && o.state !== 'dead').sort((x, y) => d2(x.pos, bomb.at) - d2(y.pos, bomb.at));
            const lead = near[0];
            const held = near.find(o => o.id === bomb.seeker);
            const runner = held && lead && d2(held.pos, bomb.at) <= d2(lead.pos, bomb.at) + 64 ? held : lead;
            bomb.seeker = runner?.id ?? null;
            if (runner === b) return { origin: bomb.at, radius: 8, hold: false, key: 'bomb' };
          }
          return { origin: bomb.target.origin, radius: 300, hold: false, key: 'escort' };
        }
        if (bomb.planted) return { origin: bomb.site.origin, radius: 24, hold: inside(b.pos, bomb.site.origin, R.siteRadius, 96), key: 'defuse' };
        const site = pick(data.sites, index); return { origin: site.origin, radius: 320, hold: d2(b.pos, site.origin) < 360, key: 'defend_' + site.label };
      },
      get state() { return { round, attackers, roundWins: { ...roundWins }, bomb: { carrier: bomb.carrier, planted: !!bomb.planted, site: bomb.site?.label ?? null, target: bomb.target.label, plant: Math.round(bomb.plantProgress * 100) / 100, defuse: Math.round(bomb.defuseProgress * 100) / 100 }, over }; },
    };
  }

  // ----------------------------------------------------------------- hq
  if (data.points.length < 2) throw new Error('Original HQ points are absent.');
  let hqIndex = -1, hq = null, scoreAcc = 0;
  const nextHq = () => {
    let i; do { i = Math.floor(ctx.random() * data.points.length); } while (i === hqIndex && data.points.length > 1);
    hqIndex = i; hq = { origin: data.points[i].origin, owner: null, progress: 0, capturing: null, activeAt: ctx.time() + R.setupTime, ownedAt: 0 };
    event('hq_spawned', { index: i });
  };
  nextHq();
  return {
    mode, rules: R, data, events,
    spawns(team, first) { if (first) return data.spawns.start[team === 'allies' ? 0 : 1]; return data.spawns.respawn; },
    canRespawn: b => !(hq.owner && hq.owner === b.team), // the holding team does not respawn while its HQ stands
    step(dt) {
      const now = ctx.time(); if (now < hq.activeAt) return;
      const on = live().filter(c => inside(c.position, hq.origin, R.radius, 96)), n = { allies: 0, axis: 0 }; for (const c of on) n[c.team]++;
      if (!hq.owner) {
        const team = n.allies && !n.axis ? 'allies' : n.axis && !n.allies ? 'axis' : null;
        if (team) { if (hq.capturing !== team) { hq.capturing = team; hq.progress = 0; } hq.progress += dt / R.captureTime; if (hq.progress >= 1) { hq.owner = team; hq.ownedAt = now; hq.progress = 0; event('hq_captured', { team }); } }
        else if (!n.allies && !n.axis) hq.progress = Math.max(0, hq.progress - dt / R.captureTime);
        if (now - hq.activeAt > R.lifetime) { event('hq_expired', {}); nextHq(); }
        return;
      }
      scoreAcc += dt * R.pointsPerSecond; while (scoreAcc >= 1) { scoreAcc -= 1; ctx.addScore(hq.owner, 1); }
      const enemy = other(hq.owner);
      if (n[enemy] && !n[hq.owner]) { hq.progress += dt / R.destroyTime; if (hq.progress >= 1) { event('hq_destroyed', { by: enemy, owner: hq.owner }); ctx.releaseRespawns?.(); nextHq(); return; } } else hq.progress = 0;
      if (now - hq.ownedAt > R.lifetime) { event('hq_expired', { owner: hq.owner }); ctx.releaseRespawns?.(); nextHq(); }
    },
    goalFor(b, index) {
      const here = inside(b.pos, hq.origin, R.radius - 24, 96);
      if (hq.owner === b.team) return { origin: hq.origin, radius: 360, hold: d2(b.pos, hq.origin) < 400, key: 'hq_defend' };
      return { origin: hq.origin, radius: R.radius - 32, hold: here, key: 'hq_take' };
    },
    get state() { return { hq: hqIndex, owner: hq.owner, capturing: hq.capturing, progress: Math.round(hq.progress * 100) / 100, active: ctx.time() >= hq.activeAt }; },
  };
}
