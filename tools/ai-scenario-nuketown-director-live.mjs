// DiRECTOR on Nuketown as the game launches it (MULTiPLAYER, DiRECTOR playlist:
// mp-adapter -> loadAIModule('director') -> world.infantry models). Requests go
// through the host-side channel handler (window.__codCityDirector.request).
//   node tools/ai-browser-run.mjs tools/ai-scenario-nuketown-director-live.mjs --channel MULTiPLAYER --playlist director
export default async function ({ evaluate, screenshot, sleep, log }) {
  const D = 'window.__codCityDirector', M = 'window.__codCityMp';
  for (let i = 0; i < 30 && !(await evaluate(`!!(${D} || window.__codCitySurvival)`)); i++) await sleep(500);
  // Until the DiRECTOR playlist is launchable (mp-adapter capabilities.playlists),
  // run it inside the Survival preview's world: the same world.infantry, box and
  // collision the adapter hands the director, with the Survival waves switched off.
  if (!(await evaluate(`!!${D}`)) && await evaluate('!!window.__codCitySurvival')) log('director inside the survival world', await evaluate(`(async () => {
    const S = window.__codCitySurvival; S.step = () => {}; S.dispose();
    const mod = await import('/web/game/ai/director-ai.mjs');
    const world = { version: 1, mode: 'director', THREE: ${M}.THREE, scene: ${M}.scene, actors: ${M}.actors, session: ${M}.session, mapId: 'mp_nuked', map: { id: 'mp_nuked' },
      trace: r => ${M}.trace(r), infantry: ${M}.infantry, box: { place: (o, y) => ${M}.placeBox(o, y) }, random: Math.random, emit: () => {},
      player: { state: () => { const s = ${M}.state(); return { position: s.player.position, stance: s.player.stance, velocity: s.player.velocity, health: s.health, downed: false }; }, damage: (a, info) => ${M}.damage(a, info) } };
    const core = await import('/web/game/ai/director-core.mjs');
    // Test budget: start full (3000) so the 2000-point juggernaut can be placed at once.
    const ai = await mod.createAI(world, { map: 'mp_nuked', rules: { ...core.DIRECTOR_RULES, budget: { ...core.DIRECTOR_RULES.budget, start: 3000 } } });
    let last = performance.now(); const tick = now => { const dt = Math.min(.1, (now - last) / 1000); last = now; ai.step(1 / 60); ai.render(dt); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
    return 'budget ' + ai.budget;
  })()`));
  if (!(await evaluate(`!!${D}`))) throw new Error('Director AI did not start: ' + JSON.stringify(await evaluate(`${M}?.report ?? null`)));
  log('report', JSON.stringify(await evaluate(`(() => { const r = ${M}.report; return { map: r.map, aiMode: r.aiMode, ai: r.ai, box: r.box }; })()`)));
  await sleep(3000);
  log('budget at start', await evaluate(`${D}.budget`));
  // Requests in front of the player (camera yaw is radians), facing the player.
  const req = (id, kind, classname, dist, side = 0) => evaluate(`(() => { const s = ${M}.state(), y = s.camera?.yaw ?? 0, p = s.player.position;
    const o = [p[0] + Math.cos(y) * ${dist} - Math.sin(y) * ${side}, p[1] + Math.sin(y) * ${dist} + Math.cos(y) * ${side}, p[2]];
    const before = ${D}.budget, r = ${D}.request({ req: '${id}', kind: '${kind}', classname: '${classname}', origin: o, yaw: y * 180 / Math.PI + 180, cost: 0 });
    return { req: '${id}', kind: '${kind}', before, ...r, after: ${D}.budget }; })()`);
  const results = [];
  // Intended placements retry around the ring until one lands on the nav graph.
  const place = async (id, kind, classname, dists) => { let r; for (const d of dists) for (const side of [0, 120, -120, 240, -240]) { r = await req(id, kind, classname, d, side); if (r.ok || r.reason !== 'invalid_position') return r; } return r; };
  results.push(await place('r1', 'juggernaut', 'actor_enemy_so_juggernaut', [700, 600, 800, 500]));
  results.push(await place('r2', 'soldier', 'actor_enemy_so_regular', [500, 450, 600, 650]));
  results.push(await place('r3', 'dog', 'actor_enemy_dog', [550, 450, 650, 750]));
  results.push(await place('r4', 'trap', 'claymore', [320, 280, 360, 250]));
  await sleep(1200);
  results.push(await req('r5', 'soldier', 'actor_enemy_so_regular', 90, 0)); // next to the player: rejected (invalid_position)
  results.push(await req('r6', 'juggernaut', 'actor_enemy_so_juggernaut', 700, 0)); // cooldown / budget: rejected
  results.push(await req('r7', 'chopper', 'heli', 600, 0)); // not built yet: rejected
  for (const r of results) log('request', JSON.stringify(r));
  await sleep(1200);
  log('state', JSON.stringify(await evaluate(`(() => { const s = ${D}.state; return { budget: s.budget, traps: s.traps.map(t => t.type), actors: s.survival.actors.map(a => a.kind + ':' + a.ref + ':' + (a.handle !== null ? 'model' : 'none')) }; })()`)));
  await screenshot('director-nuketown-live');
  const b0 = await evaluate(`${D}.budget`); await sleep(3000); log('budget regen over 3 s', b0, '->', await evaluate(`${D}.budget`));
  await sleep(4000);
  log('after 7 s', JSON.stringify(await evaluate(`(() => { const s = ${D}.state; return { budget: s.budget, traps: s.traps.length, actors: s.survival.actors.map(a => a.ref + ':' + a.state + '@' + a.pos.join(',')), health: ${M}.state().health }; })()`)));
  await screenshot('director-nuketown-live-2');
}
