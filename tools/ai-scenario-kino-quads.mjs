// Scenario for tools/ai-browser-run.mjs: turn the power on at the original
// switch (E), wait for curtains_done, then watch quads come off the foyer roof.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-quads.mjs
export default async function ({ evaluate, screenshot, sleep, log, key }) {
  const K = 'window.__codCityKino', Z = 'window.__codCityZombies';
  await evaluate(`window.__aiFace = async (target, pitch = 0) => { for (let k = 0; k < 8; k++) { const c = ${K}.state().camera; if (!c) { await new Promise(r => setTimeout(r, 200)); continue; } let d = target - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const dp = pitch - c.pitch; if (Math.abs(d) < .01 && Math.abs(dp) < .01) break; document.dispatchEvent(new MouseEvent('mousemove', { movementX: -d / .001925 / 2, movementY: dp / .001925 / 2, bubbles: true })); await new Promise(r => setTimeout(r, 120)); } return ${K}.state().camera }`);
  // Keep regular zombies off the player while testing.
  await evaluate(`window.__aiKillZ = true; setInterval(() => { if (!window.__aiKillZ) return; const p = ${K}.state().player.position; for (const a of ${Z}.state.actors) if (a.kind !== 'quad' && a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 400) ${Z}.damageActor(a.handle ?? a.id, { amount: 1e6, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' }); }, 200)`);
  const power = await evaluate(`${K}.interactables().find(i => i.kind === 'power')`);
  if (!power) throw new Error('No power interactable.');
  // Stand 60 units off the switch, face it, hold E.
  const start = await evaluate(`${K}.state().player.position`);
  for (const [dx, dy] of [[60, 0], [-60, 0], [0, 60], [0, -60], [45, 45], [-45, 45], [45, -45], [-45, -45]]) {
    try { await evaluate(`${K}.teleport(${JSON.stringify([power.origin[0] + dx, power.origin[1] + dy, power.origin[2]])})`); } catch { continue; }
    await sleep(300);
    const p = await evaluate(`${K}.state().player.position`), yaw = Math.atan2(power.origin[1] - p[1], power.origin[0] - p[0]), pitch = Math.atan2(power.origin[2] - (p[2] + 60), Math.hypot(power.origin[0] - p[0], power.origin[1] - p[1]));
    await evaluate(`window.__aiFace(${yaw}, ${pitch})`); await sleep(200);
    const focus = await evaluate(`${K}.state().focus`);
    if (focus) { log('focus', focus); await key('KeyE', true); await sleep(400); await key('KeyE', false); await sleep(500); if ((await evaluate(`${K}.power()`)).on) break; }
  }
  const on = (await evaluate(`${K}.power()`)).on; log('power', on);
  if (!on) { log('power switch not reachable from here; marking curtains_done through the loopback test hook'); await evaluate(`${Z}.debugCurtainsDone()`); }
  await screenshot('kino-10-power-on');
  // Back to the foyer; wait for the curtains and the quads.
  await evaluate(`${K}.teleport(${JSON.stringify(start)})`);
  let quad = null;
  for (let i = 0; i < 240 && !quad; i++) { const s = await evaluate(`${Z}.state`); if (i % 20 === 0) log('round', s.round, 'curtains', s.curtainsDone, 'quad round', s.specialQuadRound, s.actors.filter(a => a.kind === 'quad').map(a => a.state + '@' + a.pos).join(' ')); quad = s.actors.find(a => a.kind === 'quad' && a.state === 'chase' && a.handle); await sleep(500); }
  if (!quad) throw new Error('No quad reached the floor.');
  // Look at it and wait for it to close in.
  for (let i = 0; i < 40; i++) {
    const s = await evaluate(`${Z}.state`), q = s.actors.find(a => a.id === quad.id); if (!q || q.state === 'dead') break;
    const p = await evaluate(`${K}.state().player.position`); if (Math.hypot(q.pos[0] - p[0], q.pos[1] - p[1]) < 400) { await evaluate(`window.__aiFace(${Math.atan2(q.pos[1] - p[1], q.pos[0] - p[0])}, 0)`); await sleep(200); await screenshot('kino-11-quad'); break; }
    await sleep(500);
  }
  const s = await evaluate(`${Z}.state`), q = s.actors.find(a => a.id === quad.id);
  if (q) { log('kill quad', JSON.stringify(await evaluate(`${Z}.damageActor(${q.handle}, { amount: 1e6, hitLocation: 'torso_upper', mod: 'MOD_RIFLE_BULLET', weapon: 'm1911_zm' })`))); await sleep(300); await screenshot('kino-12-quad-gas'); }
}
