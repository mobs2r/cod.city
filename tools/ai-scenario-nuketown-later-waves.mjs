// SURViVAL later waves on Nuketown: jump (debugStartWave) to waves with the
// special enemies, show each one in front of the camera with its real model,
// watch it act, then clear the wave. Martyrdom (7), chemical (13), claymore
// planters, dog_splode (8), juggernauts (9, 12, 17).
//   node tools/ai-browser-run.mjs tools/ai-scenario-nuketown-later-waves.mjs --channel SURViVAL
export default async function ({ evaluate, screenshot, sleep, log }) {
  const S = 'window.__codCitySurvival', M = 'window.__codCityMp';
  for (let i = 0; i < 30 && !(await evaluate(`!!${S}`)); i++) await sleep(500);
  await evaluate(`(() => { window.__events = []; const ai = ${S}; return true; })()`);
  const st = () => evaluate(`(() => { const s = ${S}.state; return { wave: s.wave, phase: s.phase, alive: s.alive, refs: [...new Set(s.actors.filter(a => a.state !== 'dead').map(a => a.ref))], health: ${M}.state().health }; })()`);
  const killAll = (except = '') => evaluate(`(() => { for (const a of ${S}.state.actors) if (a.state !== 'dead' && !${JSON.stringify(except)}.split(',').includes(a.ref)) ${S}.damageActor(a.handle ?? a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); })()`);
  // Place one actor 260 ahead of the camera facing the player (camera yaw is radians).
  const show = (type, dist = 260, side = 0) => evaluate(`(() => { const s = ${M}.state(), y = s.camera?.yaw ?? 0, p = s.player.position; return ${S}.spawnActor({ type: '${type}', origin: [p[0] + Math.cos(y) * ${dist} - Math.sin(y) * ${side}, p[1] + Math.sin(y) * ${dist} + Math.cos(y) * ${side}, p[2]], yaw: y * 180 / Math.PI + 180 }); })()`);
  const frames = async () => evaluate(`new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); })`);
  for (const [wave, refs] of [[7, ['martyrdom']], [8, ['dog_splode']], [9, ['jug_regular']], [12, ['jug_riotshield', 'jug_regular']], [13, ['chemical']], [17, ['jug_riotshield']]]) {
    await evaluate(`${S}.debugStartWave(${wave})`);
    // Wait for the wave's specials to appear on their own.
    // (Up to ~6 s: long waits let martyrdom/exploding-dog kills near the player end the run.)
    let s = null; for (let i = 0; i < 15; i++) { s = await st(); if (s.wave === wave && refs.some(r => s.refs.includes(r))) break; if (s.phase !== 'wave') { await sleep(500); continue; } await killAll(refs.join(',')); await sleep(400); }
    if (s.phase === 'over') throw new Error('The player died at wave ' + wave);
    log(`wave ${wave}`, JSON.stringify(s), 'fps', await frames());
    // Kill the wave's own (off-screen) specials, then show one in view.
    await killAll();
    // Explosive types (martyrdom C4, exploding dogs) blow up where they die: show them out at 450 and kill them before they close.
    const explosive = /martyrdom|splode/.test(refs[0]);
    await show(refs[0], explosive ? 450 : 260); await sleep(explosive ? 500 : 1800);
    await screenshot(`survival-wave${wave}-${refs[0]}`);
    if (explosive) await killAll();
    // Clear the wave: everything, including what is still to come.
    for (let i = 0; i < 120; i++) { const x = await st(); if (x.phase === 'intermission' || x.wave !== wave) break; await killAll(); await sleep(300); }
    log(`  cleared`, JSON.stringify(await st()));
  }
  // Claymore planters (DiRECTOR / table type): one walks in, plants, and the claymore trips.
  await evaluate(`${S}.debugStartWave(10)`); await sleep(500); await killAll();
  await evaluate(`window.__claymore = ${S}.spawnActor({ type: 'claymore', origin: (() => { const s = ${M}.state(), y = s.camera?.yaw ?? 0, p = s.player.position; return [p[0] + Math.cos(y) * 600, p[1] + Math.sin(y) * 600, p[2]]; })() })`);
  await sleep(6000); await screenshot('survival-claymore-planter');
  log('claymore planter', JSON.stringify(await st()));
}
