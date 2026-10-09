// Probe: Makin boat trigger and the level script's mission_complete check.
//   node tools/ai-browser-run.mjs tools/ai-scenario-nuketown-probe.mjs --channel CAMPAiGN --map coop=RVYE52:campaign
export default async function ({ evaluate, sleep, log }) {
  const C = 'window.__codCityCampaign';
  for (let i = 0; i < 60 && !(await evaluate(`!!(${C} && ${C}.ai && ${C}.ai())`)); i++) await sleep(500);
  await evaluate(`${C}.teleport([3472, -15582, 20])`); await sleep(800);
  log('at boat', JSON.stringify(await evaluate(`(() => { const d = ${C}.ai().debugScript; return { pos: ${C}.state().player.position.map(Math.round), brush: d.brush(2547), inBoat: d.playerIn(2547), complete: d.complete() }; })()`)));
  await evaluate(`${C}.ai().debugScript.setFlag('event5_player_charge_set')`); await sleep(800);
  log('after flag', JSON.stringify(await evaluate(`(() => { const d = ${C}.ai().debugScript; return { inBoat: d.playerIn(2547), flags: d.flags(), complete: d.complete(), missionComplete: ${C}.ai().state.missionComplete }; })()`)));
}
