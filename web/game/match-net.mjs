// In-match network link for game adapters. The menu's matchmaking client sets
// it when its lobby reaches `starting` (MATCHMAKING.md) and clears it when the
// match ends; adapters read it at initialize. It carries the existing relay
// on the matchmaking socket, never a second connection:
//   { matchId, you, players: [{ id, name, team: 'a'|'b'|null }], relay(kind, data), onRelay(fn) -> unsubscribe }
import {operatorAppearance,visualWeaponFinish} from './operator-state.mjs';
import {readOperatorEmote} from '../operator-emotes.mjs';
import { relayPlayerColor } from './player-color.mjs';
import { acceptCrosshairCode } from './crosshair-style.mjs';
let current = null;
export function setMatchNet(net) {
  if (net !== null && (typeof net?.relay !== 'function' || typeof net.onRelay !== 'function' || typeof net.you !== 'string' || !Array.isArray(net.players))) throw new Error('Invalid match network link.');
  current = net;
}
export function matchNet() { return current; }

// Teams 'a'/'b' -> rules teams 0/1 (MultiplayerRules), ffa -> null.
export function rulesPlayers(net, loadout) {
  return net.players.map(p => ({ id: p.id, name: p.name, team: p.team === 'a' ? 0 : p.team === 'b' ? 1 : undefined, ...(p.id === net.you ? { loadout } : {}) }));
}

// Payload sanitizers for the relay kinds the multiplayer adapter uses.
const finite3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v.map(n => Math.round(n * 10) / 10) : null;
const packedColor = value => relayPlayerColor({ pc: value });
export function stateMessage(s) {
  const pc = packedColor(s.pc);
  const crosshair = acceptCrosshairCode(s.crosshair);
  return { pos: finite3(s.pos), vel: finite3(s.vel), yaw: Math.round((s.yaw ?? 0) * 10) / 10, pitch: Math.round((s.pitch ?? 0) * 10) / 10, stance: ['stand', 'crouch', 'prone'].includes(s.stance) ? s.stance : 'stand', weapon: String(s.weapon ?? '').slice(0, 32), ads: !!s.ads, firing: !!s.firing, sprint: !!s.sprint, health: Math.max(0, Math.min(1000, Math.round(s.health ?? 0))), alive: s.alive !== false,...(pc == null ? {} : { pc }),...(crosshair ? { crosshair } : {}),...(s.appearance?{appearance:operatorAppearance(s.appearance)}:{}),...visualWeaponFinish(s.weaponFinish),...(readOperatorEmote(s.emote)?{emote:readOperatorEmote(s.emote)}:{}) };
}
export function readState(data) {
  const pos = finite3(data?.pos); if (!pos) return null;
  const pc = packedColor(data?.pc);
  const crosshair = acceptCrosshairCode(data?.crosshair);
  return { pos, vel: finite3(data.vel) ?? [0, 0, 0], yaw: Number.isFinite(data.yaw) ? data.yaw : 0, pitch: Number.isFinite(data.pitch) ? data.pitch : 0, stance: ['stand', 'crouch', 'prone'].includes(data.stance) ? data.stance : 'stand', weapon: typeof data.weapon === 'string' ? data.weapon : '', ads: !!data.ads, firing: !!data.firing, sprint: !!data.sprint, health: Number.isFinite(data.health) ? data.health : 100, alive: data.alive !== false,...(pc == null ? {} : { pc }),...(crosshair ? { crosshair } : {}),...(data.appearance?{appearance:operatorAppearance(data.appearance)}:{}),...visualWeaponFinish(data.weaponFinish),...(readOperatorEmote(data.emote)?{emote:readOperatorEmote(data.emote)}:{}) };
}
