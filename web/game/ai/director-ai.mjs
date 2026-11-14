// DiRECTOR AI (mode 'director'): mostly Survival mechanics, with the director
// player placing zombies, infantry tiers, dogs, juggernauts and traps. The
// host runs this module; director requests arrive over the in-match relay
// (MATCHMAKING.md "DiRECTOR placement channel") or from a same-machine UI,
// are validated by director-core.mjs (role, cost, cooldown, limit, placement
// on the nav graph) and applied to the survival AI (infantry, dogs,
// juggernauts; world.infantry when the game provides it) or, on Kino, to the
// zombies AI (zombies, quads, hellhounds).
import { createDirectorCore, DIRECTOR_RULES, TRAPS, directorKindFor, CHANNEL_REASON } from './director-core.mjs';
import { createAI as createSurvivalAI, loadSurvivalData } from './survival-ai.mjs';
import { createAI as createZombiesAI, loadAIData as loadZombieData } from './zombies-ai.mjs';
import { createPropMeshes } from './prop-mesh.mjs';
import { createDirectorCampaign, directorSectors, DIRECTOR_CAMPAIGN } from '../director-campaign.mjs';
import { directorCommand } from '../director-protocol.mjs';
import { portableZombieData } from '../director-actors.mjs';

// Relay kinds (injected so a rename on the channel is a config change).
export const DIRECTOR_KINDS = Object.freeze({ place: 'director_place', cancel: 'director_cancel', result: 'director_result', budget: 'director_budget' });

// The channel's director_place shape (MATCHMAKING.md; runtime/matchmaking.mjs validateDirectorMessage
// checks the same on the relay): req token, a known kind, a classname token, a finite origin inside
// the world bounds, a finite yaw, an integer cost.
const DIRECTOR_ENTITY_KINDS = ['zombie', 'soldier', 'juggernaut', 'dog', 'chopper', 'trap', 'mysterybox'];
const validReq = r => typeof r === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(r);
export function validPlace(d) {
  if (!d || typeof d !== 'object' || !validReq(d.req) || !DIRECTOR_ENTITY_KINDS.includes(d.kind) || typeof d.classname !== 'string' || !/^[a-z0-9_]{1,48}$/.test(d.classname)) return null;
  if (!Array.isArray(d.origin) || d.origin.length !== 3 || !d.origin.every(v => Number.isFinite(v) && Math.abs(v) <= 65536) || !Number.isFinite(d.yaw)) return null;
  if (d.cost !== undefined && !(Number.isInteger(d.cost) && d.cost >= 0 && d.cost <= 100000)) return null;
  return { req: d.req, kind: d.kind, classname: d.classname, origin: d.origin.slice(), yaw: ((d.yaw % 360) + 360) % 360, cost: d.cost ?? 0 };
}

// Host side of the channel. net: { you, players: [{ id, role? }], relay(kind, data), onRelay(fn(message)) -> unsubscribe }
// message: { from, kind, data }. handle(request) -> { ok, handle, cost?, budget? } | { ok: false, reason }.
export function createDirectorChannel({ net, kinds = DIRECTOR_KINDS, handle, cancel, budget }) {
  if (!net?.relay || !net?.onRelay) return { broadcastBudget() {}, detach() {} };
  const roleOf = from => net.players?.find(p => p.id === from)?.role ?? (from === net.you ? 'director' : null);
  let lastBudget = null;
  const broadcastBudget = (force = false) => {
    const b = budget(); if (!force && lastBudget && b.points === lastBudget.points && b.max === lastBudget.max && b.income === lastBudget.income) return;
    lastBudget = b; net.relay(kinds.budget, b);
  };
  const off = net.onRelay(message => {
    const { kind, from } = message ?? {};
    if (kind !== kinds.place && kind !== kinds.cancel) return;
    // Incoming messages are untrusted: anything off the channel's shape is answered 'invalid'
    // when it carries a usable req, and dropped otherwise (the host never throws on them).
    const data = kind === kinds.place ? validPlace(message.data) : validReq(message.data?.req) ? { req: message.data.req } : null;
    const req = validReq(message?.data?.req) ? message.data.req : null;
    if (!data) { if (req) net.relay(kinds.result, { req, ok: false, reason: 'invalid' }); return; }
    if (roleOf(from) !== 'director') { net.relay(kinds.result, { req: data.req, ok: false, reason: 'invalid' }); return; }
    if (kind === kinds.cancel) { const ok = cancel(data.req); net.relay(kinds.result, { req: data.req, ok: false, reason: ok ? 'cancelled' : 'invalid' }); broadcastBudget(); return; }
    let r; try { r = handle(data); } catch (error) { console.error(error); r = { ok: false, reason: 'invalid' }; }
    net.relay(kinds.result, r.ok ? { req: data.req, ok: true, handle: r.handle, ...(Number.isInteger(r.cost) ? { cost: r.cost } : {}), ...(r.budget !== undefined ? { budget: { points: r.budget } } : {}) } : { req: data.req, ok: false, reason: r.reason });
    broadcastBudget();
  });
  return { broadcastBudget, detach() { if (typeof off === 'function') off(); } };
}

