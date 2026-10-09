// SURViVAL on Nuketown up to wave 6: the two attack choppers (static cobra
// model flown by script) orbit and fire; screenshot, then shoot them down.
//   node tools/ai-browser-run.mjs tools/ai-scenario-nuketown-chopper.mjs --channel SURViVAL
export default async function ({ evaluate, screenshot, sleep, log, key }) {
  const S = 'window.__codCitySurvival', M = 'window.__codCityMp';
  for (let i = 0; i < 30 && !(await evaluate(`!!${S}`)); i++) await sleep(500);
  const st = () => evaluate(`(() => { const s = ${S}.state; return { wave: s.wave, phase: s.phase, alive: s.alive, kinds: s.actors.filter(a => a.state !== 'dead').map(a => a.kind + ':' + a.pos.join(',')) }; })()`);
  const end = Date.now() + 6 * 60 * 1000;
  while (Date.now() < end) {
    const s = await st();
    if (s.wave === 6 && s.kinds.some(k => k.startsWith('chopper'))) break;
    if (s.phase === 'intermission') { await key('KeyE'); await sleep(120); await key('KeyE', false); }
    else await evaluate(`(() => { for (const a of ${S}.state.actors) if (a.state !== 'dead' && a.kind !== 'chopper') ${S}.damageActor(a.handle ?? a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); })()`);
    await sleep(600);
  }
  // Let them arrive and open fire; face the nearest one (camera yaw is radians, mouse x moves it).
  // Screenshot as soon as both are on station.
  for (let i = 0; i < 30; i++) { if (await evaluate(`${S}.state.actors.filter(a => a.kind === 'chopper').every(a => a.pos[2] > 300)`)) break; await sleep(500); }
  await sleep(2500);
  log('wave 6', JSON.stringify(await st()), 'player', JSON.stringify(await evaluate(`${M}.state().player.position.map(Math.round)`)), 'health', await evaluate(`${M}.state().health`));
  const aim = await evaluate(`(() => { const p = ${M}.state().player.position, h = ${S}.state.actors.find(a => a.kind === 'chopper' && a.state !== 'dead'); if (!h) return null; return { yaw: Math.atan2(h.pos[1] - p[1], h.pos[0] - p[0]), pitch: Math.atan2(h.pos[2] - p[2] - 60, Math.hypot(h.pos[0] - p[0], h.pos[1] - p[1])) }; })()`);
  log('aim', JSON.stringify(aim), 'camera', JSON.stringify(await evaluate(`${M}.state().camera`)));
  if (aim) {
    for (let k = 0; k < 10; k++) { const c = await evaluate(`${M}.state().camera`); let d = aim.yaw - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const dp = -aim.pitch - (c.pitch ?? 0); // camera pitch: negative looks up if (Math.abs(d) < .02 && Math.abs(dp) < .02) break;
      await evaluate(`document.dispatchEvent(new MouseEvent('mousemove', { movementX: ${-d / .001925 / 2}, movementY: ${dp / .001925 / 2}, bubbles: true }))`); await sleep(150); }
    log('camera after aim', JSON.stringify(await evaluate(`${M}.state().camera`)));
  }
  await screenshot('survival-nuketown-chopper');
  const fired = await evaluate(`${M}.state().health`); log('player health under fire', fired);
  for (let i = 0; i < 20; i++) { const hs = await evaluate(`${S}.state.actors.filter(a => a.kind === 'chopper' && a.state !== 'dead').map(a => a.handle ?? a.id)`); if (!hs.length) break; for (const h of hs) await evaluate(`${S}.damageActor(${h}, { amount: 400, mod: 'MOD_RIFLE_BULLET' })`); await sleep(300); }
  await sleep(1200); await screenshot('survival-nuketown-chopper-down');
  log('after', JSON.stringify(await st()));
}
