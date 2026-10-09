// SURViVAL on the Nuketown stand-in, as the game launches it (mp-adapter ->
// loadAIModule('survival') -> world.infantry soldiers and german_shepherd dogs).
//   node tools/ai-browser-run.mjs tools/ai-scenario-nuketown-survival.mjs --channel SURViVAL
// Waves 1-3 are cleared by script (damageActor, as the player's hits arrive);
// the intermission is skipped with the Ready key (E); the run ends in a down.
export default async function ({ evaluate, screenshot, sleep, log, key }) {
  const S = 'window.__codCitySurvival', M = 'window.__codCityMp';
  for (let i = 0; i < 30 && !(await evaluate(`!!${S}`)); i++) await sleep(500);
  if (!(await evaluate(`!!${S}`))) throw new Error('Survival AI did not start: ' + JSON.stringify(await evaluate(`${M}?.report ?? null`)));
  log('report', JSON.stringify(await evaluate(`(() => { const r = ${M}.report; return { map: r.map, aiMode: r.aiMode, ai: r.ai, box: r.box }; })()`)));
  // Keep the player alive while the waves are scripted.
  await evaluate(`(() => { const st = ${M}.state; window.__godmode = true; })()`);
  const st = () => evaluate(`(() => { const s = ${S}.state; return { wave: s.wave, phase: s.phase, alive: s.alive, squadsLeft: s.squadsLeft, kinds: [...new Set(s.actors.map(a => a.kind + ':' + a.ref))], handles: s.actors.filter(a => a.handle !== null).length, actors: s.actors.length }; })()`);
  const waitFor = async (cond, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { const s = await st(); if (await cond(s)) return s; await sleep(400); } throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await st())); };
  await waitFor(s => s.wave >= 1, 15000, 'wave 1');
  await sleep(1500);
  log('box', JSON.stringify(await evaluate(`${M}.state().box`)));
  // A soldier and a dog placed in view so the screenshot shows the real models.
  await evaluate(`(() => { const s = ${M}.state(), y = s.camera?.yaw ?? 0, face = y * 180 / Math.PI + 180, p = s.player.position; // camera yaw is radians
    const at = d => [p[0] + Math.cos(y) * d, p[1] + Math.sin(y) * d, p[2]];
    window.__showIds = [${S}.spawnActor({ type: 'regular', origin: at(260), yaw: face }), ${S}.spawnActor({ type: 'dog', origin: at(200).map((v, i) => i === 1 ? v + 60 : v), yaw: face })]; })()`);
  await sleep(900);
  log('wave 1', JSON.stringify(await st()));
  await screenshot('survival-nuketown-wave1');
  const seen = new Set();
  for (let w = 1; w <= 3; w++) {
    // Clear the wave: kill whatever is alive until every squad has spawned and died.
    const end = Date.now() + 240000;
    while (Date.now() < end) {
      const s = await st(); s.kinds.forEach(k => seen.add(k));
      if (s.wave > w || s.phase === 'intermission') break;
      if (w === 3 && s.kinds.some(k => k.startsWith('dog')) && !(await evaluate('!!window.__dogShot'))) {
        await evaluate('window.__dogShot = true');
        await evaluate(`(() => { const s = ${M}.state(), y = s.camera?.yaw ?? 0, p = s.player.position; for (const d of [180, 240]) ${S}.spawnActor({ type: 'dog', origin: [p[0] + Math.cos(y) * d, p[1] + Math.sin(y) * d + (d - 210), p[2]], yaw: y * 180 / Math.PI + 180 }); })()`); await sleep(900); await screenshot('survival-nuketown-wave3-dogs');
      }
      await evaluate(`(() => { for (const a of ${S}.state.actors) if (a.state !== 'dead') ${S}.damageActor(a.handle ?? a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET', weapon: 'ak47_mp' }); ${M}.state().health; })()`);
      await sleep(700);
    }
    const s = await st(); log('after wave', w, JSON.stringify(s), 'hud', JSON.stringify(await evaluate(`(() => { const h = ${M}.state().hud; return h && { wave: h.wave, intermission: h.intermission, unlocked: h.unlocked, summary: h.summary }; })()`)));
    if (s.phase !== 'intermission') throw new Error('wave ' + w + ' did not end');
    log('armory banner', await evaluate(`(document.body.innerText.match(/[^\\n]*armory unlocked[^\\n]*/i) || [null])[0]`));
    if (w === 1) await screenshot('survival-nuketown-intermission');
    if (w < 3) { await key('KeyE'); await sleep(120); await key('KeyE', false); await waitFor(x => x.wave === w + 1, 8000, 'Ready -> wave ' + (w + 1)); log('Ready (E) started wave', w + 1); }
  }
  log('kinds seen', [...seen].join(' '));
  // Game over: a down with no revive.
  await key('KeyE'); await sleep(120); await key('KeyE', false);
  await sleep(2500);
  for (let i = 0; i < 8; i++) { await evaluate(`${M}.damage(1000, { attacker: 'scenario', mod: 'MOD_RIFLE_BULLET', point: ${M}.state().player.position })`); await sleep(400); if ((await st()).phase === 'over') break; }
  await sleep(1500);
  log('final', JSON.stringify(await st()), 'hud', JSON.stringify(await evaluate(`${M}.state().hud?.gameOver ?? null`)));
  await screenshot('survival-nuketown-gameover');
}
