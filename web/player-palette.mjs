export function normalizeHex(input) {
  const hex = String(input ?? '').trim().replace(/^#/, '');
  if (/^[\da-f]{3}$/i.test(hex)) return '#' + [...hex].map(c => c + c).join('').toLowerCase();
  return /^[\da-f]{6}$/i.test(hex) ? '#' + hex.toLowerCase() : null;
}

function hslHex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const channel = n => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return '#' + channel(0) + channel(8) + channel(4);
}

const hues = ['Red', 'Orange', 'Gold', 'Lime', 'Green', 'Mint', 'Cyan', 'Azure', 'Blue', 'Violet', 'Magenta', 'Rose'];
const tones = [['Ice', .94, .65], ['Pastel', .84, .72], ['Light', .73, .78], ['Soft', .62, .7], ['Bright', .52, .92], ['Rich', .43, .86], ['Muted', .38, .4], ['Deep', .29, .68], ['Dark', .2, .55], ['Ink', .12, .4]];
export const PLAYER_PALETTE = Object.freeze([
  ...Array.from({ length: 12 }, (_, i) => ({ hex: hslHex(0, 0, 1 - i / 11), name: i === 0 ? 'White' : i === 11 ? 'Black' : `Gray ${i}` })),
  ...tones.flatMap(([tone, lightness, saturation]) => hues.map((name, i) => ({ hex: hslHex(i * 30, saturation, lightness), name: `${tone} ${name.toLowerCase()}` }))),
].map(Object.freeze));

export function playerPaletteMarkup() {
  return `<div class="player-palette-tools"><button type="button" id="player-area-original" aria-pressed="false">Original</button><label class="player-custom-color" title="Choose any color"><span>Custom</span><input type="color" id="player-color-custom" value="#ffffff" aria-label="Custom part color"></label><label class="player-hex-label"><span class="sr-only">Hex color</span><input id="player-color-hex" value="#FFFFFF" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Hex color" placeholder="#RRGGBB"></label></div><div class="player-palette" role="group" aria-label="132 part colors">${PLAYER_PALETTE.map((c, i) => `<button type="button" data-player-color="${c.hex}" tabindex="${i ? -1 : 0}" aria-label="${c.name}, ${c.hex}" title="${c.name} · ${c.hex.toUpperCase()}" aria-pressed="false" style="--swatch:${c.hex}"></button>`).join('')}</div><span id="player-color-status" class="player-color-status" role="status" aria-live="polite"></span>`;
}

export function mountPlayerPalette(parent, { onChange, signal }) {
  const $ = s => parent.querySelector(s), buttons = [...parent.querySelectorAll('[data-player-color]')];
  const hex = $('#player-color-hex'), custom = $('#player-color-custom'), original = $('#player-area-original'), status = $('#player-color-status');
  const select = color => { onChange(color); sync(color === null ? { tint: null, saturation: 0, lightness: 50 } : { tint: color }); };
  function sync(color) {
    const selected = normalizeHex(color.tint), neutral = !selected && color.saturation === 0 && color.lightness === 50;
    original.setAttribute('aria-pressed', String(neutral));
    custom.value = selected ?? '#ffffff'; hex.value = selected?.toUpperCase() ?? ''; hex.removeAttribute('aria-invalid');
    status.textContent = selected ? (PLAYER_PALETTE.find(c => c.hex === selected)?.name ?? 'Custom') + ' · ' + selected.toUpperCase() : neutral ? 'Original texture' : 'Saved tint';
    const index = Math.max(0, buttons.findIndex(b => b.dataset.playerColor === selected));
    buttons.forEach((b, i) => { b.setAttribute('aria-pressed', String(b.dataset.playerColor === selected)); b.tabIndex = i === index ? 0 : -1; });
  }
  buttons.forEach((b, i) => {
    b.addEventListener('click', () => select(b.dataset.playerColor), { signal });
    b.addEventListener('keydown', e => {
      const next = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - 12, ArrowDown: i + 12, Home: i - i % 12, End: Math.min(buttons.length - 1, i - i % 12 + 11) }[e.key];
      if (next === undefined) return;
      e.preventDefault(); const target = buttons[Math.max(0, Math.min(buttons.length - 1, next))];
      buttons.forEach(button => button.tabIndex = button === target ? 0 : -1); target.focus();
    }, { signal });
  });
  original.addEventListener('click', () => select(null), { signal });
  custom.addEventListener('input', () => select(custom.value), { signal });
  const applyHex = () => {
    const color = normalizeHex(hex.value);
    if (color) select(color);
    else { hex.setAttribute('aria-invalid', 'true'); status.textContent = 'Use a hex color such as #27BFA3'; }
  };
  hex.addEventListener('change', applyHex, { signal });
  hex.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyHex(); } }, { signal });
  return { sync };
}
