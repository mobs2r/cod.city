// SURViVAL waves 1-10 on the launched map (--map survival=SC7E52:<id>): the
// player holds an original spawn, kills what closes within 700 or engages him
// (choppers once on station), presses Ready (E) at each intermission, and
// screenshots the soldier (wave 1), dogs (3), the chopper (6) and the
// juggernaut (9) with the camera turned to them. Reports per wave: time,
// kinds seen, models (handles) attached, health.
//   node tools/ai-browser-run.mjs tools/ai-scenario-survival-waves10.mjs --channel SURViVAL --map survival=SC7E52:mp_cosmodrome
export default async function ({ evaluate, screenshot, sleep, log, key }) {
  const S = 'window.__codCitySurvival', M = 'window.__codCityMp';
  for (let i = 0; i < 40 && !(await evaluate(`!!${S}`)); i++) await sleep(500);
  if (!(await evaluate(`!!${S}`))) throw new Error('Survival AI did not start: ' + JSON.stringify(await evaluate(`${M}?.report ?? null`)));
  const map = await evaluate(`${M}.report.map`); log('map', map);
  const st = () => evaluate(`(() => { const s = ${S}.state; return { wave: s.wave, phase: s.phase, alive: s.alive, health: ${M}.state().health, actors: s.actors.filter(a => a.state !== 'dead').map(a => ({ id: a.id, kind: a.kind, ref: a.ref, state: a.state, handle: a.handle, pos: a.pos })) }; })()`);
  await evaluate(`(() => { window.__born = new Map(); window.__d = setInterval(() => { const p = ${M}.state().player.position, now = performance.now(); for (const a of ${S}.state.actors) { if (a.state === 'dead') continue; if (!window.__born.has(a.id)) window.__born.set(a.id, now); const age = now - window.__born.get(a.id), d = Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]);
    if (window.__hold && window.__hold === a.id) continue;
    if ((a.kind === 'chopper' ? a.state === 'attack' && age > 9000 : ((d < 900 && age > 2000) || (a.state === 'engage' && age > 1500)))) ${S}.damageActor(a.handle ?? a.id, { amount: 1e6, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); } }, 250); return true; })()`);
  const aimAt = async a => { const p = await evaluate(`${M}.state().player.position`), yaw = Math.atan2(a.pos[1] - p[1], a.pos[0] - p[0]), pitch = -Math.atan2(a.pos[2] + 40 - p[2] - 60, Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]));
    for (let k = 0; k < 10; k++) { const c = await evaluate(`${M}.state().camera`); let d = yaw - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const dp = pitch - (c.pitch ?? 0); if (Math.abs(d) < .03 && Math.abs(dp) < .03) break; await evaluate(`document.dispatchEvent(new MouseEvent('mousemove', { movementX: ${-d / .001925 / 2}, movementY: ${dp / .001925 / 2}, bubbles: true }))`); await sleep(120); } };
  // Health-drop log (what was near, live grenades) for diagnosing deaths.
  await evaluate(`(() => { window.__log = []; let last = 100; setInterval(() => { const h = ${M}.state().health, p = ${M}.state().player.position; if (h !== last) { window.__log.push({ t: Math.round(performance.now()), wave: ${S}.state.wave, from: last, to: h, near: ${S}.state.actors.filter(a => a.state !== 'dead').map(a => a.ref + ':' + a.state + ':' + Math.round(Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]))).slice(0, 8), grenades: (${S}.grenades ?? []).map(g => g.kind + ':' + Math.round(Math.hypot(g.to[0] - p[0], g.to[1] - p[1])) + ':' + g.in.toFixed(1)) }); last = h; } }, 50); return true; })()`);
  // A player sees the grenade indicator and moves: a frag landing within 320 sends him to the nearest original
  // spawn point (always on the floor) at least 400 from it. Frags (inner 130) one-shot a player who stands still.
  await evaluate(`(() => { const spawns = (${S}.debugGraph?.nodes ?? []).map(n => n.origin).filter(o => Array.isArray(o) && o.length === 3); /* path nodes: on the floor */ window.__dodge = setInterval(() => { const p = ${M}.state().player.position;
    for (const g of ${S}.grenades ?? []) { if (g.kind !== 'frag' || Math.hypot(g.to[0] - p[0], g.to[1] - p[1]) > 320 || g.in > 2.6) continue;
      const to = spawns.filter(o => Math.hypot(o[0] - g.to[0], o[1] - g.to[1]) > 400).sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]))[0];
      if (to) { ${M}.teleport([to[0], to[1], to[2] + 4]); window.__dodges = (window.__dodges ?? 0) + 1; } break; } }, 150); return true; })()`);
  const WANT = { 1: 'soldier', 3: 'dog', 6: 'chopper', 9: 'juggernaut' }, shot = new Set(), seen = {}, t0 = Date.now(); let wave = 0, waveAt = Date.now();
  const maxWave = Number(process.env.SURVIVAL_WAVES ?? 10), deadline = Date.now() + maxWave * 150000;
  for (let i = 0; i < 2400 && Date.now() < deadline; i++) {
    const s = await st();
    if (s.phase === 'over') { for (const e of (await evaluate('window.__log ?? []')).slice(-4)) log(JSON.stringify(e)); log('ai hits', JSON.stringify(await evaluate('window.__codCitySurvival.debugDamage?.()')), 'dodges', await evaluate('window.__dodges ?? 0')); throw new Error(`${map}: the player died on wave ${s.wave}`); }
    if (s.wave !== wave) { wave = s.wave; waveAt = Date.now(); }
    if (s.phase === 'wave' && Date.now() - waveAt > 120000) throw new Error(`${map}: wave ${s.wave} did not end in 120 s (alive ${s.alive}: ${s.actors.map(a => a.ref + ':' + a.state).join(' ')})`);
    for (const a of s.actors) { const k = seen[s.wave] ??= {}; k[a.kind] = Math.max(k[a.kind] ?? 0, 0) + 0; (seen[s.wave].models ??= new Set()); if (a.handle !== null) seen[s.wave].models.add(a.kind); }
    const want = WANT[s.wave];
    if (want && !shot.has(s.wave)) {
      const a = s.actors.find(x => x.kind === want);
      if (a) {
        await evaluate(`window.__hold = ${a.id}`);
        // Wait for it to come into view range (choppers: on station).
        for (let k = 0; k < 12; k++) { const x = (await st()).actors.find(y => y.id === a.id); if (!x) break; const p = await evaluate(`${M}.state().player.position`); if ((want === 'chopper' ? x.state === 'attack' : Math.hypot(x.pos[0] - p[0], x.pos[1] - p[1]) < 1600)) { await aimAt(x); break; } await sleep(500); }
        await sleep(400); await screenshot(`survival-${map}-wave${s.wave}-${want}`); shot.add(s.wave);
        await evaluate('window.__hold = null');
      }
    }
    if (s.phase === 'intermission') {
      log(`wave ${s.wave} cleared in ${Math.round((Date.now() - waveAt) / 1000)} s, health ${s.health}, models: ${[...(seen[s.wave]?.models ?? [])].join('/')}`);
      if (s.wave >= maxWave) break;
      await key('KeyE'); await sleep(120); await key('KeyE', false); await sleep(800);
    }
    await sleep(500);
  }
  await evaluate('clearInterval(window.__d)');
  log('done', map, 'minutes', Math.round((Date.now() - t0) / 60000), 'final', JSON.stringify((({ wave, phase, health }) => ({ wave, phase, health }))(await st())));
}
