import { normalizePlayerHex } from './player-color.mjs';
// Project a world point with the same 4:3-horizontal FOV the match camera uses.
// Retail axes are Z-up. Positive pitch looks down.
export function projectWorldPoint(camera, point, width, height) {
  if (!camera?.position || !point || !(width > 0) || !(height > 0)) return null;
  const [px, py, pz] = point, [cx, cy, cz] = camera.position;
  if (![px, py, pz, cx, cy, cz, camera.yaw, camera.pitch, camera.fov].every(Number.isFinite)) return null;
  const yaw = camera.yaw, pitch = camera.pitch;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const forward = [cp * cyaw, cp * syaw, -sp];
  const right = [syaw, -cyaw, 0];
  const up = [sp * cyaw, sp * syaw, cp];
  const delta = [px - cx, py - cy, pz - cz];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const depth = dot(delta, forward);
  if (depth < 8) return null;
  const aspect = width / height;
  const tanV = Math.tan(camera.fov * Math.PI / 360) / (4 / 3);
  const tanH = tanV * aspect;
  const x = dot(delta, right) / depth / tanH;
  const y = dot(delta, up) / depth / tanV;
  if (Math.abs(x) > 1.15 || Math.abs(y) > 1.15) return null;
  return { x: (x * .5 + .5) * width, y: (.5 - y * .5) * height, depth };
}

export function friendlyMarkers(players, { enabled = true } = {}) {
  if (!enabled) return [];
  return (players ?? []).filter(p => p && p.friendly && p.alive !== false && !p.you && Array.isArray(p.position) && p.position.length >= 3).map(p => ({
    id: p.id, name: String(p.name || 'Teammate').slice(0, 24), downed: !!p.downed, color: normalizePlayerHex(p.color) ?? '',
    position: [p.position[0], p.position[1], p.position[2] + (p.downed ? 36 : 72)],
  }));
}

export function mountTeammateMarkers(parent) {
  const doc = parent.ownerDocument, layer = doc.createElement('div');
  layer.className = 'tm-layer'; layer.setAttribute('aria-hidden', 'true'); parent.append(layer);
  const entries = new Map();
  return {
    element: layer,
    render(camera, players, { enabled = true, width, height } = {}) {
      layer.hidden = !enabled;
      if (!enabled) return;
      const box = width && height ? { width, height } : parent.getBoundingClientRect?.() ?? { width, height };
      const w = width || box.width, h = height || box.height;
      const present = new Set();
      for (const marker of friendlyMarkers(players, { enabled })) {
        const key = marker.id ?? marker.name;
        present.add(key);
        const at = projectWorldPoint(camera, marker.position, w, h);
        let entry = entries.get(key);
        if (!at) { if (entry) entry.el.hidden = true; continue; }
        if (!entry) {
          const el = doc.createElement('div'), chevron = doc.createElement('i'), name = doc.createElement('b'), tag = doc.createElement('small');
          el.className = 'tm-marker'; chevron.className = 'tm-chevron'; chevron.setAttribute('aria-hidden', 'true');
          tag.textContent = 'DOWN'; el.append(chevron, name, tag); layer.append(el);
          entries.set(key, entry = { el, name, tag });
        }
        const { el, name, tag } = entry;
        el.hidden = false; el.dataset.downed = String(marker.downed); tag.hidden = !marker.downed;
        const accent = marker.color || '';
        if (typeof el.style.setProperty === 'function') {
          if (accent) el.style.setProperty('--tm-player', accent); else el.style.removeProperty('--tm-player');
        } else if (accent) el.style['--tm-player'] = accent;
        el.style.left = `${at.x}px`; el.style.top = `${at.y}px`;
        if (name.textContent !== marker.name) name.textContent = marker.name;
      }
      for (const [key, entry] of entries) if (!present.has(key)) { entry.el.remove(); entries.delete(key); }
    },
    dispose() { entries.clear(); layer.remove(); },
  };
}
