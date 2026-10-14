// On-screen Wii Remote and Nunchuk button glyphs for prompts ("Press [A]").
// Plain HTML + CSS shapes (wii-remote.css), no Nintendo artwork.
const LABELS = Object.freeze({ a: 'A', b: 'B', plus: '+', minus: '−', home: 'Home', one: '1', two: '2', c: 'C', z: 'Z', dpad: 'D-pad', stick: 'Control Stick', shake: 'Shake', point: 'Point' });
const DPAD = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 1h6v6h6v6h-6v6H7v-6H1V7h6z"/></svg>';
const HOME = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10 10 3l7 7M5.5 8.5V17h9V8.5"/></svg>';

export function wiiGlyph(name) {
  const key = String(name).toLowerCase();
  if (!(key in LABELS)) throw new Error(`Unknown Wii Remote button: ${name}`);
  const face = key === 'dpad' ? DPAD : key === 'home' ? HOME : key === 'stick' ? '<i aria-hidden="true"></i>' : key === 'shake' ? '〰' : key === 'point' ? '◎' : LABELS[key];
  return `<span class="wii-glyph wii-glyph-${key}" role="img" aria-label="${LABELS[key]}">${face}</span>`;
}

// "[A] Select · [B] Back" -> glyph HTML. Text outside brackets is escaped.
export function wiiPrompt(text) {
  const escape = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return String(text).split(/(\[[a-z0-9-]+\])/i).map(part => {
    const match = /^\[([a-z0-9-]+)\]$/i.exec(part);
    if (match && match[1].toLowerCase() in LABELS) return wiiGlyph(match[1]);
    return escape(part);
  }).join('');
}

