// Scenario for tools/ai-browser-run.mjs (--no-launch): a private multiplayer match with lobby
// bots (mp-bot-match.mjs) on a verified map. Checks bodies spawned, bots fight and score, and
// the HUD mirrors it.
//   node tools/ai-browser-run.mjs tools/scenario-mp-bots.mjs --no-launch --playlist tdm --url http://127.0.0.1:4174/
export default async function ({ evaluate, click, screenshot, sleep, log }) {
  const M = 'window.__codCityMp';
  const press = async (prefix, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const box = await evaluate(`const b=[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent).trim().startsWith(${JSON.stringify(prefix)}) && b.offsetParent!==null); if(!b) return null; const r=b.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]`);
      if (box) { await click(box[0], box[1]); await sleep(1200); return; }
      await sleep(300);
    }
    throw new Error(`No ${prefix} button.`);
  };
  await press('Enter cod.city'); await sleep(1500);
  await press('Open MULTiPLAYER'); await press('Start'); await press('Private match'); await press('Play');
  for (let i = 0; i < 240 && !(await evaluate(`!!(${M} && ${M}.report)`)); i++) await sleep(1000);
  await sleep(1500); await click(640, 360); await sleep(500);
  log('pointer lock', await evaluate('document.pointerLockElement?.tagName ?? null'));
  log('report', JSON.stringify(await evaluate(`${M}.report.bots`)));
  const mode = await evaluate(`${M}.report.bots?.mode ?? null`);
  if (!mode) throw new Error('No bot match started.');
  const sample = () => evaluate(`(() => { const s = ${M}.bots(), hud = document.querySelector('.mp-hud'), o = hud.querySelector('[data-objective]'); return { time: Math.round(s.time ?? 0), scores: s.scores, alive: s.bots?.filter(b => b.state !== 'dead').length, score: [hud.querySelector('[data-score-allies]').textContent, hud.querySelector('[data-score-axis]').textContent], clock: hud.querySelector('[data-clock]').textContent, objective: o.hidden ? null : o.textContent, feed: hud.querySelector('[data-feed]').textContent.split('\\n')[0], health: ${M}.state().health }; })()`);
  await sleep(4000); log('t+4s', JSON.stringify(await sample()));
  await screenshot('mp-bots-' + mode + '-start');
  for (let i = 0; i < 6; i++) { await sleep(10000); log(`t+${14 + i * 10}s`, JSON.stringify(await sample())); }
  await screenshot('mp-bots-' + mode + '-later');
}
