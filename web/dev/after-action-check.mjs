import { createEndScreen } from '../game/kino-end-screen.mjs';
import { settleMatch } from '../game/match-results.mjs';
if (!['localhost','127.0.0.1','[::1]'].includes(location.hostname)) throw Error('Local QA only');
let screen;
function show(mode) {
  screen?.dispose();
  const result = { id: 'layout-check-sample', mode, map: mode === 'zombies' ? 'Kino der Toten' : 'Nuketown', completed: true, outcome: mode === 'multiplayer' ? 'victory' : 'defeat', seconds: 723, kills: 38, headshots: 12, deaths: mode === 'multiplayer' ? 9 : 1, rounds: mode === 'multiplayer' ? 0 : 4, reached: 5 };
  const { receipt } = settleMatch({ xp: 320 }, result); receipt.saved = false;
  screen = createEndScreen(document.querySelector('#preview'), { result, receipt, round: 5, onAction: action => { document.querySelector('#status').textContent = 'Selected: ' + action; } });
}
for (const mode of ['zombies','survival','multiplayer']) document.getElementById(mode).onclick = () => show(mode);
show('survival');
function frame() { screen?.poll(); requestAnimationFrame(frame); } requestAnimationFrame(frame);
