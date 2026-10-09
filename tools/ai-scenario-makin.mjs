// Makin in the browser (campaign-adapter: WaW world, collision, entities, world.triggers, WaW bodies):
// the player is moved along the mission's color-trigger chain (debug teleport,
// dropped onto the floor), triggers fire from their real volumes, the player
// shoots back at Japanese engaging him (damageActor), and per stage the run
// reports allies moved, Japanese spawned/killed, stuck actors (10 s), AI ms per
// step and fps, with a screenshot looking at the nearest fight.
//   node tools/ai-browser-run.mjs tools/ai-scenario-makin.mjs --channel CAMPAiGN --map coop=RVYE52:campaign
const STAGES = [
  ['hut-escape', [1106, 506, 1107, 1113]], ['village-huts', [1115, 1121, 2013, 1127, 1133]], ['mg-hut', [1141, 1149, 1156]],
  ['jog-to-hill', [1167, 1168, 1176]], ['shrine-hill-beach', [1179, 1197, 2172]], ['the-charge', [1216, 1217, 1338, 1343, 1350]],
  ['fallback', [2397, 1560, 1619]], ['plant-charge', [2311]], ['exit-bunker', [1658, 1659, 1660, 1661]], ['to-the-boats', [2547]],
];
export default async function ({ evaluate, screenshot, sleep, log, click }) {
  const C = 'window.__codCityCampaign';
  for (let i = 0; i < 60 && !(await evaluate(`!!(${C} && ${C}.ai && ${C}.ai())`)); i++) await sleep(500);
  if (!(await evaluate(`!!(${C} && ${C}.ai && ${C}.ai())`))) throw new Error('Campaign AI did not start: ' + JSON.stringify(await evaluate(`${C}?.report ?? null`)));
  log('report', JSON.stringify(await evaluate(`${C}.report`)));
  // AI step timing, the trigger list, a defender, and a stuck watchdog, all in the page.
  await evaluate(`(() => { const A = ${C}.ai(), raw = A.step.bind(A); window.__ms = { sum: 0, n: 0 }; A.step = dt => { const t0 = performance.now(); raw(dt); window.__ms.sum += performance.now() - t0; window.__ms.n++; };
    window.__born = new Map(); window.__track = new Map(); window.__stuck = []; window.__deaths = { axis: 0, allies: 0 }; window.__seenDead = new Set();
    window.__d = setInterval(() => { const p = ${C}.state().player.position, s = A.state, now = performance.now() / 1000;
      for (const a of s.actors) { if (a.state === 'dead') { if (!window.__seenDead.has(a.id)) { window.__seenDead.add(a.id); window.__deaths[a.team]++; } continue; }
        if (!window.__born.has(a.id)) window.__born.set(a.id, now);
        const d = Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]);
        if (a.team === 'axis' && ((d < 500) || (d < 1500 && now - window.__born.get(a.id) > 1 && a.state === 'engage'))) { A.damageActor(a.handle ?? a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET', weapon: 'thompson' }); continue; }
        const k = window.__track.get(a.id);
        if (!k || a.state !== 'move' || k.state !== a.state || Math.hypot(a.pos[0] - k.pos[0], a.pos[1] - k.pos[1]) > 24) { window.__track.set(a.id, { pos: a.pos, at: now, state: a.state }); continue; }
        if (now - k.at > 10) { window.__stuck.push(a.team + ':' + a.classname.replace(/actor_(ally_us_raid_|axis_jap_makin_)?/, '') + (a.ignoreall ? '(script)' : '') + '@' + a.pos.join(',')); window.__track.set(a.id, { pos: a.pos, at: now, state: a.state }); } } }, 250); return true; })()`);
  // 1. player_fire: a shot during the stealth intro should wake the ignoreall Japanese (and squad) within 1500.
  const asleep = () => evaluate(`${C}.ai().state.actors.filter(a => a.state !== 'dead' && a.ignoreall).length`);
  const before0 = await asleep();
  // gameplay's loopback fire() runs the real shot path (inventory onShot -> 'player_fire').
  for (let k = 0; k < 2; k++) { await evaluate(`${C}.fire?.()`); await sleep(250); }
  await sleep(800);
  log('player_fire', JSON.stringify({ ignoreallBefore: before0, ignoreallAfter: await asleep() }));
  // Aim the camera at a point (yaw/pitch in radians from state().camera) for the screenshots.
  const aim = async target => { for (let k = 0; k < 10; k++) { const s = await evaluate(`${C}.state()`), c = s.camera, p = c?.origin ?? s.player.position; if (!c) return; const yaw = Math.atan2(target[1] - p[1], target[0] - p[0]), pitch = -Math.atan2(target[2] + 40 - p[2], Math.hypot(target[0] - p[0], target[1] - p[1])); let d = yaw - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const dp = pitch - c.pitch; if (Math.abs(d) < .03 && Math.abs(dp) < .03) return; await evaluate(`document.dispatchEvent(new MouseEvent('mousemove', { movementX: ${-d / .001925 / 2}, movementY: ${dp / .001925 / 2}, bubbles: true }))`); await sleep(120); } };
  const fps = () => evaluate(`new Promise(r => { let n = 0; const t0 = performance.now(); const f = now => { n++; if (now - t0 < 1500) requestAnimationFrame(f); else r(Math.round(n / 1.5)); }; requestAnimationFrame(f); })`);
  const pack = await evaluate(`fetch('/build/ai-campaign-pack-mak.json').then(r => r.json()).then(p => p.triggers.map(t => [t.index, t.origin]))`);
  const origin = idx => pack.find(t => t[0] === idx)[1];
  // Walking, not jumping: spawner triggers along the route (2864, 2866, 2965 ...) only fire when the player passes through them.
  await evaluate(`(async () => { const { createPathGraph } = await import('/web/game/ai/path-graph.mjs'); const p = await (await fetch('/build/ai-campaign-pack-mak.json')).json(); window.__graph = createPathGraph(p.paths); return true; })()`);
  const walkTo = async o => { const pts = await evaluate(`(() => { const g = window.__graph, p = ${C}.state().player.position, a = g.nearest(p, { maxDist: 800, maxDz: 200 }), b = g.nearest(${JSON.stringify(o)}, { maxDist: 800, maxDz: 200 }); const path = a >= 0 && b >= 0 ? g.findPath(a, b) : null; return path ? path.map(i => g.nodes[i].origin) : []; })()`);
    for (const q of pts) { await evaluate(`(() => { try { ${C}.teleport([${q[0]}, ${q[1]}, ${q[2] + 4}]); } catch {} return true; })()`); await sleep(90); } };
  await evaluate(`fetch('/build/ai-campaign-pack-mak.json').then(r => r.json()).then(p => { window.__nodes = p.paths.nodes.filter(n => n.links.length).map(n => n.origin); return window.__nodes.length; })`);
  const rows = [];
  for (const [name, chain] of STAGES) {
    const before = await evaluate(`(() => { const s = ${C}.ai().state; window.__stuck = []; window.__ms = { sum: 0, n: 0 }; window.__d0 = { ...window.__deaths }; return { pos: Object.fromEntries(s.actors.map(a => [a.id, a.pos])), axis: s.actors.filter(a => a.team === 'axis').map(a => a.id), fired: s.triggers }; })()`);
    for (const idx of chain) {
      const o = origin(idx);
      await walkTo(o);
      // Into the trigger volume, standing on the floor (the trace drops the player to it).
      // teleport() refuses spots that do not land on collision: then the nearest path nodes (on the floor), closest first.
      const ok = await evaluate(`(() => { const o = ${JSON.stringify(o)}, t = ${C}.session.trace({ start: [o[0], o[1], o[2] + 64], end: [o[0], o[1], o[2] - 400], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
        const tries = [[o[0], o[1], o[2] + 64 - 464 * t.fraction + 2], ...(window.__nodes ?? []).map(n => [n, Math.hypot(n[0] - o[0], n[1] - o[1]) + Math.abs(n[2] - o[2]) * 2]).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([n]) => [n[0], n[1], n[2] + 4])];
        for (const p of tries) { try { ${C}.teleport(p); return true; } catch {} } return false; })()`);
      if (!ok) log('could not reach trigger', idx);
      await sleep(2500);
    }
    // Let the stage play out: until its Japanese near the player are down, at most 40 s.
    for (let i = 0; i < 40; i++) { const near = await evaluate(`(() => { const p = ${C}.state().player.position; return ${C}.ai().state.actors.filter(a => a.team === 'axis' && a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 2200).length; })()`); if (i > 4 && near === 0) break; await sleep(1000); }
    const f = await fps();
    const look = await evaluate(`(() => { const p = ${C}.state().player.position; const a = ${C}.ai().state.actors.filter(x => x.state !== 'dead').sort((x, y) => (x.team === 'axis' ? 0 : 400) + Math.hypot(x.pos[0] - p[0], x.pos[1] - p[1]) - (y.team === 'axis' ? 0 : 400) - Math.hypot(y.pos[0] - p[0], y.pos[1] - p[1]))[0]; return a ? a.pos : null; })()`);
    if (look) await aim(look);
    await screenshot(`makin-${name}`);
    const after = await evaluate(`(() => { const s = ${C}.ai().state, b = ${JSON.stringify(before)}; return { moved: s.actors.filter(a => a.team === 'allies' && a.state !== 'dead' && b.pos[a.id] && Math.hypot(a.pos[0] - b.pos[a.id][0], a.pos[1] - b.pos[a.id][1]) > 100).length, allies: s.actors.filter(a => a.team === 'allies' && a.state !== 'dead').length,
      spawned: s.actors.filter(a => a.team === 'axis' && !b.axis.includes(a.id)).length, killed: window.__deaths.axis - window.__d0.axis, alliesLost: window.__deaths.allies - window.__d0.allies, triggers: s.triggers - b.fired, stuck: [...new Set(window.__stuck)], ms: window.__ms.n ? Math.round(window.__ms.sum / window.__ms.n * 100) / 100 : null }; })()`);
    after.health = await evaluate(`${C}.state().health`);
    rows.push({ stage: name, ...after, stuck: after.stuck.length, stuckSample: after.stuck.slice(0, 3), fps: f });
    log(JSON.stringify(rows.at(-1)));
  }
  log('boat check', JSON.stringify(await evaluate(`(() => { const b = ${C}.triggers.get(2547), b2 = ${C}.triggers.get(2546); return { player: ${C}.state().player.position.map(Math.round), boat1: b && { mins: b.mins.map(Math.round), maxs: b.maxs.map(Math.round), classname: b.classname }, boat2: b2 && { mins: b2.mins.map(Math.round), maxs: b2.maxs.map(Math.round) } }; })()`)));
  log('mission', JSON.stringify(await evaluate(`(() => { const s = ${C}.ai().state; return { missionComplete: s.missionComplete, player: ${C}.state().health, downed: ${C}.state().player?.downed ?? null, flags: s.flags.filter(f => /event5|event6|charge/.test(f)) }; })()`)));
  log('summary', JSON.stringify(rows.map(r => [r.stage, r.moved + '/' + r.allies, '+' + r.spawned, 'k' + r.killed, 'stuck ' + r.stuck, r.ms + 'ms', r.fps + 'fps'])));
}
