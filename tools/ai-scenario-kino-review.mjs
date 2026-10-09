// Kino review, rounds 1-8 in the browser: screenshots of a riser, a window tear, an attack
// and a dog round; per round the run cycles in use and the measured chase speed (units/s),
// round time, points; stuck zombies (10 s). For comparing against BO1 behaviour.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-review.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  const Z = 'window.__codCityZombies', K = 'window.__codCityKino';
  for (let i = 0; i < 30 && !(await evaluate(`!!${Z}`)); i++) await sleep(500);
  const face = async target => { for (let k = 0; k < 10; k++) { const s = await evaluate(`${K}.state()`), p = s.player.position, c = s.camera; if (!c) return; const yaw = Math.atan2(target[1] - p[1], target[0] - p[0]), pitch = -Math.atan2(target[2] + 40 - p[2] - 60, Math.hypot(target[0] - p[0], target[1] - p[1])); let d = yaw - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const dp = pitch - (c.pitch ?? 0); if (Math.abs(d) < .03 && Math.abs(dp) < .03) return; await evaluate(`document.dispatchEvent(new MouseEvent('mousemove', { movementX: ${-d / .001925 / 2}, movementY: ${dp / .001925 / 2}, bubbles: true }))`); await sleep(110); } };
  // Defender (the player shooting): chase/melee zombies within 300 die 2 s after reaching chase.
  await evaluate(`(() => { window.__seen = new Map(); window.__speed = []; window.__prev = new Map(); window.__d = setInterval(() => { const p = ${K}.state().player.position, now = performance.now();
    for (const a of ${Z}.state.actors) { if (a.state === 'dead') continue;
      const q = window.__prev.get(a.id); if (q && a.state === 'chase' && q.state === 'chase') { const v = Math.hypot(a.pos[0] - q.pos[0], a.pos[1] - q.pos[1]) / ((now - q.t) / 1000); if (v > 1 && v < 600) window.__speed.push([${Z}.state.round, a.cycle, v]); } window.__prev.set(a.id, { pos: a.pos, state: a.state, t: now });
      if (!['chase', 'melee'].includes(a.state)) { window.__seen.delete(a.id); continue; }
      if (!window.__seen.has(a.id)) window.__seen.set(a.id, now);
      if (Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 300 && now - window.__seen.get(a.id) > 2000) ${Z}.damageActor(a.handle ?? a.id, { amount: 99999, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' }); } }, 250); return true; })()`);
  const shots = new Set(); let last = '', roundStart = Date.now();
  const want = { rise: 'kino-review-riser', tear: 'kino-review-window-tear', melee: 'kino-review-attack' };
  const end = Date.now() + 22 * 60 * 1000;
  while (Date.now() < end) {
    const s = await evaluate(`(() => { const s = ${Z}.state; return { round: s.round, phase: s.phase, total: s.total, spawned: s.spawned, alive: s.alive, actors: s.actors.filter(a => a.state !== 'dead').map(a => ({ id: a.id, kind: a.kind, state: a.state, pos: a.pos, cycle: a.cycle, anim: a.anim })), points: ${K}.state().points, health: ${K}.health().health }; })()`);
    const key = s.round + s.phase;
    if (key !== last) {
      if (s.phase === 'intermission') {
        const sp = await evaluate(`(() => { const r = ${Z}.state.round, m = {}; for (const [rr, c, v] of window.__speed) if (rr === r) (m[c] ??= []).push(v); window.__speed = window.__speed.filter(x => x[0] !== r); return Object.fromEntries(Object.entries(m).map(([c, l]) => [c, Math.round(l.sort((a, b) => a - b)[Math.floor(l.length / 2)])])); })()`);
        log(`round ${s.round} done in ${Math.round((Date.now() - roundStart) / 1000)} s, total ${s.total}, median chase speed by cycle ${JSON.stringify(sp)}, points ${s.points}, health ${s.health}`);
      } else roundStart = Date.now();
      last = key;
    }
    for (const [state, name] of Object.entries(want)) if (!shots.has(state)) { const a = s.actors.find(x => x.state === state && x.kind === 'zombie'); if (a) { shots.add(state); await face(a.pos); await sleep(250); await screenshot(name); log(name, a.anim); } }
    if (!shots.has('dog') && s.actors.some(a => a.kind === 'dog')) { const a = s.actors.find(x => x.kind === 'dog'); shots.add('dog'); await face(a.pos); await sleep(250); await screenshot('kino-review-dog'); }
    if (s.phase === 'over') { log('game over at round', s.round); break; }
    if (s.round >= 9) break;
    await sleep(700);
  }
  await evaluate('clearInterval(window.__d)');
}
