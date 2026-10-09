// Kino playtest: five rounds from the spawn room with a defender that kills
// zombies once they are inside and close (as a player would), watching for
// stuck zombies, stacking, round pacing and points; then game over must
// freeze everything.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-playtest.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  const Z = 'window.__codCityZombies', K = 'window.__codCityKino';
  // Defender: zombies in chase/melee within 260 for over 1.5 s die (headshot), like a player clearing the room.
  await evaluate(`(() => { window.__seen = new Map(); window.__defend = setInterval(() => { const p = ${K}.state().player.position, now = performance.now();
    for (const a of ${Z}.state.actors) { if (!['chase', 'melee'].includes(a.state)) { window.__seen.delete(a.id); continue; }
      if (!window.__seen.has(a.id)) window.__seen.set(a.id, now);
      if (Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 260 && now - window.__seen.get(a.id) > 1500) ${Z}.damageActor(a.handle ?? a.id, { amount: 99999, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' }); } }, 200); return true; })()`);
  // Watchdog: per zombie, distance moved in the last 8 s while it should be moving; closest pair.
  await evaluate(`(() => { window.__watch = { stuck: new Map(), minPair: Infinity, worstPair: null, samples: [] }; window.__watchT = setInterval(() => { const w = window.__watch, s = ${Z}.state, now = performance.now();
    const live = s.actors.filter(a => a.state !== 'dead');
    for (const a of live) { const h = w.samples.find(x => x.id === a.id); if (!h) { w.samples.push({ id: a.id, pos: a.pos, at: now, state: a.state }); continue; }
      if (['chase', 'to_window'].includes(a.state) && h.state === a.state && now - h.at > 8000) { if (Math.hypot(a.pos[0] - h.pos[0], a.pos[1] - h.pos[1]) < 24) w.stuck.set(a.id, { state: a.state, pos: a.pos, anim: a.anim, window: a.window }); h.pos = a.pos; h.at = now; }
      if (h.state !== a.state) { h.state = a.state; h.pos = a.pos; h.at = now; } }
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) { const a = live[i], b = live[j]; if (['rise', 'traverse'].includes(a.state) || ['rise', 'traverse'].includes(b.state) || Math.abs(a.pos[2] - b.pos[2]) > 48) continue;
      const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]); if (d < w.minPair) { w.minPair = d; w.worstPair = [a.state, b.state, a.pos, b.pos]; } } }, 500); return true; })()`);
  const st = () => evaluate(`(() => { const s = ${Z}.state; return { round: s.round, phase: s.phase, spawned: s.spawned, total: s.total, alive: s.alive, killed: s.killed, health: s.health, delay: s.spawnDelay, points: ${K}.state().points }; })()`);
  let last = '', roundStart = Date.now(), shots = 0;
  const end = Date.now() + 14 * 60 * 1000;
  while (Date.now() < end) {
    const s = await st(), key = s.round + s.phase;
    if (key !== last) { log(`round ${s.round} ${s.phase} spawned ${s.spawned}/${s.total} alive ${s.alive} killed ${s.killed} hp ${s.health} delay ${s.delay} points ${s.points} (+${((Date.now() - roundStart) / 1000).toFixed(0)} s)`); last = key; if (s.phase !== 'intermission') roundStart = Date.now(); }
    if (s.round >= 2 && shots === 0 && s.alive >= 3) { shots++; await screenshot('kino-playtest-round2'); }
    if (s.round >= 4 && shots === 1 && s.alive >= 4) { shots++; await screenshot('kino-playtest-round4'); }
    if (s.round >= 6) break;
    await sleep(1000);
  }
  const w = await evaluate(`(() => { const w = window.__watch; return { stuck: [...w.stuck.entries()], minPair: Math.round(w.minPair * 10) / 10, worstPair: w.worstPair }; })()`);
  log('watch', JSON.stringify(w));
  // Game over: the defender stops; the player has no Quick Revive.
  await evaluate('clearInterval(window.__defend)');
  for (let i = 0; i < 300; i++) { const s = await st(); if (s.phase === 'over') break; await sleep(500); }
  const a1 = await evaluate(`JSON.stringify(${Z}.state.actors.map(a => a.pos))`); const s1 = await st(); await sleep(3000);
  const a2 = await evaluate(`JSON.stringify(${Z}.state.actors.map(a => a.pos))`); const s2 = await st();
  log('game over', JSON.stringify(s1), 'frozen', a1 === a2, 'spawned unchanged', s1.spawned === s2.spawned, 'hud', await evaluate(`(document.body.innerText.match(/Game Over[^\\n]*/) || [null])[0]`));
  await screenshot('kino-playtest-game-over');
  await evaluate('clearInterval(window.__watchT)');
}
