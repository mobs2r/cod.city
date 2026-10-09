const token = v => typeof v === 'string' && /^[a-z0-9_]{1,48}$/.test(v);
const req = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(v);
export const DIRECTOR_ACTIONS = Object.freeze(['ready', 'upgrade']);
export const SECTOR_ACTIONS = Object.freeze(['unlock', 'power', 'shutdown', 'upgrade', 'install', 'perk', 'salvage']);
export function directorCommand(d, survivor = false) {
  if (!d || !req(d.req) || !(survivor ? SECTOR_ACTIONS : DIRECTOR_ACTIONS).includes(d.action)) return null;
  if (survivor && !token(d.sector)) return null;
  if ((d.action === 'upgrade' && !survivor || ['install', 'perk', 'salvage'].includes(d.action)) && !token(d.item)) return null;
  return { req: d.req, action: d.action, ...(survivor ? { sector: d.sector } : {}), ...(token(d.item) ? { item: d.item } : {}) };
}
export function directorActionResult(d) {
  if (!d || !req(d.req) || typeof d.ok !== 'boolean') return null;
  const reasons = ['invalid', 'phase', 'budget', 'locked', 'no_power', 'capacity', 'limit', 'already_owned', 'too_far', 'not_ready'];
  if (!d.ok && !reasons.includes(d.reason)) return null;
  if (typeof d.to !== 'string' || d.to.length > 64) return null;
  return { req: d.req, to: d.to, ok: d.ok, ...(!d.ok ? { reason: d.reason } : {}) };
}
export function directorVoiceSignal(d) {
  if (!d || typeof d.to !== 'string' || d.to.length > 64) return null;
  if (['offer', 'answer'].includes(d.type) && Number.isInteger(d.seq) && d.seq >= 0 && d.seq <= 1000000000 && Number.isInteger(d.parts) && d.parts >= 1 && d.parts <= 8 && Number.isInteger(d.part) && d.part >= 0 && d.part < d.parts && typeof d.chunk === 'string' && d.chunk.length <= 2800) return { to: d.to, type: d.type, seq: d.seq, part: d.part, parts: d.parts, chunk: d.chunk };
  if (['stop', 'ready'].includes(d.type)) return { to: d.to, type: d.type };
  return null; // complete ICE SDP, no arbitrary candidate/event payloads
}
