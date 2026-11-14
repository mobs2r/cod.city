// Skin tone and head travel on join and on change. They stay off the
// movement snapshot. st is a 24-bit colour (null restores the texture).
// hd is a classified head id, or outfit.
import { normalizeCustomization, readCustomization, saveCustomization } from '../customization.mjs';
import { acceptHeadId } from './head-models.mjs';
import { notifySkinTargets, packSkinTone, skinToneHex } from './skin-tone.mjs';

const CVAR_KEY = 'cod.city.cvars.v1';
const looks = new Map();
let localOverride = null;
let boundStorage = null;
let sendFn = null;
let lastKey = '';
let liveCvars = null;

export function resetLooks() {
  looks.clear();
  localOverride = null;
  lastKey = '';
}

export function acceptPlayerLook(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const keys = Object.keys(message).filter(key => key !== 'type');
  if (keys.some(key => key !== 'st' && key !== 'hd')) return null;
  const out = { st: null, hd: 'outfit' };
  if ('st' in message && message.st != null) {
    if (!Number.isInteger(message.st) || message.st < 0 || message.st > 0xffffff) return null;
    out.st = message.st;
  }
  if ('hd' in message && message.hd != null && message.hd !== '' && message.hd !== 'outfit') {
    if (typeof message.hd !== 'string') return null;
    const id = acceptHeadId(message.hd);
    if (!id || id === 'outfit') return null;
    out.hd = id;
  }
  return out;
}

export function rememberLook(id, look) {
  if (!id || !look) return;
  looks.set(String(id), look);
}

export function seedLooks(players) {
  for (const player of players ?? []) {
    if (!player?.id || player.you) continue;
    if (player.st == null && !player.hd) continue;
    const look = acceptPlayerLook({ st: player.st ?? null, hd: player.hd ?? 'outfit' });
    if (look) rememberLook(player.id, look);
  }
}

export function installLookRelay(onRelay) {
  if (typeof onRelay !== 'function') return () => {};
  return onRelay(message => {
    if (message?.kind !== 'player_info' || !message.from) return;
    const look = acceptPlayerLook(message.data ?? {});
    if (look) rememberLook(message.from, look);
  });
}

function isLocal(id) {
  return id == null || id === 'local' || String(id).startsWith('local');
}

export function wornLook(id, value = {}) {
  const remote = isLocal(id) ? null : looks.get(String(id ?? ''));
  if (remote) {
    return {
      head: remote.hd && remote.hd !== 'outfit' ? remote.hd : (value.head ?? 'outfit'),
      skinTone: remote.st == null ? null : skinToneHex(remote.st),
    };
  }
  if (isLocal(id) && localOverride) return { head: localOverride.head, skinTone: localOverride.skinTone };
  return { head: value.head ?? 'outfit', skinTone: value.skinTone ?? null };
}

export function noteLookChanged(value) {
  const saved = normalizeCustomization(value);
  localOverride = { head: saved.head, skinTone: saved.skinTone };
  notifySkinTargets(saved.skinTone);
  return saved;
}

export function bindLook(storage, send) {
  boundStorage = storage ?? null;
  sendFn = typeof send === 'function' ? send : null;
}

export function registerCvarState(storage, state, persist) {
  liveCvars = { storage, state, persist };
  return () => { if (liveCvars?.storage === storage) liveCvars = null; };
}

export function publishPlayerLook({ force = false } = {}) {
  if (!sendFn || !boundStorage) return;
  const saved = readCustomization(boundStorage);
  const st = saved.skinTone ? packSkinTone(saved.skinTone) : null;
  const hd = acceptHeadId(saved.head) ?? 'outfit';
  const key = `${st ?? ''}|${hd}`;
  if (!force && key === lastKey) return;
  lastKey = key;
  sendFn({ type: 'player_info', st, hd });
}

export function writeLookCvars(storage, customization) {
  if (!storage) return;
  const saved = normalizeCustomization(customization);
  let bag = {};
  try { bag = JSON.parse(storage.getItem(CVAR_KEY) ?? '{}') ?? {}; } catch { bag = {}; }
  const cvars = bag.cvars && typeof bag.cvars === 'object' ? { ...bag.cvars } : {};
  cvars.cl_skintone = saved.skinTone ?? '';
  const retail = acceptHeadId(saved.head);
  if (retail) cvars.cl_head = retail;
  else if (!saved.head || saved.head === 'outfit') cvars.cl_head = 'outfit';
  try { storage.setItem(CVAR_KEY, JSON.stringify({ ...bag, cvars, aliases: bag.aliases ?? {} })); } catch { /* private mode */ }
  if (liveCvars?.storage === storage) {
    liveCvars.state.cl_skintone = cvars.cl_skintone;
    if (retail || !saved.head || saved.head === 'outfit') liveCvars.state.cl_head = cvars.cl_head;
    liveCvars.persist?.();
  }
}

export function applyLookCvars(storage, state, touched) {
  if (!storage || !touched?.size) return;
  const current = readCustomization(storage);
  let skinTone = current.skinTone;
  let head = current.head;
  if (touched.has('cl_skintone')) {
    const next = state.cl_skintone ? skinToneHex(state.cl_skintone) : null;
    skinTone = next === undefined ? current.skinTone : next;
  }
  if (touched.has('cl_head')) head = !state.cl_head || state.cl_head === 'outfit' ? 'outfit' : (acceptHeadId(state.cl_head) ?? current.head);
  if (skinTone === current.skinTone && head === current.head) return;
  const next = saveCustomization(storage, { ...current, skinTone, head });
  noteLookChanged(next);
  publishPlayerLook();
}
