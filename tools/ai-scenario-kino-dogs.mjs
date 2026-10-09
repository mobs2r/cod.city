// Scenario for tools/ai-browser-run.mjs: powerup models, then a hellhound
// round (forced to round 2), Max Ammo from the last dog, back to zombies.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-dogs.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  await evaluate(`window.__aiDefend = (radius, states) => { clearInterval(window.__aiDefender); if (!radius) return; window.__aiDefender = setInterval(() => { const Z = window.__codCityZombies, p = window.__codCityKino.state().player.position; for (const a of Z.state.actors) if (states.includes(a.state) && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < radius) Z.damageActor(a.handle ?? a.id, { amount: 1e6, hitLocation: 'torso_upper', mod: 'MOD_RIFLE_BULLET', weapon: 'm1911_zm' }); }, 150); }`);
  const state = () => evaluate('window.__codCityZombies.state');
  await evaluate('window.__codCityZombies.debugNextDogRound(2)');
  // Powerup models in front of the player.
  const p = await evaluate('window.__codCityKino.state().player.position'), yaw = await evaluate('window.__codCityKino.state().camera.yaw');
  const names = ['insta_kill', 'double_points', 'nuke', 'full_ammo', 'carpenter', 'fire_sale'];
  for (const [i, n] of names.entries()) { const side = (i - 2.5) * 22, o = [p[0] + Math.cos(yaw) * 140 - Math.sin(yaw) * side, p[1] + Math.sin(yaw) * 140 + Math.cos(yaw) * side, p[2] - 10]; await evaluate(`window.__codCityZombies.debugDropPowerup(${JSON.stringify(n)}, ${JSON.stringify(o)})`); }
  await sleep(1200); await screenshot('kino-07-powerup-models');
  log('powerups', JSON.stringify((await state()).powerups.active.map(x => x.name)));
  // Clear round 1, then watch the dog round.
  await evaluate(`window.__aiDefend(1e9, ['to_window', 'window_wait', 'tear', 'mantle_in', 'traverse', 'chase', 'melee', 'rise'])`);
  for (let i = 0; i < 200; i++) { const s = await state(); if (s.round === 2) break; await sleep(500); }
  await evaluate(`window.__aiDefend(0)`);
  log('round 2', JSON.stringify(await state().then(s => ({ total: s.total, health: s.health }))));
  let shot = false;
  for (let i = 0; i < 200; i++) {
    const s = await state(), dog = s.actors.find(a => a.state === 'chase' || a.state === 'melee');
    if (dog && !shot) { await sleep(500); await screenshot('kino-08-hellhound'); shot = true; log('dog', JSON.stringify(dog), 'player', JSON.stringify(await evaluate('window.__codCityKino.health()'))); await evaluate(`window.__aiDefend(140, ['chase', 'melee'])`); }
    if (s.round >= 3) break;
    if (s.phase === 'intermission' && s.powerups.active.some(x => x.name === 'full_ammo')) { log('max ammo dropped by the last dog'); }
    await sleep(500);
  }
  const s = await state(); log('end', JSON.stringify({ round: s.round, phase: s.phase, health: s.health, total: s.total }));
  if (s.round < 3) throw new Error('Dog round did not finish.');
}
