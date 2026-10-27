// Local split-screen match: 2-4 players on one PC, each with their own input
// device and their own view. Every player runs a full game adapter (the same
// one an online match runs) in a cell of the screen, and the adapters talk
// through an in-memory relay (local-players.mjs), so local co-op and local
// versus reuse the online co-op / multiplayer session code unchanged: player 1
// hosts (runs the zombies AI), the others draw the host's snapshot.
//
// Each cell is its own canvas laid out by splitLayout(); the renderer sizes
// itself from its canvas, so the camera aspect and the Wii pointer aim
// (pointerAimOffset) follow each viewport.
import { FPSInput } from './fps-input.mjs';
import { FPSController } from './fps-controller.mjs';
import { MultiplayerRules } from './session.mjs';
import { launchAvailability } from './match-runtime.mjs';
import { mountMatchShell } from './match-shell.mjs';
import { createLocalRelay, localRoster, splitLayout, routePads, wiimoteLedMask } from './local-players.mjs';
import { cityWordmark } from '../brand.mjs';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// players: [{ slot, kind: 'kbm'|'pad'|'wii', key, label, profile?, driver? }] in slot order.
export async function launchLocalMatch(config, { players, slices = [], createAdapter, root, preview = false, test = {}, onResult = () => null, onRuntimeError = error => console.error(error) }) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 4) throw new Error('Local play needs 2-4 players.');
  if (!['zombies', 'multiplayer'].includes(config.mode)) throw new Error('Local play runs Zombies and Multiplayer.');
  if (!root?.isConnected) throw new Error('A connected match root is required.');
  const doc = root.ownerDocument, layout = splitLayout(players.length);
  const roster = localRoster(players, config);
  const relay = createLocalRelay({ playlist: config.mode === 'zombies' ? 'zombies' : config.playlist, players: roster });
  root.classList.add('local-split'); root.dataset.count = String(players.length);
  const watermark = doc.createElement('div'); watermark.className = 'match-watermark'; watermark.innerHTML = cityWordmark(); root.append(watermark);
  const seats = [];
  let frame = 0, disposed = false, previousTime = null, pads = new Map();
  const dispose = () => {
    if (disposed) return; disposed = true; cancelAnimationFrame(frame); watermark.remove();
    for (const seat of seats) {
      try { seat.shell?.dispose(); } catch {}
      try { seat.controls?.dispose(); } catch {}
      try { seat.controller?.dispose(); } catch {}
      try { seat.adapter.dispose(); } catch (error) { console.error(error); }
      seat.cell.remove();
    }
    relay.dispose(); root.classList.remove('local-split');
  };
  try {
    for (const [i, player] of players.entries()) {
      const rect = layout[i], cell = doc.createElement('div');
      cell.className = 'local-cell'; cell.dataset.slot = String(player.slot + 1);
      Object.assign(cell.style, { left: rect.x * 100 + '%', top: rect.y * 100 + '%', width: rect.w * 100 + '%', height: rect.h * 100 + '%' }); cell.style.setProperty('--slot-color', player.color);
      cell.innerHTML = `<canvas tabindex="0" aria-label="Player ${player.slot + 1} view"></canvas><div class="local-tag" aria-hidden="true"><b>P${player.slot + 1}</b><span>${escapeHTML(player.label)}</span></div>`;
      root.insertBefore(cell, root.firstChild);
      const canvas = cell.querySelector('canvas'), adapter = createAdapter();
      seats.push({ player, cell, canvas, adapter });
      const seatConfig = { ...config, players: players.length, player: i === 0 ? config.player : { ...config.player, name: roster[i].name, clan: '' } };
      const availability = launchAvailability(seatConfig, { slices, adapter, preview });
      if (!availability.available) throw new Error('Local play is not available for this match in this build.');
      // One player loads at a time: each adapter loads its own copy of the map.
      const initial = await adapter.initialize(seatConfig, availability.slice, { canvas, preview: availability.preview, test: availability.preview ? test : {}, onResult: i === 0 ? onResult : () => null, netLink: relay.link(roster[i].id) });
      if (disposed) throw new Error('Match cancelled.');
      const seat = seats[i];
      seat.controller = new FPSController({ ...initial.controllerSettings, movement: adapter.movement });
      seat.rules = config.mode === 'multiplayer' ? new MultiplayerRules(config.playlist, initial.players) : null;
      seat.input = new FPSInput({ padProfile: player.profile ?? null });
      seat.input.ownPad = () => player.kind === 'pad' ? pads.get(player.key) ?? null : null;
      if (player.kind === 'kbm') {
        // Keyboard + mouse (or a DolphinBar in modes 1-3, as the mouse pointer):
        // the only player that captures the pointer.
        seat.controls = seat.input.attach(canvas, { unlockedFallback: true, onLockChange: locked => { if (seat.shell?.menuOpen) return; adapter.setCaptured?.(locked); } });
        adapter.attachInput?.(seat.input);
        canvas.addEventListener('click', () => seat.controls.capture());
      } else {
        adapter.attachInput?.(seat.input);
        seat.input.setPointerMode(false); seat.input.active = true;
        if (player.kind === 'wii') { seat.input.setWiimote(player.driver); player.driver?.setLeds?.(wiimoteLedMask(player.slot)).catch(() => {}); }
        adapter.setCaptured?.(true);
      }
      seat.shell = mountMatchShell({ parent: cell, canvas, input: seat.input, controller: seat.controller, adapter, capture: () => seat.controls?.capture(), keyboard: player.kind === 'kbm' });
    }
    const draw = now => {
      if (disposed) return;
      try {
        const dt = previousTime === null ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000)); previousTime = now;
        pads = routePads(players, [...(navigator.getGamepads?.() ?? [])]);
        for (const seat of seats) {
          const { input, player } = seat;
          // The match never pauses for one player: an uncaptured keyboard player stands still.
          const blocked = seat.shell?.menuOpen || (player.kind === 'kbm' && (!input.active || seat.shell?.blocking));
          const command = blocked ? { active: true, resetSerial: input.resetSerial, moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, pressed: {} } : input.sample(dt, player.kind === 'pad' ? pads.get(player.key) ?? null : null);
          const playerFrame = seat.controller.advance(command, dt);
          seat.adapter.step(command, dt, seat.rules, playerFrame);
          if (!seat.adapter.ownsMatchClock) seat.rules?.tick(dt); // bot matches: the bot authority owns the clock
          seat.adapter.render(playerFrame);
          seat.shell?.frame(playerFrame);
        }
        frame = requestAnimationFrame(draw);
      } catch (error) { dispose(); onRuntimeError(error); }
    };
    frame = requestAnimationFrame(draw);
    return { config, local: true, players: players.length, capture: () => seats.find(s => s.player.kind === 'kbm')?.controls?.capture(), dispose };
  } catch (error) { dispose(); throw error; }
}
