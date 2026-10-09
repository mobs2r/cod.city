import { normalizeCustomization } from '../customization.mjs';

const text = (v, max = 40) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '';
export function normalizeNameStyle(value) {
  return { color: /^#[\da-f]{6}$/i.test(value?.color ?? value?.profileNameColor ?? '') ? (value.color ?? value.profileNameColor) : '#e4ebdb',
    font: /^[a-z][a-z0-9 -]{0,49}$/i.test(value?.font ?? value?.profileNameFont ?? '') ? (value.font ?? value.profileNameFont) : 'Arial' };
}
export function favoriteWeapon(usage, fallback = null) {
  return [...usage].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ?? fallback;
}
const weaponId = v => typeof v === 'string' && /^[a-z0-9_]{1,100}$/i.test(v);
export function normalizeLineupPlayer(value) {
  return { id: text(value?.id, 80), name: text(value?.name) || 'Player', clan: text(value?.clan, 4), nameStyle: normalizeNameStyle(value?.nameStyle),
    appearance: value?.appearance ? normalizeCustomization(value.appearance) : null, favoriteWeapon: weaponId(value?.favoriteWeapon) ? value.favoriteWeapon : null };
}
// Presentation only: these packets never supply identities, permissions or XP.
export function validPresentationChunk(d) {
  return !!d && Number.isSafeInteger(d.seq) && d.seq >= 0 && d.seq <= 10000000 && Number.isInteger(d.parts) && d.parts >= 1 && d.parts <= 40 && Number.isInteger(d.part) && d.part >= 0 && d.part < d.parts && typeof d.chunk === 'string' && d.chunk.length <= 900;
}
export function presentationChunks(player, seq) {
  const normalized=normalizeLineupPlayer(player);
  if(normalized.appearance){
    const a=normalized.appearance,priority=new Set([a.weapon,normalized.favoriteWeapon,normalized.favoriteWeapon?.replace(/_mp$/,'_zm')]);
    const skins={};let size=0;
    for(const [id,skin]of Object.entries(a.weaponSkins).sort(([a],[b])=>Number(priority.has(b))-Number(priority.has(a)))){
      if(skin==='standard'&&!priority.has(id))continue;
      const bytes=id.length+skin.length+6;if(size+bytes>18000)continue;size+=bytes;skins[id]=skin;
    }
    a.weaponSkins=skins;
  }
  const json = JSON.stringify(normalized);
  if (json.length > 36000) return [];
  const parts = Math.ceil(json.length / 900);
  return Array.from({ length: parts }, (_, part) => ({ seq, parts, part, chunk: json.slice(part * 900, (part + 1) * 900) }));
}
let sequence=0;
export function createMatchPresentation(player, net = null) {
  const id = net?.you ?? 'local', usage = new Map(), roster = new Map((net?.players ?? []).map(p => [p.id, normalizeLineupPlayer(p)])), pending = new Map(), remoteUsage = new Map();
  let time = 0, next = 0, queue = [], sendAt = 0;
  const local = normalizeLineupPlayer({ ...player, id }); roster.set(id, local);
  const unsubscribe = net?.onRelay(message => {
    if(!roster.has(message.from)||message.from===id)return;
    if(message.kind==='state'){
      const weapon=message.data?.weapon;if(!weaponId(weapon))return;
      const remote=remoteUsage.get(message.from)??{usage:new Map()};
      remote.weapon=weapon;remote.seen=time;remote.active=message.data.alive!==false&&!message.data.out;remoteUsage.set(message.from,remote);return;
    }
    if (message.kind !== 'appearance' || !validPresentationChunk(message.data)) return;
    const d = message.data; let packet = pending.get(message.from);
    if (packet && d.seq < packet.seq) return;
    if (!packet || d.seq > packet.seq) { packet = { seq: d.seq, parts: d.parts, chunks: new Map() }; pending.set(message.from, packet); }
    if (packet.parts !== d.parts) return;
    packet.chunks.set(d.part, d.chunk);
    if (packet.chunks.size === d.parts) {
      try { const received = normalizeLineupPlayer(JSON.parse(Array.from({length:d.parts},(_,i)=>packet.chunks.get(i)).join(''))); roster.set(message.from, { ...received, id: message.from, name: roster.get(message.from).name }); } catch {}
    }
  });
  return {
    tick(dt, weapon) {
      if (!(dt > 0) || !Number.isFinite(dt)) return;
      const step = Math.min(dt, .1); time += step;
      if (weaponId(weapon)) usage.set(weapon, (usage.get(weapon) ?? 0) + step);
      local.favoriteWeapon = favoriteWeapon(usage);
      for(const r of remoteUsage.values())if(r.active&&time-r.seen<=.5)r.usage.set(r.weapon,(r.usage.get(r.weapon)??0)+step);
      if (net && time >= next && !queue.length) { queue = presentationChunks(local, ++sequence); next = time + 8; }
      if (queue.length && time >= sendAt) { net.relay('appearance', queue.shift()); sendAt = time + .15; }
    },
    players: () => [...roster.values()].map(p => normalizeLineupPlayer({...p,favoriteWeapon:favoriteWeapon(remoteUsage.get(p.id)?.usage??[],p.favoriteWeapon)})),
    dispose() { unsubscribe?.(); pending.clear();remoteUsage.clear(); queue = []; },
  };
}
