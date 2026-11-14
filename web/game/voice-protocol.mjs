// Proximity voice signaling. Same shape as the DiRECTOR wall-PA relay:
// one targeted JSON message, SDP split into short chunks, no ICE candidate
// trickle. The server checks this and drops anything else.
const ID = /^[A-Za-z0-9_-]{1,80}$/;

export function voiceSignal(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.to !== 'string' || !ID.test(value.to)) return null;
  if (value.type === 'talk') return typeof value.down === 'boolean' ? { to: value.to, type: 'talk', down: value.down } : null;
  if (value.type === 'ready' || value.type === 'stop') return { to: value.to, type: value.type };
  const sdp = value.type === 'offer' || value.type === 'answer';
  if (!sdp || !Number.isInteger(value.seq) || value.seq < 0 || value.seq > 1000000000) return null;
  if (!Number.isInteger(value.parts) || value.parts < 1 || value.parts > 8) return null;
  if (!Number.isInteger(value.part) || value.part < 0 || value.part >= value.parts) return null;
  if (typeof value.chunk !== 'string' || value.chunk.length < 1 || value.chunk.length > 2800) return null;
  return { to: value.to, type: value.type, seq: value.seq, part: value.part, parts: value.parts, chunk: value.chunk };
}

const COOP = new Set(['zombies', 'survival', 'survival_coop', 'coop']);

// Teammates hear the radio at any distance. Everyone else is silent here;
// the caller applies proximity for that case. Free-for-all has no teammates.
export function hearsOnRadio(playlist, me, them) {
  if (!me || !them || me.id == null || them.id == null || String(me.id) === String(them.id)) return false;
  const mode = String(playlist || 'tdm');
  if (mode === 'ffa') return false;
  if (COOP.has(mode)) return true;
  if (mode === 'director') return me.role === 'player' && them.role === 'player';
  if (them.friendly === true) return true;
  if (them.friendly === false) return false;
  return me.team != null && me.team !== '' && me.team === them.team;
}

// 'radio' is the filtered team channel. 'world' is raw positional voice.
// 'silent' means this listener should not hear the speaker.
export function voiceRoute(playlist, me, them, distance, range, { wasWorld = false } = {}) {
  if (hearsOnRadio(playlist, me, them)) return 'radio';
  if (!Number.isFinite(distance) || !Number.isFinite(range) || range <= 0) return 'silent';
  const limit = wasWorld ? range * 1.12 : range;
  return distance <= limit ? 'world' : 'silent';
}
