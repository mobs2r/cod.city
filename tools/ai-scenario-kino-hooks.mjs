// Kino: gameplay's traps, cymbal monkey and teleporter driving the zombie AI hooks, in the browser.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-hooks.mjs --unlimited-points
// 1. An electric trap (E at its handle) kills zombies in its volume, no points.
// 2. A thrown cymbal monkey (T) pulls zombies off the player until it explodes (~8 s).
// 3. The teleporter: linked (core, pad), used: POIs on, the pad nuke clears zombies within 300.
export default async function ({ evaluate, screenshot, sleep, log, key }) {
  const K = 'window.__codCityKino', Z = 'window.__codCityZombies';
  const press = async code => { await key(code); await sleep(120); await key(code, false); await sleep(300); };
  const face = async target => { for (let k = 0; k < 10; k++) { const s = await evaluate(`${K}.state()`), p = s.player.position, c = s.camera; if (!c) return; const yaw = Math.atan2(target[1] - p[1], target[0] - p[0]); let d = yaw - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) < .03) return; await evaluate(`document.dispatchEvent(new MouseEvent('mousemove', { movementX: ${-d / .001925 / 2}, bubbles: true }))`); await sleep(120); } };
  const spawnAt = (o, n, spread = 30) => evaluate(`(() => { const ids = []; for (let i = 0; i < ${n}; i++) ids.push(${Z}.spawnActor({ type: 'zombie', origin: [${o[0]} + (i % 3 - 1) * ${spread}, ${o[1]} + (Math.floor(i / 3) - .5) * ${spread}, ${o[2]}], cycle: 'walk' })); return ids; })()`);
  const zstate = ids => evaluate(`${Z}.state.actors.filter(a => ${JSON.stringify(ids)}.includes(a.id)).map(a => ({ id: a.id, state: a.state, pos: a.pos }))`);
  const start = await evaluate(`${K}.state().player.position`);
  const standBy = async o => { for (const [dx, dy] of [[60, 0], [-60, 0], [0, 60], [0, -60], [45, 45], [-45, -45], [45, -45], [-45, 45], [40, 0], [-40, 0], [0, 40], [0, -40]]) { const ok = await evaluate(`(() => { try { ${K}.teleport([${o[0] + dx}, ${o[1] + dy}, ${o[2] + 4}]); return true; } catch { return false; } })()`); if (ok) { await sleep(400); await face(o); await sleep(300); const s = await evaluate(`${K}.state()`); if (s.focus) { log('standBy', JSON.stringify({ at: s.player.position.map(Math.round), focus: s.focus })); return true; } } } return false; };
  await evaluate(`${K}.powerOn()`); await sleep(1500);
  await evaluate(`${Z}.debugPause(false)`);
  const inter = await evaluate(`${K}.interactables()`);
  log('interactables', JSON.stringify([...new Set(inter.map(i => i.kind))]), 'power', JSON.stringify(await evaluate(`${K}.power()`)));
  const results = {};

  // 1. Trap.
  const trapUse = inter.find(i => /trap/.test(i.kind) && i.enabled);
  if (!trapUse) results.trap = 'no enabled trap handle';
  else {
    // Use needs focus: within 96 and facing the handle. Stand 60 off it (first spot that teleport accepts), then face it.
    await standBy(trapUse.origin);
    const points0 = (await evaluate(`${K}.state()`)).points;
    await press('KeyE'); await sleep(200);
    // An active electric trap electrocutes the player too: back to the start spot right away.
    await evaluate(`${K}.teleport(${JSON.stringify(start)})`); await sleep(600);
    const active = await evaluate(`${K}.traps()`);
    // The active trap's volume: the AI sees it through world.traps.active(); spawn zombies into the trap
    // entity (ai-kino-sources traps) closest to the handle.
    const src = await evaluate(`fetch('/build/ai-kino-sources.json').then(r => r.json()).then(s => s.traps)`);
    const vol = src.filter(t => t.type === 'electric').sort((a, b) => Math.hypot(a.origin[0] - trapUse.origin[0], a.origin[1] - trapUse.origin[1]) - Math.hypot(b.origin[0] - trapUse.origin[0], b.origin[1] - trapUse.origin[1]))[0];
    const points1 = (await evaluate(`${K}.state()`)).points;
    const ids = await spawnAt(vol.origin, 5);
    await face(vol.origin); await sleep(900); await screenshot('kino-trap-active');
    await sleep(1500);
    const after = await zstate(ids), points2 = (await evaluate(`${K}.state()`)).points;
    results.trap = { handle: trapUse.label, state: JSON.stringify(active).slice(0, 200), paid: points0 - points1, zombies: ids.length, dead: after.filter(a => a.state === 'dead').length, pointsFromKills: points2 - points1 };
    log('trap', JSON.stringify(results.trap));
    await sleep(1000);
  }

  // 2. Cymbal monkey: zombies close to the player, then a monkey thrown the other way.
  await evaluate(`(() => { for (const a of ${Z}.state.actors) if (a.state !== 'dead') ${Z}.damageActor(a.handle ?? a.id, { amount: 1e7, mod: 'MOD_PISTOL_BULLET' }); return true; })()`);
  const spawnPt = await evaluate(`${K}.state().player.position`);
  await evaluate(`${K}.giveOffhand('zombie_cymbal_monkey')`); await sleep(300);
  const zIds = await spawnAt(spawnPt.map((v, i) => i === 0 ? v + 500 : v), 4, 40);
  await sleep(800);
  // Round zombies already swinging at the player would land their hit whatever the monkey does: clear the close ones first.
  await evaluate(`(() => { const p = ${K}.state().player.position; for (const a of ${Z}.state.actors) if (a.state !== 'dead' && !${JSON.stringify(zIds)}.includes(a.id) && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 300) ${Z}.damageActor(a.handle ?? a.id, { amount: 1e7, mod: 'MOD_PISTOL_BULLET' }); return true; })()`);
  const hp0 = (await evaluate(`${K}.health()`)).health;
  await press('KeyT');
  let landed = null; for (let i = 0; i < 20 && !landed; i++) { await sleep(250); const p = await evaluate(`${Z}.pois`); landed = p.find(q => q.kind === 'monkey') ?? null; }
  if (!landed) results.monkey = 'no monkey POI (throw or cymbal_monkey_land event missing): thrown=' + JSON.stringify(await evaluate(`${K}.thrown()`)).slice(0, 200);
  else {
    const dist = list => list.filter(a => a.state !== 'dead').map(a => Math.round(Math.hypot(a.pos[0] - landed.origin[0], a.pos[1] - landed.origin[1])));
    const d0 = dist(await zstate(zIds));
    await sleep(3000); await face(landed.origin); await screenshot('kino-monkey-lure');
    const mid = await zstate(zIds), held = (await evaluate(`${Z}.pois`)).find(q => q.kind === 'monkey')?.held ?? 0;
    let gone = false, tGone = 0; for (let i = 0; i < 40 && !gone; i++) { await sleep(250); gone = !(await evaluate(`${Z}.pois`)).some(q => q.kind === 'monkey'); tGone = i * .25; }
    await sleep(3000);
    const after = await zstate(zIds), p = (await evaluate(`${K}.state()`)).player.position;
    results.monkey = { hits: await evaluate(`${Z}.debugHits()`), distToMonkeyAtLanding: d0, distAfter3s: dist(mid), held, nearMonkey: mid.filter(a => Math.hypot(a.pos[0] - landed.origin[0], a.pos[1] - landed.origin[1]) < 250).length, playerHealthWhileLured: hp0 + '->' + (await evaluate(`${K}.health()`)).health, poiGoneAfter: gone ? `~${(3 + tGone).toFixed(1)} s after landing+3` : 'not gone in 13 s', backOnPlayer: after.filter(a => a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < Math.hypot(landed.origin[0] - p[0], landed.origin[1] - p[1])).length, killedByBlast: after.filter(a => a.state === 'dead').length };
  }
  log('monkey', JSON.stringify(results.monkey));

  // 3. Teleporter: core, pad (link), then the pad again (teleport).
  const core = inter.find(i => /core|link/i.test(i.kind + ' ' + i.label)), pad = inter.find(i => /pad|teleport/i.test(i.kind + ' ' + i.label) && i !== core);
  log('teleporter parts', JSON.stringify({ core: core?.label, pad: pad?.label }), JSON.stringify(await evaluate(`${K}.teleporter()`)).slice(0, 200));
  if (!pad) results.teleporter = 'no pad interactable';
  else {
    if (core) { await standBy(core.origin); await press('KeyE'); await sleep(500); log('after core', JSON.stringify(await evaluate(`${K}.teleporter()`))); }
    await standBy(pad.origin); await press('KeyE'); await sleep(500); log('after pad', JSON.stringify(await evaluate(`${K}.teleporter()`)));
    // teleport_start reports the core's origin as the pad (kino-teleporter): the nuke clears within 300 of it.
    const near = await spawnAt(core.origin.map((v, i) => i === 0 ? v + 150 : v), 3, 30);
    await sleep(300);
    await standBy(core.origin); await press('KeyE'); log('after use', JSON.stringify(await evaluate(`${K}.teleporter()`)), JSON.stringify(await evaluate(`${Z}.pois`)));
    let pois = []; for (let i = 0; i < 20 && !pois.length; i++) { await sleep(250); pois = (await evaluate(`${Z}.pois`)).filter(q => q.kind === 'teleporter'); }
    await sleep(1500); await screenshot('kino-teleporter');
    const after = await zstate(near);
    results.teleporter = { state: JSON.stringify(await evaluate(`${K}.teleporter()`)).slice(0, 200), poisOn: pois.length, nearPadKilled: after.filter(a => a.state === 'dead').length + '/' + near.length };
    for (let i = 0; i < 40; i++) { await sleep(500); if (!(await evaluate(`${Z}.pois`)).some(q => q.kind === 'teleporter')) { results.teleporter.poisOffAfter = (i * .5).toFixed(1) + ' s'; break; } }
  }
  log('teleporter', JSON.stringify(results.teleporter));
}
