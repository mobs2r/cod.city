// Controller status in the corner of the splash and channel menu: which Wii
// Remotes are live (player lights, Nunchuk, battery), a Pair button for the
// first visit, and a hint when the DolphinBar is in a mode the site can't read
// as Wii Remotes. Sets body.wii-ready while a remote is reporting, which turns
// on the "Press A" prompts.
import { wiiFresh } from './game/wii-devices.mjs';
import { wiiGlyph } from './wii-glyphs.mjs';

// DolphinBar mode 3 shows up as a generic joystick; its name gives it away.
export const isDolphinBarPad = pad => !!pad?.connected && /dolphin\s*bar|mayflash/i.test(pad.id ?? '');

// Pure view model, so every state has a test.
export function wiiStatusView({ supported, drivers = [], pads = [], now = 0 }) {
  const live = drivers.map((driver, slot) => ({ driver, slot })).filter(({ driver }) => wiiFresh(driver.state, now));
  if (live.length) {
    return { kind: 'live', remotes: live.map(({ driver, slot }) => ({ slot, nunchuk: !!driver.state.nunchuk, motionPlus: !!driver.state.motionPlus,
      battery: Number.isFinite(driver.state.battery) ? driver.state.battery : null, low: !!driver.state.batteryLow })) };
  }
  if (pads.some(isDolphinBarPad)) return { kind: 'wrong-mode', text: 'DolphinBar is in gamepad mode. Press MODE on the bar until light 4 is on.' };
  if (!supported) return { kind: 'unsupported', text: 'Wii Remotes need Chrome or Edge.' };
  if (drivers.length) return { kind: 'asleep', text: 'Press any button on a Wii Remote.' };
  return { kind: 'unpaired', text: '' };
}

const batteryBars = level => level === null ? '' : `<span class="wii-battery" role="img" aria-label="Battery ${Math.round(level * 100)}%">${[.15, .4, .65, .9].map(step => `<i${level >= step ? ' class="on"' : ''}></i>`).join('')}</span>`;

export function mountWiiStatus({ document: doc = document, devices, hidden = () => false, interval = 1000 }) {
  const list = () => [...devices.drivers.values()];
  const win = doc.defaultView, host = doc.createElement('aside');
  host.className = 'wii-status'; host.setAttribute('aria-label', 'Wii Remotes'); host.setAttribute('aria-live', 'polite');
  doc.body.append(host);
  let html = '', timer = 0, statusAt = 0;
  const lit = new WeakSet();
  host.addEventListener('click', async event => {
    if (!event.target.closest('[data-wii-pair]')) return;
    try { await devices.pairAll(); } catch (error) { console.warn(error.message); }
    render();
  });
  function render() {
    const now = win.performance.now();
    let pads = [];
    try { pads = [...(win.navigator.getGamepads?.() ?? [])].filter(Boolean); } catch {}
    const view = wiiStatusView({ supported: devices.supported, drivers: list(), pads, now });
    doc.body.classList.toggle('wii-ready', view.kind === 'live');
    // Battery is a status report: ask every minute.
    // Light the remote's player LED the first time it reports, like the Wii Menu.
    if (view.kind === 'live') for (const r of view.remotes) { const d = list()[r.slot]; if (!lit.has(d)) { lit.add(d); if (d.leds) continue; d.setLeds?.(0x10 << Math.min(3, r.slot))?.catch?.(() => {}); } }
    if (view.kind === 'live' && now - statusAt > 60000) { statusAt = now; list().filter(d => wiiFresh(d.state, now)).forEach(d => d.requestStatus?.()); }
    const pair = devices.supported ? `<button type="button" class="wii-pair" data-wii-pair>${view.kind === 'live' ? 'Add remote' : 'Pair Wii Remote'}</button>` : '';
    const next = view.kind === 'live'
      ? view.remotes.map(r => `<span class="wii-remote${r.low ? ' is-low' : ''}" title="Wii Remote ${r.slot + 1}${r.nunchuk ? ' + Nunchuk' : ''}"><span class="wii-lights">${[0, 1, 2, 3].map(i => `<i${i === r.slot ? ' class="on"' : ''}></i>`).join('')}</span>${r.nunchuk ? '<b class="wii-nunchuk">' + wiiGlyph('c') + '</b>' : ''}${batteryBars(r.battery)}</span>`).join('') + pair
      : `${view.text ? `<span class="wii-status-text">${view.text}</span>` : ''}${view.kind === 'unsupported' ? '' : pair}`;
    // Firefox and Safari have no WebHID: stay out of the way unless a DolphinBar is seen.
    host.hidden = hidden() || view.kind === 'unsupported';
    if (next !== html) { html = next; host.innerHTML = next; host.dataset.state = view.kind; }
  }
  const unsubscribe = devices.onChange?.(render) ?? (() => {});
  timer = win.setInterval(render, interval);
  render();
  return { render, dispose() { win.clearInterval(timer); unsubscribe(); host.remove(); } };
}
