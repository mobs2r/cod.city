// Scenario for tools/ai-browser-run.mjs: DiRECTOR on the live Kino match.
// The zombies AI is paused and director-ai.mjs runs with the same world; the
// "director" places a zombie, a quad, a hellhound, infantry and a claymore.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-director.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  const K = 'window.__codCityKino';
  log(await evaluate(`(async () => {
    const Z = window.__codCityZombies; Z.debugPause(true);
    const mod = await import('/web/game/ai/director-ai.mjs'), surv = await import('/web/game/ai/survival-ai.mjs'), zom = await import('/web/game/ai/zombies-ai.mjs');
    const [survivalData, zombieData] = await Promise.all([surv.loadSurvivalData('zombie_theater'), zom.loadAIData()]);
    const events = window.__directorEvents = [];
    const world = { ...Z.debugWorld, emit: (e, d) => { if (/director|trap|explosion/.test(e)) events.push([e, JSON.stringify(d).slice(0, 120)]); Z.debugWorld.emit?.(e, d); } };
    const ai = await mod.createAI(world, { survivalData, zombieData });
    let last = performance.now(), acc = 0;
    setInterval(() => { const now = performance.now(); acc += Math.min(.25, (now - last) / 1000); last = now; while (acc >= 1 / 60) { ai.step(1 / 60); acc -= 1 / 60; } }, 8);
    const frame = () => { ai.render(1 / 60); requestAnimationFrame(frame); }; requestAnimationFrame(frame);
    return 'director up, budget ' + ai.budget;
  })()`));
  const cam = await evaluate(`${K}.state().camera`), p = await evaluate(`${K}.state().player.position`);
  const at = (fwd, side) => [p[0] + Math.cos(cam.yaw) * fwd + Math.sin(cam.yaw) * side, p[1] + Math.sin(cam.yaw) * fwd - Math.cos(cam.yaw) * side, p[2]];
  const yaw = cam.yaw * 180 / Math.PI + 180;
  for (const [what, fwd, side] of [['zombie', 450, -120], ['quad', 450, 0], ['dog', 520, 120], ['regular', 600, 60], ['claymore', 200, 0], ['zombie', 150, 0]])
    log(what, JSON.stringify(await evaluate(`window.__codCityDirector.place({ what: ${JSON.stringify(what)}, pos: ${JSON.stringify(at(fwd, side))}, yaw: ${what === 'claymore' ? cam.yaw * 180 / Math.PI + 180 : yaw} })`)));
  await sleep(1500); await screenshot('director-01-placements');
  log('state', JSON.stringify(await evaluate(`(() => { const s = window.__codCityDirector.state; return { budget: s.budget, traps: s.traps.length, zombies: s.zombies.actors.map(a => a.kind + ':' + a.state), survival: s.survival.actors.map(a => a.ref + ':' + a.state) }; })()`)));
  // Walk into the claymore's cone: teleport just in front of it.
  const clay = at(200, 0); await evaluate(`${K}.teleport(${JSON.stringify([clay[0] - Math.cos(cam.yaw) * 120, clay[1] - Math.sin(cam.yaw) * 120, clay[2]])})`);
  await sleep(1500);
  log('events', JSON.stringify(await evaluate('window.__directorEvents')));
  log('player', JSON.stringify(await evaluate(`${K}.health()`)));
}
