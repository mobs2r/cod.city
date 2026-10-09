// Scenario for tools/ai-browser-run.mjs: one Kino match end to end.
// Zombies spawn and walk to windows, tear boards, climb in, chase, hit, die
// (killed through the AI's damage path), rounds advance past 2, then the
// player stands still without Quick Revive until the game ends.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-rounds.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  await evaluate(`window.__aiFace = async (target) => { for (let k = 0; k < 8; k++) { const y = window.__codCityKino.state().camera?.yaw; if (y === undefined) { await new Promise(r => setTimeout(r, 200)); continue; } let d = target - y; d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) < .01) break; document.dispatchEvent(new MouseEvent('mousemove', { movementX: -d / .001925 / 2, bubbles: true })); await new Promise(r => setTimeout(r, 120)); } return window.__codCityKino.state().camera?.yaw }`);
  await evaluate(`window.__aiDefend = (radius, states) => { clearInterval(window.__aiDefender); if (!radius) return; window.__aiDefender = setInterval(() => { const Z = window.__codCityZombies, p = window.__codCityKino.state().player.position; for (const a of Z.state.actors) if (states.includes(a.state) && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < radius) Z.damageActor(a.handle ?? a.id, { amount: 99999, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' }); }, 150); }`);
  await evaluate(`window.__aiDefend(72, ['chase', 'melee'])`);
  const state = () => evaluate('window.__codCityZombies.state');
  const summary = s => `round ${s.round} ${s.phase} spawned ${s.spawned}/${s.total} alive ${s.alive} killed ${s.killed} health ${s.health} delay ${s.spawnDelay}`;

  // 1. Tearing boards, seen from inside the window.
  let target = null;
  for (let i = 0; i < 120 && !target; i++) { const s = await state(); target = s.actors.find(a => a.state === 'tear' && a.handle); if (!target) await sleep(500); }
  if (!target) throw new Error('No zombie reached a window.');
  const w = await evaluate(`window.__codCityKino.windows()[${target.window}]`);
  const yaw = w.angles[1] * Math.PI / 180, inside = [w.trigger[0] + Math.cos(yaw) * 100, w.trigger[1] + Math.sin(yaw) * 100, w.trigger[2] + 4];
  log('watching window', target.window, w.name, 'zombie', target.id);
  await evaluate(`window.__codCityKino.teleport(${JSON.stringify(inside)})`); await evaluate(`window.__aiFace(${yaw + Math.PI})`);
  await sleep(1500); await screenshot('kino-01-tearing-boards');
  // 2. Climbing in.
  for (let i = 0; i < 240; i++) { const z = (await state()).actors.find(a => a.id === target.id); if (!z || z.state === 'traverse') break; await sleep(100); }
  await sleep(700); await screenshot('kino-02-mantle');
  // 3. Chase, 4. hit and death.
  for (let i = 0; i < 100; i++) { const z = (await state()).actors.find(a => a.id === target.id); if (!z || z.state === 'chase') break; await sleep(100); }
  await sleep(400); await screenshot('kino-03-chase');
  for (let i = 0; i < 200; i++) { const s = await state(); if (s.actors.some(a => a.state === 'dead')) break; await sleep(100); }
  await sleep(500); await screenshot('kino-04-death');
  log('after first kill', JSON.stringify({ points: await evaluate('window.__codCityKino.state().points'), health: await evaluate('window.__codCityKino.health()') }), summary(await state()));
  // 5. Clear rounds until round 3 starts.
  await evaluate(`window.__aiDefend(1e9, ['to_window', 'window_wait', 'tear', 'mantle_in', 'traverse', 'chase', 'melee', 'rise'])`);
  const seen = new Set();
  for (let i = 0; i < 400; i++) { const s = await state(); if (!seen.has(s.round + s.phase)) { seen.add(s.round + s.phase); log(summary(s)); } if (s.round >= 3) break; await sleep(500); }
  await sleep(800); await screenshot('kino-05-round-3');
  // 6. Game over: no defender, no Quick Revive.
  await evaluate(`window.__aiDefend(0)`);
  for (let i = 0; i < 600; i++) { const s = await state(); if (s.phase === 'over') break; if (i % 40 === 0) log(summary(s), 'player', JSON.stringify(await evaluate('window.__codCityKino.health()'))); await sleep(500); }
  const end = await state(); log('end', summary(end));
  await sleep(500); await screenshot('kino-06-game-over');
  if (end.phase !== 'over' || end.round < 3) throw new Error('Scenario did not reach round 3 and game over.');
}
