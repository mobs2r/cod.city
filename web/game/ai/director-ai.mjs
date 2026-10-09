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
  const survivalData = options.survivalData ?? world.aiData?.survival ?? await loadSurvivalData(map, options.fetcher ?? fetch);
  const survival = await createSurvivalAI({ ...world, aiData: survivalData, emit: world.emit }, { waves: false, startDelay: 1e9 });
  let zombies = null;
  if (map === 'zombie_theater' && options.zombies !== false) {
    const zombieData = options.zombieData ?? world.aiData?.zombies ?? await loadZombieData(options.fetcher ?? fetch);
    zombies = await createZombiesAI({ ...world, aiData: zombieData }, { rounds: false, startDelay: 1e9 });
  }
  let time = 0;
  const net = options.net ?? world.matchNet ?? null;
  const players = () => {
    // The director (local targetable false / role 'director') is never a target of traps or spawns' distance rules.
    const local = world.player?.state?.(); const list = local && !local.downed && local.targetable !== false && local.role !== 'director' ? [{ id: 'local', position: local.position }] : [];
    for (const p of world.players?.() ?? []) if (p?.position && p.role !== 'director' && p.targetable !== false && !p.downed) list.push({ id: p.id, position: p.position });
    return list;
  };
  const graph = survival.debugGraph;
  const emit = (e, d) => { try { world.emit?.(e, d); } catch (error) { console.error(error); } };
  const core = createDirectorCore({
    now: () => time, players,
    nav: pos => { const n = graph.nearest(pos, { maxDist: 128, maxDz: 64 }); return n >= 0 ? [pos[0], pos[1], graph.nodes[n].origin[2]] : null; },
    spawn: (def, pos, yaw) => {
      if (def.kind === 'zombie' || def.kind === 'quad' || def.kind === 'dog') return zombies ? 'z:' + zombies.spawnActor({ type: def.kind, origin: pos, yaw }) : null;
      return 's:' + survival.spawnActor({ type: def.type, origin: pos, yaw });
    },
    alive: () => survival.state.alive + (zombies?.state.alive ?? 0),
    // The Mystery Box is the game's (world.box.place); the core checks budget, cooldown and the spot first.
    placeBox: (pos, yaw) => { emit('director_mysterybox', { origin: pos, yaw }); try { world.box?.place?.(pos, yaw); } catch (error) { console.error(error); return null; } return 'box'; },
    damagePlayer: (id, amount, info) => { if (id === 'local') { const r = world.player?.damage?.(amount, info); if (r?.downed) instance.onPlayerDowned(); } else world.damageRemotePlayer?.(id, amount, info); },
    trace: r => { try { return world.trace?.(r) ?? null; } catch { return null; } },
    emit,
  }, options.rules ?? DIRECTOR_RULES);

  // Channel requests -> core commands. Handles are integers per the channel.
  const handles = new Map(), byReq = new Map(); let nextHandle = 1;
  function handleRequest(req) {
    const what = req.kind === 'mysterybox' ? 'mysterybox' : directorKindFor(req, { zombiesMap: !!zombies });
    if (!what) return { ok: false, reason: 'unknown_kind' };
    const r = core.place({ what, pos: req.origin, yaw: req.yaw });
    if (!r.ok) return { ok: false, reason: CHANNEL_REASON[r.reason] ?? 'invalid' };
    const h = nextHandle++; handles.set(h, { id: r.id, what }); if (req.req) byReq.set(req.req, h);
    return { ok: true, handle: h, cost: core.cost(what), budget: r.budget };
  }
  function cancelRequest(req) { const h = byReq.get(req), e = h && handles.get(h); return !!(e?.id?.startsWith?.('trap:') && core.cancelTrap(e.id)); }
  const channel = createDirectorChannel({ net, kinds: options.kinds ?? DIRECTOR_KINDS, handle: handleRequest, cancel: cancelRequest, budget: () => ({ points: core.budget, income: core.income, max: core.max }) });
  // Same-machine director UI: world.on('director_place', request) in the channel's request shape.
  world.on?.('director_place', data => { if (data) handleRequest(data); });

  const props = createPropMeshes(world), trapViews = new Map();
  const marker = type => { const m = new world.THREE.Mesh(new world.THREE.CylinderGeometry(6, 6, 3, 12), new world.THREE.MeshLambertMaterial({ color: type === 'betty' ? 0x556644 : 0x445544 })); m.rotation.x = Math.PI / 2; const g = new world.THREE.Group(); g.add(m); return g; };
  let budgetAt = 0;
  const instance = {
    step(dt) {
      if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60;
      time += dt; survival.step(dt); zombies?.step(dt); core.step();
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
    damageActor(id, info) { const r = zombies?.damageActor(id, info); if (r?.killed || r?.points) return r; return survival.damageActor(id, info); },
    hitTest(ray) { const a = survival.hitTest(ray), b = zombies?.hitTest?.(ray); return !a ? b ?? null : !b ? a : a.fraction <= b.fraction ? a : b; },
    onPlayerDowned() { survival.onPlayerDowned(); },
    request: data => handleRequest(data), // channel-shaped request on the host itself
    cancelTrap: id => core.cancelTrap(id),
    place: command => core.place(command), // director-core command ({ what, pos, yaw })
    get budget() { return core.budget; },
    get state() { return { mode: 'director', budget: core.budget, traps: core.traps, survival: survival.state, zombies: zombies?.state ?? null }; },
    dispose() { channel.detach(); survival.dispose(); zombies?.dispose(); },
  };
  if (typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location?.hostname ?? '')) window.__codCityDirector = instance;
  return instance;
}
