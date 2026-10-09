// Scenario for tools/ai-browser-run.mjs --channel MULTiPLAYER: DiRECTOR AI
// logic on the original Nuketown (mp_nuked) with its compiled path graph,
// original collision traces and the real player, through the channel-shaped
// requests the host receives. The MP preview does not expose its scene yet,
// so actors are not drawn in this run.
//   node tools/ai-browser-run.mjs tools/ai-scenario-nuketown-director.mjs --channel MULTiPLAYER
export default async function ({ evaluate, screenshot, sleep, log }) {
  const map = await evaluate('window.__codCityMp?.report?.map ?? null');
  log('map', map);
  if (map !== 'mp_nuked') throw new Error('Nuketown preview did not load (got ' + map + ').');
  log(await evaluate(`(async () => {
    const M = window.__codCityMp, mod = await import('/web/game/ai/director-ai.mjs'), surv = await import('/web/game/ai/survival-ai.mjs');
    const survivalData = await surv.loadSurvivalData('mp_nuked');
    const events = window.__dirEvents = [], sent = window.__dirSent = [];
    let listener = null;
    const net = { you: 'me', players: [{ id: 'me', role: 'director' }], relay: (kind, data) => sent.push([kind, data]), onRelay: fn => { listener = fn; return () => {}; } };
    window.__dirSend = data => listener({ from: 'me', kind: 'director_place', data });
    let health = 100;
    const world = { mapId: 'mp_nuked', trace: r => M.trace(r), random: Math.random, emit: (e, d) => events.push([e, d]),
      player: { state: () => { const s = M.state().player; return { position: s.position, stance: s.stance, velocity: s.velocity, health, downed: health <= 0 }; }, damage: (a, info) => { health = Math.max(0, health - a); events.push(['player_damage', { amount: a, by: info.attacker }]); return { health, downed: health <= 0 }; } } };
    const ai = window.__nukeDirector = await mod.createAI(world, { survivalData, net, map: 'mp_nuked' });
    setInterval(() => ai.step(1 / 60), 1000 / 60);
    return 'director on mp_nuked, budget ' + ai.budget + ', nodes ' + survivalData.pack.paths.count;
  })()`));
  const p = await evaluate('window.__codCityMp.state().player.position');
  const req = (id, kind, classname, dx, dy, yaw = 0) => evaluate(`window.__dirSend({ req: '${id}', kind: '${kind}', classname: '${classname}', origin: [${p[0] + dx}, ${p[1] + dy}, ${p[2]}], yaw: ${yaw}, cost: 0 })`);
  await req('r1', 'soldier', 'actor_enemy_so_regular', 700, 0);
  await req('r2', 'soldier', 'actor_enemy_so_regular', 0, 700);
  await req('r3', 'dog', 'actor_enemy_dog', -700, 0);
  await req('r4', 'trap', 'claymore', 220, 0, 180);
  await req('r5', 'zombie', 'actor_zombie', 0, -700);
  await req('r6', 'chopper', 'heli', 0, -900);
  await req('r7', 'soldier', 'actor_enemy_so_regular', 50, 0);
  await sleep(500);
  log('results', JSON.stringify(await evaluate(`window.__dirSent.filter(([k]) => k === 'director_result').map(([, d]) => d)`)));
  await sleep(12000);
  const s = await evaluate(`(() => { const s = window.__nukeDirector.state; return { budget: s.budget, traps: s.traps.length, actors: s.survival.actors.map(a => a.ref + ':' + a.state + '@' + a.pos.join(',')) }; })()`);
  log('after 12 s', JSON.stringify(s));
  log('events', JSON.stringify(await evaluate(`(() => { const c = {}; for (const [e] of window.__dirEvents) c[e] = (c[e] ?? 0) + 1; return c; })()`)));
  log('budget broadcasts', await evaluate(`window.__dirSent.filter(([k]) => k === 'director_budget').length`));
  await screenshot('director-nuketown');
}
