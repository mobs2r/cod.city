// Minimal loading screen for match start while WASM modules and zones stream in.
// Usage: const loading = showLoadingScreen({ title: 'Kino der Toten', mode: 'ZOMBiES' });
//        loading.progress(.4, 'Loading zone…'); …; loading.done();
import { cityWordmark } from './brand.mjs';
const STYLE = '.wii-loading{position:fixed;inset:0;z-index:260;display:grid;place-items:center;background:#050a07;color:#dcead6;font:12px system-ui,sans-serif}' +
  '.wii-loading-card{display:grid;gap:12px;width:min(360px,80vw)}.wii-loading-card small{color:#8fae8c;letter-spacing:.2em}' +
  '.wii-loading-bar{height:2px;background:#1b2b20}.wii-loading-bar b{display:block;height:100%;width:0;background:#d6ebcf;transition:width .2s}';

export function clampProgress(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

export function showLoadingScreen({ title = '', mode = '', document: doc = document } = {}) {
  if (!doc.getElementById('wii-loading-style')) {
    const style = doc.createElement('style'); style.id = 'wii-loading-style'; style.textContent = STYLE; doc.head.append(style);
  }
  const root = doc.createElement('section');
  root.className = 'wii-loading';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  const card = doc.createElement('div'); card.className = 'wii-loading-card';
  const brand = doc.createElement('div'); brand.className = 'wii-loading-brand'; brand.innerHTML = cityWordmark();
  const label = doc.createElement('small'); label.textContent = [mode, title].filter(Boolean).join(' · ') || 'Loading';
  const track = doc.createElement('div'); track.className = 'wii-loading-bar';
  const bar = doc.createElement('b'); track.append(bar);
  card.append(brand, label, track); root.append(card); doc.body.append(root);
  let closed = false;
  return {
    progress(value, text) {
      if (closed) return;
      bar.style.width = (clampProgress(value) * 100).toFixed(1) + '%';
      if (text) root.setAttribute('aria-label', text);
    },
    done() { if (!closed) { closed = true; root.remove(); } },
  };
}
