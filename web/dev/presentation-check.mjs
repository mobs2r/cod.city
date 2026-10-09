import { createKinoAdapter } from '../game/kino-adapter.mjs';
import { FPSController } from '../game/fps-controller.mjs';
import { normalizeCustomization } from '../customization.mjs';
if (!['127.0.0.1', 'localhost'].includes(location.hostname)) throw Error('Local QA only');
const adapter = createKinoAdapter(), canvas = document.querySelector('#world'), status = document.querySelector('#status'), report = document.querySelector('#diagnostic');
let controller, active = false, last = 0, elapsed = 0, aim = false, action = null, stopAt = Infinity;
const command = () => {
  const c = { active, ads: aim, moveX: 0, moveY: 0 };
  if (!action) return c;
  const t = elapsed - action.start;
  if (action.type === 'frag') { c.throwLethal = t < .02; if (!action.sent) { c.pressed = { throwLethal: true }; action.sent = true; } if (t > 1.2) action = null; }
  else if (action.type === 'cook') { c.throwLethal = t < 4.2; if (!action.sent) { c.pressed = { throwLethal: true }; action.sent = true; } if (t > 4.6) action = null; }
  else if (action.type === 'fire') { c.fire = t < .9; c.reload = t > 1 && t < 1.1; if (t > 3.2) action = null; }
  else if (action.type === 'move') { c.moveY = t < 3 ? 1 : 0; c.sprint = t > 1.5 && t < 3; if (t > 3.1) action = null; }
  return c;
};
for (const type of ['frag', 'cook', 'fire', 'move']) document.querySelector('#' + type).onclick = () => { adapter.setCaptured(true); action = { type, start: elapsed, sent: false }; active = true; stopAt = elapsed + (type === 'frag' || type === 'cook' ? 5 : 3.5); document.querySelector('#run').textContent = 'Pause'; };
document.querySelector('#ads').onclick = () => { aim = !aim; active = true; stopAt = elapsed + 1; adapter.setCaptured(true); };
document.querySelector('#run').onclick = () => { active = !active; stopAt = elapsed + 5; if (active) adapter.setCaptured(true); document.querySelector('#run').textContent = active ? 'Pause' : 'Resume'; };
try {
  const config = { mode: 'zombies', mapId: 'zombie_theater', source: 'SC7E52', players: 1, player: { id: 'qa', name: '2iLL', appearance: normalizeCustomization({ model: 'c_usa_cia_mp_body_standard' }) } };
  const initial = await adapter.initialize(config, null, { canvas, preview: true, test: {} });
  controller = new FPSController({ ...initial.controllerSettings, movement: adapter.movement }); status.textContent = 'READY · real adapter / native assets';
  const frame = now => {
    try {
      const dt = Math.min(.05, (now - last) / 1000 || 0); last = now; if (active) elapsed += dt;
      const c = command(), f = controller.advance(c, dt); if (active) adapter.step(c, dt, null, f); adapter.render(f);
      if (elapsed >= stopAt) { active = false; document.querySelector('#run').textContent = 'Resume'; }
      const state = window.__codCityKino.state(), presentation = window.__codCityKino.presentation();
      report.textContent = JSON.stringify({ simulation: elapsed.toFixed(1), active, ammo: state.weapon.clip, phase: state.weapon.phase, frags: state.offhand.frag_grenade_zm, grenade: presentation.grenade.phase, thrown: window.__codCityKino.thrown().length, viewmodel: state.viewmodel.action, aimHeld: presentation.aimed, health: window.__codCityKino.health().health, audio: presentation.audio }, null, 1);
      requestAnimationFrame(frame);
    } catch (e) { status.textContent = 'FAILED: ' + e.message; console.error(e); }
  }; requestAnimationFrame(frame);
} catch (e) { status.textContent = 'FAILED: ' + e.message; console.error(e); }
