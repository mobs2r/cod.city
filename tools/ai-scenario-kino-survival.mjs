// Scenario for tools/ai-browser-run.mjs: Survival AI on the live Kino match
// (stand-in map) before the game has a survival mode. The zombies AI is
// paused and survival-ai.mjs is started with the same world (real native
// traces, player, scene and actor service), stepped at 60 Hz.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-survival.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  await evaluate(`(async () => {
    const Z = window.__codCityZombies; Z.debugPause(true);
    const mod = await import('/web/game/ai/survival-ai.mjs'), data = await mod.loadSurvivalData('zombie_theater');
    const events = window.__survivalEvents = [];
    const world = { ...Z.debugWorld, aiData: data, emit: (e, d) => { events.push([e, d?.wave ?? null]); Z.debugWorld.emit?.(e, d); } };
    const ai = await mod.createAI(world, { startDelay: 1, intermission: 8 });
    let last = performance.now(), acc = 0;
    window.__survivalTimer = setInterval(() => { const now = performance.now(); acc += Math.min(.25, (now - last) / 1000); last = now; while (acc >= 1 / 60) { ai.step(1 / 60); acc -= 1 / 60; } }, 8);
    const frame = () => { ai.render(1 / 60); requestAnimationFrame(frame); }; requestAnimationFrame(frame);
    return true;
  })()`);
  const S = 'window.__codCitySurvival', K = 'window.__codCityKino';
  const state = () => evaluate(`${S}.state`);
  // Watch the first squad come in and shoot (the player stands still at the spawn).
  let shot = false;
  for (let i = 0; i < 160; i++) {
    const s = await state(), hp = await evaluate(`${K}.health()`);
    if (i % 10 === 0) log('wave', s.wave, s.phase, 'alive', s.alive, 'player', JSON.stringify(hp), s.actors.map(a => `${a.ref}:${a.state}`).join(' '));
    const engaged = s.actors.find(a => a.state === 'engage' || a.state === 'move');
    if (!shot && engaged && hp.health < hp.maxHealth) {
      const p = await evaluate(`${K}.state().player.position`), yaw = Math.atan2(engaged.pos[1] - p[1], engaged.pos[0] - p[0]);
      await evaluate(`(async () => { for (let k = 0; k < 8; k++) { const y = ${K}.state().camera?.yaw; let d = ${yaw} - y; d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) < .01) break; document.dispatchEvent(new MouseEvent('mousemove', { movementX: -d / .001925 / 2, bubbles: true })); await new Promise(r => setTimeout(r, 100)); } })()`);
      await sleep(300); await screenshot('survival-01-infantry-firing'); shot = true;
    }
    if (hp.downed || s.phase === 'over') break;
    // Keep the player alive: kill anything within 250 units.
    await evaluate(`(() => { const p = ${K}.state().player.position; for (const a of ${S}.state.actors) if (a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 250) ${S}.damageActor(a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); })()`);
    if (s.wave >= 2 && s.phase === 'wave') break;
    await sleep(500);
  }
  // Clear wave 1 to see the wave flow.
  for (let i = 0; i < 120; i++) {
    await evaluate(`(() => { for (const a of ${S}.state.actors) if (a.state !== 'dead') ${S}.damageActor(a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); })()`);
    const s = await state(); if (s.wave >= 2) break; await sleep(500);
  }
  log('events', JSON.stringify(await evaluate('window.__survivalEvents.filter(e => !/^ai_/.test(e[0]))')));
  log('fire events', await evaluate(`window.__survivalEvents.filter(e => e[0] === 'ai_fire').length`), 'grenades', await evaluate(`window.__survivalEvents.filter(e => e[0] === 'ai_grenade').length`));
  await screenshot('survival-02-wave-2');
}
