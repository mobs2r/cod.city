// Input-only client for a dedicated simulation. This deliberately has no
// damage(), awardPoints(), finish() or result-submission API.
import { normalizePlayerHex, readStoredPlayerColor } from './player-color.mjs';
const BUTTONS = ['sprint', 'ads', 'fire', 'reload', 'melee', 'switchWeapon', 'use', 'drop', 'pickup', 'throwLethal', 'throwTactical', 'placeEquipment'];
const clone = value => structuredClone(value);
const clamp = (v, max) => Math.max(-max, Math.min(max, Number.isFinite(v) ? v : 0));
export function dedicatedCommand(command, seq) {
  const yaw = Number.isFinite(command.yaw) ? Math.atan2(Math.sin(command.yaw), Math.cos(command.yaw)) : 0;
  const packet = { seq, yaw, pitch: clamp(command.pitch, Math.PI / 2), aimYaw: clamp(command.aimYaw, Math.PI / 3), aimPitch: clamp(command.aimPitch, Math.PI / 3),
    moveX: clamp(command.moveX, 1), moveY: clamp(command.moveY, 1), stance: ['stand', 'crouch', 'prone'].includes(command.stance) ? command.stance : 'stand',
    ...Object.fromEntries(BUTTONS.map(k => [k, !!(command[k] || command.pressed?.[k])])), jump: !!(command.jumpRequested || command.jump), dive: !!command.diveRequested, slide: !!command.slideRequested };
  // Preference only. Positions on the command are not copied onto the wire.
  if (command.view === 'third' || command.view === 'first') packet.view = command.view;
  return packet;
}
export function createDedicatedClient({ initial, send, subscribe, now = () => performance.now() }) {
  if (initial?.type !== 'dedicated_ready' || !initial.you || !validSnapshot(initial.snapshot, initial.matchId, initial.you)) throw Error('Invalid dedicated welcome.');
  const id = initial.matchId, you = initial.you, listeners = new Set();
  let snapshot = clone(initial.snapshot), seq = 0, started = false, ended = false, disposed = false, readied = false, received = now(), result = null, viewTick = null, announced = null, pending = null;
  const stop = subscribe(message => {
    if (disposed) return;
    if (message.type === 'dedicated_start' && message.matchId === id && !ended) {
      started = true; received = now();
      if (pending && pending !== announced) { announced = pending; send({ type: 'color', matchId: id, color: announced }); }
      pending = null;
    }
    if (['dedicated_snapshot', 'dedicated_end'].includes(message.type)) {
      if (!validSnapshot(message.snapshot, id, you) || message.snapshot.tick < snapshot.tick || ended) return;
      if (message.type === 'dedicated_end' && (message.matchId !== id || message.snapshot.phase === 'active')) return;
      snapshot = clone(message.snapshot); received = now();
      if (message.type === 'dedicated_end') { ended = true; started = false; result = { recorded: message.recorded === true, reason: message.reason, snapshot: clone(snapshot) }; }
      for (const fn of listeners) fn(clone(snapshot), clone(message.events ?? []));
    }
    if (message.type === 'dedicated_disconnected') { started = false; ended = true; result = { recorded: false, reason: 'connection_lost', snapshot: clone(snapshot) }; }
  });
  return {
    id, you,
    ready() {
      if (disposed || ended || readied) return;
      readied = true;
      const color = readStoredPlayerColor(globalThis.localStorage);
      announced = color;
      const packet = { type: 'ready', matchId: id };
      if (color) packet.color = color;
      send(packet);
    },
    setPlayerColor(hex) {
      const next = normalizePlayerHex(hex);
      if (!next || next === announced || disposed || ended) return false;
      if (!started) { pending = next; return false; }
      announced = next;
      pending = null;
      send({ type: 'color', matchId: id, color: next });
      return true;
    },
    setViewTick(tick) {
      if (Number.isFinite(tick) && tick >= 0 && tick <= 1e9) viewTick = Math.round(tick * 1000) / 1000;
    },
    input(command) {
      if (disposed || !started || ended || now() - received > 2000) return false;
      const packet = dedicatedCommand(command, seq++);
      if (viewTick !== null) packet.viewTick = viewTick;
      send({ type: 'input', matchId: id, input: packet });
      return packet.seq;
    },
    resetInput() { return this.input({ yaw: snapshot.players.find(p => p.id === you)?.yaw ?? 0 }); },
    get snapshot() { return clone(snapshot); },
    get player() { return clone(snapshot.players.find(p => p.id === you)); },
    get result() { return result && clone(result); },
    get status() { return ended ? 'ended' : started ? now() - received > 2000 ? 'interrupted' : 'playing' : 'loading'; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() { if (disposed) return; this.resetInput(); disposed = true; stop?.(); listeners.clear(); },
  };
}
function validSnapshot(s, id, you) {
  return s?.schema === 1 && s.matchId === id && Number.isSafeInteger(s.tick) && s.tick >= 0 && ['active', 'ended', 'aborted'].includes(s.phase)
    && Array.isArray(s.players) && s.players.length <= 10 && s.players.some(p => p.id === you)
    && s.players.every(p => p.hidden === true || (Array.isArray(p.position) && p.position.length === 3 && p.position.every(Number.isFinite)));
}
