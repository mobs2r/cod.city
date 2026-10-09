// Scenario for tools/ai-browser-run.mjs: each Kino powerup grabbed at the
// player's feet, checked through the game hooks (barriers.repairAll,
// inventory.maxAmmo, box.fireSale) and the points.
//   node tools/ai-browser-run.mjs tools/ai-scenario-kino-powerups.mjs
export default async function ({ evaluate, screenshot, sleep, log }) {
  const K = 'window.__codCityKino', Z = 'window.__codCityZombies';
  const points = () => evaluate(`${K}.state().points`);
  const grab = async name => { const p = await evaluate(`${K}.state().player.position`); await evaluate(`${Z}.debugDropPowerup(${JSON.stringify(name)}, ${JSON.stringify([p[0], p[1], p[2] - 40])})`); await sleep(400); };
  // Keep zombies away for the test.
  await evaluate(`window.__aiKill = true; setInterval(() => { if (!window.__aiKill) return; for (const a of ${Z}.state.actors) if (a.state !== 'dead') ${Z}.damageActor(a.handle ?? a.id, { amount: 1e6, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' }); }, 200)`);
  await sleep(3000);
  // Carpenter: tear 3 windows, grab, wait for the boards and the 200 points.
  for (const i of [0, 1, 2]) await evaluate(`${K}.tearBoards(${i}, 6)`);
  await sleep(2500);
  const torn = await evaluate(`${K}.windows().slice(0, 3).map(w => w.states.filter(s => s === 'destroyed').length)`);
  await evaluate('window.__aiKill = false');
  let before = await points(); await grab('carpenter');
  for (let i = 0; i < 60; i++) { const s = await evaluate(`${K}.windows().slice(0, 3).map(w => w.states.filter(s => s === 'repaired').length)`); if (s.every(n => n === 6)) break; await sleep(250); }
  await sleep(500);
  const repaired = await evaluate(`${K}.windows().slice(0, 3).map(w => w.states.filter(s => s === 'repaired').length)`);
  const carpenterPoints = await points() - before;
  await evaluate('window.__aiKill = true');
  log('carpenter', JSON.stringify({ torn, repaired, points: carpenterPoints }));
  // Max Ammo: reserve is refilled (stock after >= before).
  const ammoBefore = await evaluate(`${K}.state().weapon`); await grab('full_ammo'); await sleep(500);
  const ammoAfter = await evaluate(`${K}.state().weapon`);
  log('max ammo', JSON.stringify({ before: [ammoBefore.clip, ammoBefore.stock], after: [ammoAfter.clip, ammoAfter.stock] }));
  // Fire Sale.
  await grab('fire_sale'); await sleep(500);
  const box = await evaluate(`${K}.box()`);
  log('fire sale', JSON.stringify({ fireSale: box.fireSale ?? box.fireSaleActive ?? null, chests: box.chests?.length ?? null }));
  await screenshot('kino-09-fire-sale');
  // Double Points then a kill.
  await evaluate('window.__aiKill = false'); await grab('double_points'); await sleep(300);
  before = await points();
  const id = await evaluate(`${Z}.spawnActor({ origin: ${K}.state().player.position.map((v, i) => i === 0 ? v + 400 : v) })`);
  await sleep(300);
  const handle = await evaluate(`${Z}.state.actors.find(a => a.id === ${id})?.handle ?? null`);
  log('double points kill', JSON.stringify(await evaluate(`${Z}.damageActor(${handle}, { amount: 1e6, hitLocation: 'head', mod: 'MOD_PISTOL_BULLET', weapon: 'm1911_zm' })`)), 'points +', await points() - before);
  if (carpenterPoints !== 200 || repaired.some(n => n !== 6)) throw new Error('Carpenter did not repair every board and pay 200.');
}
