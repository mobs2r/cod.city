// SURViVAL waves 1-3 on whichever multiplayer map was launched (--map survival=SC7E52:<id>):
// the AI must key its pack off world.mapId, squads must reach the player, the
// box gets placed, and Ready (E) skips the intermissions.
//   node tools/ai-browser-run.mjs tools/ai-scenario-survival-waves13.mjs --channel SURViVAL --map survival=SC7E52:mp_mountain
export default async function ({ evaluate, screenshot, sleep, log, key }) {
  const S = 'window.__codCitySurvival', M = 'window.__codCityMp';
  for (let i = 0; i < 40 && !(await evaluate(`!!${S}`)); i++) await sleep(500);
  if (!(await evaluate(`!!${S}`))) throw new Error('Survival AI did not start: ' + JSON.stringify(await evaluate(`${M}?.report ?? null`)));
  const map = await evaluate(`${M}.report.map`); log('map', map, 'box', !!(await evaluate(`${M}.state().box?.activeChest`)));
  const st = () => evaluate(`(() => { const s = ${S}.state, p = ${M}.state().player.position; return { wave: s.wave, phase: s.phase, alive: s.alive, health: ${M}.state().health, nearest: Math.round(Math.min(Infinity, ...s.actors.filter(a => a.state !== 'dead').map(a => Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1])))) }; })()`);
  // Defender: enemies that come within 700 die (a player holding the area); the rest must close in.
  await evaluate(`(() => { window.__d = setInterval(() => { const p = ${M}.state().player.position; for (const a of ${S}.state.actors) if (a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 700) ${S}.damageActor(a.handle ?? a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); }, 300); return true; })()`);
  let shot = false; const t0 = Date.now();
  for (let i = 0; i < 600; i++) {
    const s = await st();
    if (s.phase === 'over') throw new Error(`${map}: the player died on wave ${s.wave}`);
    if (!shot && s.wave >= 1 && s.alive >= 2 && s.nearest < 1400) {
      // Look at the nearest enemy (camera yaw is radians) for the screenshot.
      const aim = await evaluate(`(() => { const p = ${M}.state().player.position, a = ${S}.state.actors.filter(x => x.state !== 'dead').sort((x, y) => Math.hypot(x.pos[0] - p[0], x.pos[1] - p[1]) - Math.hypot(y.pos[0] - p[0], y.pos[1] - p[1]))[0]; return a ? Math.atan2(a.pos[1] - p[1], a.pos[0] - p[0]) : null; })()`);
      if (aim !== null) for (let k = 0; k < 6; k++) { const c = await evaluate(`${M}.state().camera`); let d = aim - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) < .03) break; await evaluate(`document.dispatchEvent(new MouseEvent('mousemove', { movementX: ${-d / .001925 / 2}, bubbles: true }))`); await sleep(120); }
      await screenshot(`survival-${map}-wave${s.wave}`); shot = true;
    }
    if (s.phase === 'intermission') { log(`wave ${s.wave} cleared at ${Math.round((Date.now() - t0) / 1000)} s, health ${s.health}`); if (s.wave >= 3) break; await key('KeyE'); await sleep(120); await key('KeyE', false); }
    await sleep(500);
  }
  await evaluate('clearInterval(window.__d)');
  log('final', JSON.stringify(await st()));
}
