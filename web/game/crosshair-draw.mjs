// Canvas crosshair. Drawn when the look changes, and on a short timer only while
// a cosmetic reaction (pulse, rainbow, hit, recoil kick) is actually running.
import {
  builtinShape, cosmeticGap, crosshairPixels, crosshairRgb, normalizeProfiles, normalizeStyle, onCrosshairHit, styleForWeapon,
} from './crosshair-style.mjs';

const SIZE = 256;
const images = new Map();

function shapeImage(index, onReady) {
  const shape = builtinShape(index);
  if (!shape.route || typeof Image !== 'function') return null;
  let entry = images.get(shape.route);
  if (!entry) {
    const img = new Image();
    entry = { img, ready: false };
    img.onload = () => { entry.ready = true; onReady?.(); };
    img.src = shape.route;
    images.set(shape.route, entry);
  }
  return entry.ready ? entry.img : null;
}

function backing(canvas, cssW, cssH, crisp) {
  const dpr = crisp ? 1 : Math.min(2, globalThis.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = !crisp;
  return ctx;
}

function fillRect(ctx, x, y, w, h, color, outline) {
  if (w <= 0 || h <= 0) return;
  if (outline > 0) {
    ctx.fillStyle = '#000';
    ctx.fillRect(x - outline, y - outline, w + outline * 2, h + outline * 2);
  }
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function drawDot(ctx, shape, size, color, outline) {
  const s = size;
  ctx.fillStyle = color;
  if (shape === 1) {
    ctx.beginPath(); ctx.arc(0, 0, s / 2 + outline, 0, Math.PI * 2); ctx.fillStyle = '#000'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, s / 2, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    return;
  }
  if (shape === 2) {
    ctx.beginPath(); ctx.moveTo(0, -s / 2 - outline); ctx.lineTo(s / 2 + outline, 0); ctx.lineTo(0, s / 2 + outline); ctx.lineTo(-s / 2 - outline, 0); ctx.closePath(); ctx.fillStyle = '#000'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, -s / 2); ctx.lineTo(s / 2, 0); ctx.lineTo(0, s / 2); ctx.lineTo(-s / 2, 0); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    return;
  }
  if (shape === 3) {
    fillRect(ctx, -s / 2, -1, s, 2, color, outline);
    fillRect(ctx, -1, -s / 2, 2, s, color, outline);
    return;
  }
  fillRect(ctx, -s / 2, -s / 2, s, s, color, outline);
}

// Returns 'pending' while a built-in image is still loading.
export function paintCrosshair(canvas, style, options = {}) {
  const cssW = options.width || canvas.clientWidth || SIZE;
  const cssH = options.height || canvas.clientHeight || SIZE;
  const crisp = !!options.crisp;
  const ctx = backing(canvas, cssW, cssH, crisp);
  if (!ctx) return 'ok';
  ctx.clearRect(0, 0, cssW, cssH);
  if (options.background) {
    ctx.fillStyle = options.background === 'light' ? '#d5d0c4' : '#121816';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.fillStyle = options.background === 'light' ? '#c4bfb2' : '#1c2622';
    for (let i = 0; i < 8; i++) ctx.fillRect((i * 37) % cssW, (i * 53) % cssH, 18, 10);
  }
  const base = normalizeStyle(style);
  const look = options.profiles ? styleForWeapon(base, options.profiles, options.weapon) : base;
  const ads = !!options.ads;
  const sniper = ads && options.weaponClass === 'sniper' && look.sniperWidth > 0;
  if (!options.enabled && options.enabled !== undefined) return 'ok';
  if (look.hideAds === 1 && ads && !sniper) return 'ok';
  const now = options.now || 0;
  const firing = !!options.firing || (options.kickUntil || 0) > now;
  const rgb = crosshairRgb(look, {
    friendly: !!options.friendly,
    flash: options.flash || null,
    hue: (now / 16) % 360,
  });
  const color = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  ctx.save();
  ctx.translate(cssW / 2, cssH / 2);
  const pulse = look.pulse === 1 ? 1 + Math.sin(now / 180) * 0.06 : 1;
  const expand = options.expand || 1;
  ctx.scale(pulse * expand, pulse * expand);
  ctx.rotate((look.rotation || 0) * Math.PI / 180);
  ctx.globalAlpha = look.useAlpha === 1 ? look.alpha : 1;
  if (!crisp) { ctx.shadowColor = 'rgba(0,0,0,.85)'; ctx.shadowBlur = 2; }
  const outline = look.outline === 1 ? Math.max(1, Math.round(look.outlineThickness)) : (crisp ? 1 : 0);
  if (sniper) {
    const thick = Math.max(crisp ? 2 : 1, look.sniperWidth * 2);
    fillRect(ctx, -36, -thick / 2, 72, thick, color, outline);
    fillRect(ctx, -thick / 2, -36, thick, 72, color, outline);
    ctx.restore();
    return 'ok';
  }
  if (look.style === 4 && look.shape > 0) {
    const img = shapeImage(look.shape, options.onImage);
    if (!img) { ctx.restore(); return 'pending'; }
    ctx.shadowBlur = 0;
    ctx.drawImage(img, -24, -24, 48, 48);
    ctx.restore();
    return 'ok';
  }
  const thickPx = Math.max(crisp ? 2 : 1, crosshairPixels(look.size, look.gap, look.thickness).thick);
  const sides = [
    ['top', 0, -1],
    ['bottom', 0, 1],
    ['left', -1, 0],
    ['right', 1, 0],
  ];
  for (const [side, sx, sy] of sides) {
    if (look.t === 1 && side === 'top') continue;
    const lengthKey = side === 'top' ? 'lenTop' : side === 'bottom' ? 'lenBottom' : side === 'left' ? 'lenLeft' : 'lenRight';
    const size = look.split === 1 ? look[lengthKey] : look.size;
    const gap = cosmeticGap(look, { weaponClass: options.weaponClass, firing, side: look.split === 1 ? side : '' });
    const px = crosshairPixels(size, gap, look.thickness);
    if (px.length <= 0) continue;
    const along = px.inner;
    if (sy) fillRect(ctx, -thickPx / 2, sy < 0 ? -(along + px.length) : along, thickPx, px.length, color, outline);
    else fillRect(ctx, sx < 0 ? -(along + px.length) : along, -thickPx / 2, px.length, thickPx, color, outline);
  }
  if (look.dot === 1) drawDot(ctx, look.dotShape, Math.max(crisp ? 3 : 2, look.dotSize * 2), color, outline);
  if (look.circle === 1 && look.circleRadius > 0) {
    ctx.beginPath();
    ctx.arc(0, 0, look.circleRadius, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(crisp ? 2 : 1, look.circleThickness) + outline * 2;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, look.circleRadius, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(crisp ? 2 : 1, look.circleThickness);
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
  return 'ok';
}

const mounts = new WeakMap();

export function mountCrosshairBox(element) {
  const existing = mounts.get(element);
  if (existing) return existing;
  if (!element?.ownerDocument?.createElement || typeof element.querySelector !== 'function') return { update() {}, dispose() {} };
  const doc = element.ownerDocument;
  const canvas = doc.createElement('canvas');
  canvas.className = 'xh-canvas';
  canvas.width = SIZE; canvas.height = SIZE;
  canvas.style.width = `${SIZE}px`; canvas.style.height = `${SIZE}px`;
  element.append(canvas);
  if (doc.documentElement) doc.documentElement.dataset.xhLive = '1';
  let alive = true, frame = 0, dirty = false, view = {};
  let kickUntil = 0, hitUntil = 0, killUntil = 0;
  let look = null, lookStyle = null, lookProfiles = null, lookWeapon = undefined;
  let sameAds = false, sameFiring = false, sameFriendly = false, sameCrisp = false, sameEnabled = true, sameClass = undefined;
  const stopHit = onCrosshairHit(killed => {
    const now = performance.now();
    if (killed) killUntil = now + 240;
    else if (killUntil < now) hitUntil = now + 130;
    schedule(now);
  });
  function currentLook() {
    const style = view.style;
    if (look && lookStyle === style && lookProfiles === view.profiles && lookWeapon === view.weapon) return look;
    lookStyle = style; lookProfiles = view.profiles; lookWeapon = view.weapon;
    look = styleForWeapon(style, view.profiles, view.weapon);
    return look;
  }
  function animated(now) {
    const painted = currentLook();
    return dirty || painted.rainbow === 1 || painted.pulse === 1 || kickUntil > now || hitUntil > now || killUntil > now;
  }
  function draw(now) {
    if (!alive) return;
    const look = currentLook();
    const kill = killUntil > now, hit = !kill && hitUntil > now;
    const flash = kill && look.kill === 1 ? [look.hitR, 220, 80] : hit && look.hit === 1 ? [look.hitR, look.hitG, look.hitB] : null;
    const expand = (kill && look.kill === 2) ? 1.45 : (hit && look.hit === 2) ? 1.28 : 1;
    const crisp = !!view.crisp;
    canvas.classList.toggle('xh-crisp', crisp);
    element.classList.toggle('xh-keep', look.hideAds !== 1);
    const state = paintCrosshair(canvas, look, {
      width: SIZE, height: SIZE, crisp, ads: !!view.ads, firing: !!view.firing, kickUntil, weapon: view.weapon,
      weaponClass: view.weaponClass, friendly: !!view.friendly, now, flash, expand, enabled: view.enabled !== false,
      onImage: () => { dirty = true; schedule(performance.now()); },
    });
    dirty = state === 'pending';
  }
  function schedule(now) {
    draw(now);
    if (animated(now)) { if (!frame) frame = element.ownerDocument.defaultView?.requestAnimationFrame(tick) || 0; }
    else if (frame) { element.ownerDocument.defaultView?.cancelAnimationFrame(frame); frame = 0; }
  }
  function tick(now) {
    frame = 0;
    if (!alive) return;
    schedule(now);
  }
  const api = {
    update(next = {}) {
      if (!alive) return;
      const now = performance.now();
      const unchanged = next.style === view.style && next.profiles === view.profiles && next.weapon === view.weapon
        && !!next.ads === sameAds && !!next.firing === sameFiring && !!next.friendly === sameFriendly
        && !!next.crisp === sameCrisp && next.enabled !== false === sameEnabled && next.weaponClass === sameClass;
      view = next;
      sameAds = !!next.ads; sameFiring = !!next.firing; sameFriendly = !!next.friendly;
      sameCrisp = !!next.crisp; sameEnabled = next.enabled !== false; sameClass = next.weaponClass;
      if (next.shot) {
        const painted = currentLook();
        if (painted.style === 3 || painted.recoil === 1) kickUntil = now + 140;
      }
      if (unchanged && !animated(now)) return;
      schedule(now);
    },
    dispose() {
      alive = false;
      if (frame) element.ownerDocument.defaultView?.cancelAnimationFrame(frame);
      stopHit();
      canvas.remove();
      mounts.delete(element);
    },
  };
  mounts.set(element, api);
  return api;
}

export function syncCrosshairs(root, view) {
  const nodes = typeof root?.querySelectorAll === 'function' ? root.querySelectorAll('.kino-crosshair, .dedicated-reticle, .fps-crosshair') : [];
  for (const el of nodes) mountCrosshairBox(el).update(view);
}

export { normalizeProfiles };
