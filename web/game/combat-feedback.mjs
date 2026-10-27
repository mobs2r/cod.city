// Short, peripheral feedback; the result screen owns career XP.
import { noteMarker } from './feel-audio.mjs';
import { noteCrosshairHit } from './crosshair-style.mjs';
export function createCombatCue(now = () => performance.now()) {
  let expires = 0, killed = false, head = false;
  return {
    hit(isKill = false, location = '') {
      // A following pellet/body hit must not erase the kill confirmation.
      if (!isKill && killed && now() < expires) return;
      killed = !!isKill; head = killed && (location === 'head' || location === 'helmet');
      expires = now() + (killed ? 650 : 150);
    },
    get state() { return { active: now() < expires, killed, head, text: killed ? head ? 'HEADSHOT' : 'ELIMINATION' : '' }; },
  };
}
export function ammoCue(weapon) {
  if (!weapon?.weapon || ['raising', 'dropping', 'occupied', 'melee'].includes(weapon.phase)) return '';
  if (weapon.phase === 'reloading') return 'RELOADING';
  if (weapon.clip === 0 && weapon.stock === 0) return 'NO AMMO';
  if (weapon.clip <= Math.max(1, Math.floor(weapon.clipSize * .25))) return weapon.stock > 0 ? 'RELOAD' : 'LOW AMMO';
  return '';
}
export function createCombatFeedback(hud) {
  if (!hud) return null;
  const el = hud.ownerDocument.createElement('div');
  el.className = 'combat-confirm'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<i></i><i></i><i></i><i></i><span></span>'; hud.append(el);
  const cue = createCombatCue(), ammo = hud.ownerDocument.createElement('div');
  ammo.className = 'combat-ammo-cue'; ammo.hidden = true; hud.append(ammo);
  const label = el.querySelector('span');
  return {
    hit(killed = false, location = '') {
      const keptKill = cue.state.active && cue.state.killed;
      cue.hit(killed, location);
      if (!killed && keptKill) return;
      if (cue.state.active) { noteMarker({ killed: cue.state.killed, head: cue.state.head }); noteCrosshairHit(cue.state.killed); }
    },
    render(pointer, weapon) {
      el.style.left = pointer ? `calc(50% + ${pointer.x * 50}%)` : '50%';
      el.style.top = pointer ? `calc(50% + ${pointer.y * 50}%)` : '50%';
      const state = cue.state;
      if (state.active) el.dataset.active = 'true'; else delete el.dataset.active;
      el.dataset.kill = String(state.killed); el.dataset.head = String(state.head); label.textContent = state.text;
      const hint = ammoCue(weapon); ammo.hidden = !hint;
      if (ammo.textContent !== hint) ammo.textContent = hint;
      ammo.dataset.empty = String(hint === 'NO AMMO');
    },
  };
}
