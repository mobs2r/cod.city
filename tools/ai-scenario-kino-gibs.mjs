// Scenario for tools/ai-browser-run.mjs: original gib models (arm, guts,
// head) and a blast-made crawler in front of the player.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-gibs.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  const K = 'window.__codCityKino', Z = 'window.__codCityZombies';
  await evaluate(`${Z}.debugPause(true)`); await sleep(300); await evaluate(`${Z}.debugPause(false)`); await evaluate(`${Z}.debugPause(true)`);
  // Paused AI still renders; spawn while paused through spawnActor (no stepping, so they stand still).
  const cam = await evaluate(`${K}.state().camera`), p = await evaluate(`${K}.state().player.position`);
  const at = (fwd, side) => [p[0] + Math.cos(cam.yaw) * fwd + Math.sin(cam.yaw) * side, p[1] + Math.sin(cam.yaw) * fwd - Math.cos(cam.yaw) * side, p[2]];
  const yaw = cam.yaw * 180 / Math.PI + 180;
  const ids = [];
  for (const side of [-70, 0, 70]) ids.push(await evaluate(`${Z}.spawnActor({ origin: ${JSON.stringify(at(170, side))}, yaw: ${yaw}, health: 5000 })`));
  await sleep(1500);
  const handle = id => evaluate(`${Z}.state.actors.find(a => a.id === ${id}).handle`);
  log('right arm', JSON.stringify(await evaluate(`${Z}.damageActor(${await handle(ids[0])}, { amount: 1000, hitLocation: 'right_arm_upper', mod: 'MOD_RIFLE_BULLET', weapon: 'ak74u_zm' })`)));
  log('guts', JSON.stringify(await evaluate(`${Z}.damageActor(${await handle(ids[1])}, { amount: 1000, hitLocation: 'torso_upper', mod: 'MOD_RIFLE_BULLET', weapon: 'ak74u_zm' })`)));
  log('head', JSON.stringify(await evaluate(`${Z}.damageActor(${await handle(ids[2])}, { amount: 4600, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET', weapon: 'ak74u_zm' })`)));
  await sleep(1500);
  await evaluate(`${Z}.render(1 / 60)`);
  await screenshot('kino-13-gibs');
  // Crawler: blasts at the legs until one becomes a crawler, then let the AI run.
  let crawler = null;
  for (let i = 0; i < 12 && !crawler; i++) {
    const id = await evaluate(`${Z}.spawnActor({ origin: ${JSON.stringify(at(220, 0))}, yaw: ${yaw}, health: 5000 })`); await sleep(600);
    const o = at(220, 0); await evaluate(`${Z}.damageActor(${await handle(id)}, { amount: 2000, hitLocation: 'none', mod: 'MOD_GRENADE_SPLASH', weapon: 'frag_grenade_zm', point: ${JSON.stringify([o[0], o[1], o[2] + 8])} })`);
    const z = await evaluate(`${Z}.state.actors.find(a => a.id === ${id})`);
    if (z.cycle === 'crawl') crawler = id; else await evaluate(`${Z}.damageActor(${await handle(id)}, { amount: 1e6, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET', weapon: 'ak74u_zm' })`);
  }
  log('crawler', crawler);
  await evaluate(`${Z}.debugPause(false)`);
  for (const id of ids) { const h = await evaluate(`${Z}.state.actors.find(a => a.id === ${id})?.handle ?? null`); if (h) await evaluate(`${Z}.damageActor(${h}, { amount: 1e6, hitLocation: 'torso_upper', mod: 'MOD_RIFLE_BULLET', weapon: 'ak74u_zm' })`); }
  await sleep(2500);
  log(JSON.stringify(await evaluate(`${Z}.state.actors.find(a => a.id === ${crawler})`)));
  await screenshot('kino-14-crawler');
}