export async function createAI(world, options = {}) {
  const map = options.map ?? world.mapId ?? 'zombie_theater';
  const net = options.net ?? world.matchNet ?? null, visuals = [];
  const emit = (e, d) => {
    try { world.emit?.(e, d); if (['director_mysterybox', 'director_revive', 'sector_heal'].includes(e)) net?.relay('coop', { ...d, e });
      if (['ai_fire','ai_explosion'].includes(e)) { visuals.push({ ...d, e }); if (visuals.length > 8) visuals.shift(); }
    } catch (error) { console.error(error); }
  };
  const survivalData = options.survivalData ?? world.aiData?.survival ?? await loadSurvivalData(map, options.fetcher ?? fetch);
  let campaign = null, zombies = null;
  const survival = await createSurvivalAI({ ...world, aiData: survivalData, emit,
    enemyActors: () => (zombies?.state.actors ?? []).filter(a => a.state !== 'dead' && a.handle).map(a => ({ id: `zombie:${a.id}`, external: a.handle, isPlayer: false, position: a.pos, eyeHeight: 60 })),
    damageEnemyActor: (handle, amount) => zombies?.damageActor(handle, { amount }),
    economy: options.campaign ? { add() {} } : world.economy,
    awardPoints: options.campaign ? (id, points) => campaign?.award(id, points) : world.awardPoints,
  }, { waves: false, startDelay: 1e9, mysteryBox: false, manageGameOver: !options.campaign });
  if ((map === 'zombie_theater' || world.zombieActors) && options.zombies !== false) {
    let zombieData = options.zombieData ?? world.aiData?.zombies ?? await loadZombieData(options.fetcher ?? fetch);
    const portable = map !== 'zombie_theater'; if (portable) zombieData = portableZombieData(zombieData, survivalData);
    zombies = await createZombiesAI({ ...world, emit, actors: world.zombieActors ?? world.actors, aiData: zombieData, paths: portable ? survivalData.pack.paths : world.paths,
      players: () => [...(world.players?.() ?? []), ...survival.state.actors.filter(a => a.friendly && a.state !== 'dead').map(a => ({ id: `ally:${a.id}`, position: a.pos, health: a.health, downed: false }))],
      damageRemotePlayer: (id, amount, info) => id.startsWith('ally:') ? survival.damageActor(Number(id.slice(5)), { ...info, amount, friendlyAttack: true, internalActor: true }) : world.damageRemotePlayer?.(id, amount, info),
      awardPoints: options.campaign ? (id, points) => campaign?.award(id, points) : world.awardPoints,
    }, { rounds: false, startDelay: 1e9, gibs: !portable, powerups: !portable, manageGameOver: !options.campaign });
  }
  let time = 0;
  const players = () => {
    // The director (local targetable false / role 'director') is never a target of traps or spawns' distance rules.
    const local = world.player?.state?.(); const list = local && !local.downed && local.targetable !== false && local.role !== 'director' ? [{ id: 'local', position: local.position }] : [];
    for (const p of world.players?.() ?? []) if (p?.position && p.role !== 'director' && p.targetable !== false && !p.downed) list.push({ id: p.id, position: p.position });
    return list;
  };
  const graph = survival.debugGraph;
  world.registerNavigation?.(graph);
  const supports = kind => world.unitReady?.(kind) !== false;
  const friendlies = new Map(), defenseTimers = new Map(), revives = new Map();
  if (options.campaign) campaign = createDirectorCampaign({
    sectors: options.sectors ?? (() => { const origin = world.spawns?.tdm?.start?.[0]?.[0]?.origin ?? graph.nodes[0].origin, reachable = graph.reachable(graph.nearest(origin, { maxDist: 600, maxDz: 160 })); return directorSectors(graph.nodes.filter((_, i) => reachable[i]), origin); })(),
    players: net ? net.players.filter(p => p.role !== 'director').map(p => p.id) : ['local'], emit,
    supportReady: kind => kind !== 'squad' || supports('regular'),
    install(entry, sector) {
      if (entry.kind === 'squad') {
        try { friendlies.set(entry.id, survival.spawnActor({ type: 'regular', origin: sector.origin, friendly: true, scale: 1 + sector.level * .25 })); }
        catch { return false; }
      }
      return true;
    },
  });
  const core = createDirectorCore({
    now: () => time, players,
    ...(campaign ? { balance: () => campaign.state.credits, spend: cost => campaign.spend(cost), maxAlive: () => campaign.state.maxAlive } : {}),
    nav: pos => {
      // Overhead clicks have a cutaway altitude, not a floor altitude. Choose
      // a nearby original node below that cut, and snap to its walkable origin.
      const candidates = graph.nodes.filter(n => n.origin[2] <= pos[2] + 100 && Math.hypot(n.origin[0]-pos[0], n.origin[1]-pos[1]) <= 128);
      const node = candidates.sort((a,b) => Math.hypot(a.origin[0]-pos[0],a.origin[1]-pos[1]) + Math.abs(a.origin[2]-pos[2])*.05 - Math.hypot(b.origin[0]-pos[0],b.origin[1]-pos[1]) - Math.abs(b.origin[2]-pos[2])*.05)[0];
      return node?.origin.slice() ?? null;
    },
    spawn: (def, pos, yaw) => {
      if (def.kind === 'zombie' || def.kind === 'quad' || def.kind === 'dog') return zombies ? 'z:' + zombies.spawnActor({ type: def.kind, origin: pos, yaw, health: Math.round(150 * (campaign?.unitScale(def.type) ?? 1)) }) : null;
      if (!supports(def.type)) return null;
      return 's:' + survival.spawnActor({ type: def.type, origin: pos, yaw, scale: campaign?.unitScale(def.upgradeKey ?? def.type) ?? 1 });
    },
    alive: () => survival.state.actors.filter(a => a.state !== 'dead' && !a.friendly).length + (zombies?.state.alive ?? 0),
    // The Mystery Box is the game's (world.box.place); the core checks budget, cooldown and the spot first.
    placeBox: (pos, yaw) => { if (!world.box?.place) return null; emit('director_mysterybox', { origin: pos, yaw }); try { world.box.place(pos, yaw); } catch (error) { console.error(error); return null; } return 'box'; },
    damagePlayer: (id, amount, info) => { if (id === 'local') { const r = world.player?.damage?.(amount, info); if (r?.downed) instance.onPlayerDowned(); } else world.damageRemotePlayer?.(id, amount, info); },
    trace: r => { try { return world.trace?.(r) ?? null; } catch { return null; } },
    emit,
  }, options.rules ?? (campaign ? { ...DIRECTOR_RULES, budget: { start: 1000, max: DIRECTOR_CAMPAIGN.creditCap, regen: 0 } } : DIRECTOR_RULES));

  // Channel requests -> core commands. Handles are integers per the channel.
  const handles = new Map(), byReq = new Map(); let nextHandle = 1;
  const replies = new Map();
  const remember = (key, result) => { replies.set(key, result); if (replies.size > 256) replies.delete(replies.keys().next().value); return result; };
  function handleRequest(req) {
    const key = `place:${req.req}`;
    if (req.req && replies.has(key)) return replies.get(key);
    if (campaign && !campaign.canDeploy()) return { ok: false, reason: 'not_ready' };
    const what = req.kind === 'mysterybox' ? 'mysterybox' : directorKindFor(req, { zombiesMap: !!zombies });
    if (!what) return { ok: false, reason: 'unknown_kind' };
    const r = core.place({ what, pos: req.origin, yaw: req.yaw });
    if (!r.ok) return { ok: false, reason: CHANNEL_REASON[r.reason] ?? 'invalid' };
    const h = nextHandle++; handles.set(h, { id: r.id, what }); if (req.req) byReq.set(req.req, h);
    const result = { ok: true, handle: h, cost: core.cost(what), budget: r.budget };
    return req.req ? remember(key, result) : result;
  }
  function cancelRequest(req) { const h = byReq.get(req), e = h && handles.get(h); return !!(e?.id?.startsWith?.('trap:') && core.cancelTrap(e.id)); }
  const channel = createDirectorChannel({ net, kinds: options.kinds ?? DIRECTOR_KINDS, handle: handleRequest, cancel: cancelRequest, budget: () => ({ points: core.budget, income: core.income, max: core.max }) });
  // Same-machine director UI: world.on('director_place', request) in the channel's request shape.
  world.on?.('director_place', data => { if (data) handleRequest(data); });
  function action(from, data, survivor = false) {
    if (!campaign) return { ok: false, reason: 'not_ready' };
    const command = directorCommand(data, survivor); if (!command) return { ok: false, reason: 'invalid' };
    const key = `${from}:${command.req}`; if (replies.has(key)) return replies.get(key);
    const role = net?.players.find(p => p.id === from)?.role ?? (from === 'local' ? 'player' : null);
    if (role !== (survivor ? 'player' : 'director')) return { ok: false, reason: 'invalid' };
    let result;
    if (survivor) {
      const player = from === 'local' ? world.player?.state?.() : world.players?.().find(p => p.id === from);
      result = campaign.buy(from, command, player);
      if (result.ok && command.action === 'salvage') { const actor = friendlies.get(command.item); if (actor) survival.despawn(actor); friendlies.delete(command.item); }
    } else result = command.action === 'ready' ? (campaign.ready() ? { ok: true } : { ok: false, reason: 'phase' }) : campaign.upgrade(command.item, DIRECTOR_RULES.kinds);
    return remember(key, result);
  }
  const offAction = net?.onRelay?.(message => {
    if (!['director_action', 'sector_action'].includes(message?.kind)) return;
    const result = action(message.from, message.data, message.kind === 'sector_action');
    net.relay('director_action_result', { req: message.data.req, to: message.from, ok: result.ok, ...(!result.ok ? { reason: result.reason } : {}) });
  });
  function stepDefenses() {
    if (!campaign) return;
    for (const s of campaign.state.sectors) {
      for (const item of s.installations.filter(i => i.kind === 'squad')) {
        let actor = friendlies.get(item.id), unit = survival.state.actors.find(a => a.id === actor);
        if ((!unit || unit.state === 'dead') && s.powered && s.level > 0 && time >= (defenseTimers.get(`${item.id}:spawn`) ?? 0)) {
          if (actor) survival.despawn(actor);
          try { actor = survival.spawnActor({ type: 'regular', origin: s.origin, friendly: true, scale: 1 + s.level * .25 }); friendlies.set(item.id, actor); } catch {}
          defenseTimers.set(`${item.id}:spawn`, time + 60 / (1 + s.level * .25));
        }
        if (unit && unit.state !== 'dead') defenseTimers.set(`${item.id}:spawn`, time + 60 / (1 + s.level * .25));
        if (actor) survival.setActorActive(actor, s.powered);
      }
      if (!s.powered || s.used > s.capacity) continue;
      for (const item of s.installations) {
        if (item.kind !== 'sentry' || time < (defenseTimers.get(item.id) ?? 0)) continue;
        defenseTimers.set(item.id, time + .25);
        const targets = survival.state.actors.filter(a => !a.friendly && a.state !== 'dead' && Math.hypot(...a.pos.map((n, i) => n - s.origin[i])) < 1000);
        for (const z of zombies?.state.actors ?? []) if (z.state !== 'dead' && z.handle && Math.hypot(...z.pos.map((n, i) => n - s.origin[i])) < 1000) targets.push({ ...z, zombie: true });
        const target = targets.find(a => { const tr = world.trace?.({ start: [s.origin[0], s.origin[1], s.origin[2] + 55], end: [a.pos[0], a.pos[1], a.pos[2] + 40], mask: 1 }); return !tr || tr.fraction > .99; });
        if (target) {
          if (target.zombie) zombies.damageActor(target.handle, { amount: 22 + s.level * 6 }); else survival.damageActor(target.handle ?? target.id, { amount: 22 + s.level * 6, friendlyAttack: true });
          emit('ai_fire', { start: [s.origin[0], s.origin[1], s.origin[2] + 55], end: [target.pos[0], target.pos[1], target.pos[2] + 40], hit: true });
        }
      }
      if (s.installations.some(i => i.kind === 'medic') && time >= (defenseTimers.get(`${s.id}:heal`) ?? 0)) {
        defenseTimers.set(`${s.id}:heal`, time + 1);
        for (const p of world.players?.() ?? []) if (!p.downed && Math.hypot(...p.position.map((n, i) => n - s.origin[i])) <= 150) emit('sector_heal', { target: p.id, amount: 10 });
      }
    }
  }
  function campaignPlayers() {
    const list = net ? world.players?.() ?? [] : [world.player?.state?.()].filter(Boolean);
    return list.map(p => {
      const revive = revives.get(p.id), wallet = campaign.state.survivors.find(w => w.id === p.id);
      if (!p.downed) { revives.delete(p.id); return p; }
      if (!revive && wallet?.perks.includes('quickrevive')) { revives.set(p.id, { at: time + 8, sent: false }); return { ...p, downed: false }; }
      if (revive && time <= revive.at + 3) {
        if (time >= revive.at && !revive.sent) { revive.sent = true; campaign.clearPerks(p.id); emit('director_revive', { target: p.id }); }
        return { ...p, downed: false };
      }
      if (wallet?.perks.length) campaign.clearPerks(p.id);
      return p;
    });
  }

  const props = createPropMeshes(world), trapViews = new Map();
  const marker = type => { const m = new world.THREE.Mesh(new world.THREE.CylinderGeometry(6, 6, 3, 12), new world.THREE.MeshLambertMaterial({ color: type === 'betty' ? 0x556644 : 0x445544 })); m.rotation.x = Math.PI / 2; const g = new world.THREE.Group(); g.add(m); return g; };
  let budgetAt = 0;
  const instance = {
    step(dt) {
      if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60;
      time += dt;
      if (!campaign || campaign.state.phase !== 'over') { survival.step(dt); zombies?.step(dt); core.step(); stepDefenses(); }
      if (campaign) campaign.step(dt, { alive: survival.state.actors.filter(a => a.state !== 'dead' && !a.friendly).length + (zombies?.state.alive ?? 0), survivors: campaignPlayers() });
      if (time - budgetAt >= 1) { budgetAt = time; channel.broadcastBudget(); } // points regenerate: at most once a second
    },
    render(dt) {
      survival.render(dt); zombies?.render(dt);
      // Armed traps: the original world models (claymore_zm); a plain marker otherwise.
      if (world.THREE && world.scene) {
        const live = new Set();
        for (const t of core.traps) {
          live.add(t.id);
          if (!trapViews.has(t.id)) { const v = props.instance(TRAPS[t.type]?.model) ?? marker(t.type); v.position.set(...t.pos); v.rotation.z = t.yaw * Math.PI / 180; world.scene.add(v); trapViews.set(t.id, v); }
        }
        for (const [id, v] of trapViews) if (!live.has(id)) { world.scene.remove(v); trapViews.delete(id); }
      }
    },
    damageActor(id, info) { const r = zombies?.damageActor(id, info); if (r?.accepted || r?.killed || r?.points) return r; return survival.damageActor(id, info); },
    hitTest(ray) { const a = survival.hitTest(ray), b = zombies?.hitTest?.(ray); return !a ? b ?? null : !b ? a : a.fraction <= b.fraction ? a : b; },
    onPlayerDowned() { if (!campaign) survival.onPlayerDowned(); },
    request: data => handleRequest(data), // channel-shaped request on the host itself
    cancelTrap: id => core.cancelTrap(id),
    place: command => campaign && !campaign.canDeploy() ? { ok: false, reason: 'not_ready' } : core.place(command),
    action: (data, survivor = false, from = net?.you ?? 'local') => action(from, data, survivor),
    snapshot() { const s = survival.snapshot(), z = zombies?.snapshot(); return { ...s, dogs: z?.dogs === true, quads: z?.quads === true, events: visuals.splice(0), actors: [...s.actors, ...(z?.actors ?? []).map(a => ({ ...a, id: a.id + 100000, family: 'zombie' }))], phase: campaign?.state.phase ?? 'assault', wave: campaign?.state.round ?? 1, campaign: campaign?.state ?? null, traps: core.traps }; },
    get navigation() { return graph.nodes.map(n => n.origin); },
    get availableUnits() { return Object.entries(DIRECTOR_RULES.kinds).filter(([id, def]) => ['zombie', 'quad', 'dog'].includes(def.kind) ? !!zombies : def.kind === 'box' ? !!world.box?.place : def.kind === 'trap' || supports(id)).map(([id, def]) => ({ id, ...def })); },
    get budget() { return core.budget; },
    get state() { return { mode: 'director', budget: core.budget, campaign: campaign?.state ?? null, traps: core.traps, survival: survival.state, zombies: zombies?.state ?? null }; },
    dispose() { channel.detach(); offAction?.(); for (const view of trapViews.values()) world.scene?.remove(view); trapViews.clear(); survival.dispose(); zombies?.dispose(); },
  };
  if (typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location?.hostname ?? '')) window.__codCityDirector = instance;
  return instance;
}
