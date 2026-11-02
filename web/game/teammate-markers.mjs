import { normalizePlayerHex } from './player-color.mjs';
// Project a world point with the same 4:3-horizontal FOV the match camera uses.
// Retail axes are Z-up. Positive pitch looks down.
const projForward = [0, 0, 0], projRight = [0, 0, 0], projUp = [0, 0, 0], projDelta = [0, 0, 0];
export function projectWorldPoint(camera, point, width, height) {
  if (!camera?.position || !point || !(width > 0) || !(height > 0)) return null;
  const px = point[0], py = point[1], pz = point[2], cx = camera.position[0], cy = camera.position[1], cz = camera.position[2];
  if (![px, py, pz, cx, cy, cz, camera.yaw, camera.pitch, camera.fov].every(Number.isFinite)) return null;
  const yaw = camera.yaw, pitch = camera.pitch;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  projForward[0] = cp * cyaw; projForward[1] = cp * syaw; projForward[2] = -sp;
  projRight[0] = syaw; projRight[1] = -cyaw; projRight[2] = 0;
  projUp[0] = sp * cyaw; projUp[1] = sp * syaw; projUp[2] = cp;
  projDelta[0] = px - cx; projDelta[1] = py - cy; projDelta[2] = pz - cz;
  const forward = projForward, right = projRight, up = projUp, delta = projDelta;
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
  const present = new Set();
  const head = [0, 0, 0];
  return {
    element: layer,
    render(camera, players, { enabled = true, width, height } = {}) {
      layer.hidden = !enabled;
      if (!enabled) return;
      const box = width && height ? { width, height } : parent.getBoundingClientRect?.() ?? { width, height };
      const w = width || box.width, h = height || box.height;
      present.clear();
      for (const p of players ?? []) {
        if (!p || !p.friendly || p.alive === false || p.you || !Array.isArray(p.position) || p.position.length < 3) continue;
        const key = p.id ?? p.name;
        present.add(key);
        head[0] = p.position[0]; head[1] = p.position[1]; head[2] = p.position[2] + (p.downed ? 36 : 72);
        const at = projectWorldPoint(camera, head, w, h);
        const marker = { id: p.id, name: String(p.name || 'Teammate').slice(0, 24), downed: !!p.downed, color: normalizePlayerHex(p.color) ?? '' };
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
