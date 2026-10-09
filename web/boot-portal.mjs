import { createPortalLetters, stepPortalLetters } from './portal-physics.mjs';
import { loadPortalArtwork, preparePortalArtwork } from './portal-art.mjs';

export const PORTAL_DURATION = 1900;

export function portalFrame(progress, width, height, startRadius = 10, origin = {}) {
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  const opening = Math.max(0, (p - .1) / .9);
  // Begin with the transparent dot, then travel through it into the channels.
  const eased = opening < .5 ? 4 * opening ** 3 : 1 - (-2 * opening + 2) ** 3 / 2;
  const cx = Number.isFinite(origin.centerX) ? origin.centerX : width / 2;
  const cy = Number.isFinite(origin.centerY) ? origin.centerY : height / 2;
  const endRadius = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy)) + 4;
  return {
    radius: startRadius + (endRadius - startRadius) * eased,
    menuScale: .965 + .035 * eased,
  };
}

function signalPoints(time, pointer = { x: 0, y: 0 }, strand = 0, portal = {}) {
  const px = Math.max(-1, Math.min(1, Number(pointer.x) || 0));
  const py = Math.max(-1, Math.min(1, Number(pointer.y) || 0));
  const t = Number(time) || 0;
  return Array.from({ length: 101 }, (_, i) => {
    const x = i * 10;
    const envelope = Math.sin(i / 100 * Math.PI) ** 1.2;
    const influence = Math.exp(-(((x - (px + 1) * 500) / 180) ** 2));
    const wave = Math.sin(x * .006 + t * .55 + strand * .52) * (18 + strand * 2.5)
      + Math.sin(x * .018 - t * .8 + strand) * 4
      + Math.sin(x * .12 + t * 2 + strand * 1.3) * .7;
    const screenX = portal.width > 0 ? x / 1000 * portal.width : x;
    const response = influence * (py * 96 + px * Math.sin(x * .028 + strand) * 18);
    // The splash glyphs are physical anchors for the ribbons. Their screen
    // positions are sampled by mountBootPortal, so a dragged letter creates a
    // local bend instead of merely moving on top of a static decoration.
    const anchors = Array.isArray(portal.anchors) ? portal.anchors : [];
    const signalCenter = (portal.signalTop ?? 0) + (portal.signalHeight ?? 0) / 2;
    const anchorResponse = anchors.reduce((sum, anchor) => {
      const ax = Number(anchor?.x), ay = Number(anchor?.y);
      if (!Number.isFinite(ax) || !Number.isFinite(ay) || !(portal.width > 0)) return sum;
      const spread = Math.max(52, Math.min(180, Number(anchor.radius) || 92));
      const local = Math.exp(-(((screenX - ax) / spread) ** 2));
      const weight = Math.max(0, Math.min(3, Number(anchor.weight) || .18));
      const vertical = (ay - signalCenter) * .105 + (Number(anchor.velocityY) || 0) * .045;
      return sum + local * vertical * weight * (1 + strand * .035);
    }, 0);
    const impulse = portal.dragImpulse;
    const impulseResponse = impulse && Number.isFinite(impulse.x) && Number.isFinite(impulse.y)
      ? Math.exp(-(((screenX - impulse.x) / Math.max(62, Number(impulse.radius) || 120)) ** 2))
        * (Number(impulse.velocityY) * .5 - Number(impulse.velocityX) * .08) * (Number(impulse.strength) || 0)
      : 0;
    const y = 110 + envelope * (wave + response + anchorResponse + impulseResponse + (strand - 4) * 5);
    if (!(portal.radius > 0 && portal.width > 0 && portal.signalHeight > 0)) return [x, y];
    // Push each actual screen-space ribbon sample outside the expanding circle.
    // Both axes stretch, so the ribbons fan outward rather than fading away.
    const screenY = portal.signalTop + y / 220 * portal.signalHeight;
    const dx = screenX - (portal.centerX ?? portal.width / 2), dy = screenY - (portal.centerY ?? portal.height / 2);
    const distance = Math.hypot(dx, dy), edge = portal.radius + 18 + strand * 2;
    const push = Math.max(0, edge - distance);
    const nx = distance > .001 ? dx / distance : 0, ny = distance > .001 ? dy / distance : 1;
    return [x + nx * push / portal.width * 1000, y + ny * push / portal.signalHeight * 220];
  });
}

export function signalPath(time, pointer = { x: 0, y: 0 }, strand = 0, portal = {}) {
  return signalPoints(time, pointer, strand, portal).map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
}

export function ribbonPath(time, pointer = { x: 0, y: 0 }, strand = 0, portal = {}) {
  const points = signalPoints(time, pointer, strand, portal);
  const edge = (point, i, sign) => {
    const previous = points[Math.max(0, i - 1)], next = points[Math.min(points.length - 1, i + 1)];
    const dx = next[0] - previous[0], dy = next[1] - previous[1], length = Math.hypot(dx, dy) || 1;
    const thickness = Math.sin(i / (points.length - 1) * Math.PI) ** .8 * (1.1 + strand % 3 * 1.3);
    return `${(point[0] - sign * dy / length * thickness).toFixed(2)},${(point[1] + sign * dx / length * thickness).toFixed(2)}`;
  };
  return points.map((point, i) => `${i ? 'L' : 'M'}${edge(point, i, 1)}`).join(' ') + ' ' +
    points.map((point, i) => `L${edge(point, i, -1)}`).reverse().join(' ') + ' Z';
}

export function sceneryClipPath(time, pointer, metrics) {
  const strands = Array.from({ length: 9 }, (_, strand) => signalPoints(time, pointer, strand, metrics));
  // A selected central strand lets foreground ribbons cross the artwork,
  // while a hard edge still prevents scenery leaking below that shared wave.
  // The upper envelope remains available for callers that need a strict band.
  const boundaryStrand = Number.isInteger(metrics.sceneryStrand) ? strands[Math.max(0,Math.min(8,metrics.sceneryStrand))] : null;
  const edge = strands[0].map((_, i) => [i / 100 * metrics.width,
    metrics.signalTop + (boundaryStrand ? boundaryStrand[i][1] : Math.min(...strands.map(points => points[i][1]))) / 220 * metrics.signalHeight - 4]);
  return `M-100,-100 H${metrics.width + 100} V${edge.at(-1)[1].toFixed(2)} ` +
    edge.reverse().map(([x,y]) => `L${x.toFixed(2)},${y.toFixed(2)}`).join(' ') + ` L-100,${edge.at(-1)[1].toFixed(2)} Z`;
}

export function mountBootPortal({ splash, shell, button, signal, onStart = () => {}, onEntered = () => {} }) {
  const doc = splash.ownerDocument, win = doc.defaultView;
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const paths = [...signal.querySelectorAll('path')];
  const frontPaths = [...(splash.querySelector?.('.boot-signal-front')?.querySelectorAll('path') ?? [])];
  const eraScene = splash.querySelector?.('.boot-era-scene');
  const eraEdge = eraScene?.querySelector('.era-fade-edge');
  const eraClip = eraScene?.querySelector('.era-clip-edge');
  let eraImage = eraScene?.querySelector('image');
  const eraMask = eraScene?.querySelector('mask');
  const target = { x: 0, y: 0 }, pointer = { x: 0, y: 0 };
  let phase = 'idle', frame = 0, fallback = 0, lastSignal = -Infinity;
  let metrics, letters = [], pieces = [], letterLayer, glyphElements = [];
  let dragState = null, dragImpulse = null;
  let artwork = null, artworkPhysics = null;
  if (eraImage && win.fetch && win.DOMParser) {
    loadPortalArtwork(eraImage).then(inline => {
      if (phase !== 'idle') return;
      eraImage.replaceWith(inline); eraImage = artwork = inline; measureSignal();
    }).catch(() => { /* The decorative image remains a usable fallback. */ });
  }

  function currentAnchors() {
    if (phase === 'opening' && letters.length) {
      return letters.filter(letter => !letter.culled).map(letter => ({
        x: letter.x + letter.width / 2, y: letter.y + letter.height / 2,
        radius: Math.max(62, Math.hypot(letter.width, letter.height) * 1.7), weight: 1,
      }));
    }
    return glyphElements.map(element => {
      const rect = element.getBoundingClientRect?.();
      if (!rect) return null;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
        radius: Math.max(62, Math.hypot(rect.width, rect.height) * .75), weight: 1 };
    }).filter(Boolean);
  }

  function setGlyphOffset(element, x, y) {
    element.style?.setProperty('--glyph-drag-x', `${x.toFixed(2)}px`);
    element.style?.setProperty('--glyph-drag-y', `${y.toFixed(2)}px`);
  }

  function beginGlyphDrag(event) {
    if (phase !== 'idle' || event.button > 0) return;
    if (event.target?.closest?.('#classified-key')) return;
    const element = event.target?.closest?.('.boot-letter');
    if (!element || element.closest?.('#enter-city')) return;
    const x = Number(element.dataset?.glyphDragX) || 0, y = Number(element.dataset?.glyphDragY) || 0;
    dragState = { element, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: x, originY: y,
      lastX: event.clientX, lastY: event.clientY, lastTime: win.performance.now(), moved: false };
    element.classList?.add('is-dragging');
    element.setPointerCapture?.(event.pointerId);
    event.preventDefault?.();
  }

  function moveGlyphDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId || phase !== 'idle') return;
    const dx = event.clientX - dragState.startX, dy = event.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < 3) return;
    dragState.moved = true;
    const now = win.performance.now(), elapsed = Math.max(.001, (now - dragState.lastTime) / 1000);
    const velocityX = (event.clientX - dragState.lastX) / elapsed, velocityY = (event.clientY - dragState.lastY) / elapsed;
    dragState.lastX = event.clientX; dragState.lastY = event.clientY; dragState.lastTime = now;
    const x = Math.max(-win.innerWidth * .8, Math.min(win.innerWidth * .8, dragState.originX + dx));
    const y = Math.max(-win.innerHeight * .8, Math.min(win.innerHeight * .8, dragState.originY + dy));
    dragState.element.dataset.glyphDragX = String(x); dragState.element.dataset.glyphDragY = String(y);
    setGlyphOffset(dragState.element, x, y);
    dragImpulse = { x: event.clientX, y: event.clientY, velocityX, velocityY, radius: 115, strength: .7 };
    drawSignal(now);
    event.preventDefault?.();
  }

  function endGlyphDrag(event) {
    if (!dragState || (event.pointerId != null && event.pointerId !== dragState.pointerId)) return;
    const { element, moved } = dragState;
    element.releasePointerCapture?.(dragState.pointerId);
    element.classList?.remove('is-dragging');
    if (moved) {
      element.dataset.dragged = 'true';
      const key = element.querySelector?.('#classified-key');
      if (key) key.dataset.dragged = 'true';
      win.setTimeout(() => { delete element.dataset.dragged; if (key) delete key.dataset.dragged; }, 0);
    }
    dragState = null;
  }

  function measureSignal() {
    const rect = signal.getBoundingClientRect?.();
    const dot = button.querySelector('span').getBoundingClientRect();
    metrics = { width: win.innerWidth, height: win.innerHeight,
      centerX: Number.isFinite(dot.left) ? dot.left + dot.width / 2 : win.innerWidth / 2,
      centerY: Number.isFinite(dot.top) ? dot.top + dot.height / 2 : win.innerHeight / 2,
      signalTop: rect?.top ?? win.innerHeight / 2 + 58, signalHeight: rect?.height || 180,sceneryStrand:4 };
    splash.style.setProperty('--portal-center-x', `${metrics.centerX}px`);
    splash.style.setProperty('--portal-center-y', `${metrics.centerY}px`);
    if (eraScene) {
      const { width, height } = metrics;
      eraScene.setAttribute('viewBox', `0 0 ${width} ${height}`);
      eraImage.setAttribute('width', width);
      // Let desktop art occupy the whole width at its natural proportions,
      // rather than letterboxing it into a short fixed-height image band.
      // Sink the artwork's bottom below the ribbons so only the live wave,
      // not the source SVG rectangle, creates its lower silhouette.
      const sceneHeight = width <= 600 ? height * .62 : width * 520 / 1440;
      eraImage.setAttribute('height', sceneHeight);
      eraImage.setAttribute('y', width <= 600 ? 0 : metrics.signalTop + metrics.signalHeight / 2 + 48 - sceneHeight);
      eraImage.setAttribute('preserveAspectRatio', 'xMidYMax meet');
      eraMask.setAttribute('width', width + 200);
      eraMask.setAttribute('height', height + 200);
    }
  }
  function prepareLetters() {
    const originals = [...(splash.querySelectorAll?.('.boot-letter') ?? [])];
    if (!originals.length) return;
    glyphElements = originals;
    letters = createPortalLetters(originals.map(element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    }), win.innerWidth, win.innerHeight, metrics);
    letterLayer = doc.createElement('div'); letterLayer.className = 'portal-letter-layer';
    letterLayer.setAttribute('aria-hidden', 'true');
    letterLayer.style.setProperty('--portal-center-x', `${metrics.centerX}px`);
    letterLayer.style.setProperty('--portal-center-y', `${metrics.centerY}px`);
    pieces = originals.map(original => {
      const piece = typeof original.cloneNode === 'function' ? original.cloneNode(true) : doc.createElement('span');
      const appearance = win.getComputedStyle(original);
      piece.className = 'portal-letter-piece ' + (original.className?.baseVal ?? original.className ?? '');
      if (piece !== original && typeof piece.removeAttribute === 'function') {
        for (const attribute of ['id', 'role', 'tabindex', 'aria-label']) piece.removeAttribute(attribute);
        piece.setAttribute('aria-hidden', 'true');
      }
      if (piece === original || !piece.textContent) piece.textContent = original.textContent;
      piece.hidden = true;
      // Released glyphs retain the pearl finish; the i becomes a plain glyph
      // rather than carrying an interactive archive button into the animation.
      piece.textContent = original.textContent;
      Object.assign(piece.style, { font: appearance.font, color: appearance.color, letterSpacing: appearance.letterSpacing, textShadow: appearance.textShadow,
        backgroundImage: appearance.backgroundImage, backgroundClip: appearance.backgroundClip,
        webkitBackgroundClip: appearance.webkitBackgroundClip, webkitTextFillColor: appearance.webkitTextFillColor,
        filter: appearance.filter });
      letterLayer.append(piece); return { original, piece };
    });
    doc.body.append(letterLayer);
  }
  function drawLetters(radius, frontSpeed, dt) {
    letterLayer?.style.setProperty('--portal-radius', `${radius}px`);
    stepPortalLetters(letters, { radius, frontSpeed, dt, ...metrics, keepOutside: true, clearance: 12 });
    letters.forEach((letter, i) => {
      const { original, piece } = pieces[i];
      if (!letter.released) return;
      original.style.visibility = 'hidden';
      if (letter.culled) { piece.remove(); return; }
      piece.hidden = false;
      piece.style.transform = `translate3d(${letter.x.toFixed(2)}px,${letter.y.toFixed(2)}px,0) rotate(${letter.rotation.toFixed(4)}rad)`;
    });
  }

  function drawSignal(now = 0, radius = 0) {
    pointer.x += (target.x - pointer.x) * .24;
    pointer.y += (target.y - pointer.y) * .24;
    paths.forEach((path, index) => path.setAttribute('d', ribbonPath(motion.matches ? 0 : now / 1000, pointer, index, {
      ...metrics, radius, anchors: currentAnchors(), dragImpulse,
    })));
    frontPaths.forEach((path,index) => path.setAttribute('d',paths[[1,4,7,8][index]].getAttribute('d')));
    if (eraEdge) {
      const boundary = sceneryClipPath(motion.matches ? 0 : now / 1000, pointer,
        { ...metrics, radius, anchors: currentAnchors(), dragImpulse });
      eraEdge.setAttribute('d', boundary);
      eraClip?.setAttribute('d', boundary);
    }
  }
  function stopFrame() { win.cancelAnimationFrame(frame); frame = 0; }
  function idleFrame(now) {
    if (phase !== 'idle' || doc.hidden || motion.matches) { frame = 0; return; }
    if (now - lastSignal >= 1000 / 24) {
      if (dragImpulse) { dragImpulse.strength *= .9; if (dragImpulse.strength < .02) dragImpulse = null; }
      drawSignal(now); lastSignal = now;
    }
    frame = win.requestAnimationFrame(idleFrame);
  }
  function resumeSignal() {
    if (phase === 'idle' && !doc.hidden && !motion.matches && !frame) frame = win.requestAnimationFrame(idleFrame);
  }
  function move(event) {
    if (phase !== 'idle' || event.pointerType === 'touch') return;
    target.x = event.clientX / Math.max(1, win.innerWidth) * 2 - 1;
    target.y = (event.clientY - (metrics.signalTop + metrics.signalHeight / 2)) / Math.max(1, metrics.signalHeight);
    if (motion.matches) drawSignal();
  }
  function resetPointer() { target.x = target.y = 0; if (motion.matches) drawSignal(); }
  function finish() {
    if (phase !== 'opening') return;
    phase = 'entered'; stopFrame(); win.clearTimeout(fallback);
    splash.hidden = true; splash.inert = true;
    letterLayer?.remove(); letterLayer = null; letters = []; pieces = [];
    artworkPhysics?.dispose(); artworkPhysics = null;
    glyphElements = []; dragState = null; dragImpulse = null;
    shell.classList.add('is-active'); shell.classList.remove('is-previewing');
    shell.style.removeProperty('--menu-scale');
    shell.inert = false; shell.setAttribute('aria-hidden', 'false');
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerdown', beginGlyphDrag);
    win.removeEventListener('pointermove', moveGlyphDrag);
    win.removeEventListener('pointerup', endGlyphDrag);
    win.removeEventListener('pointercancel', endGlyphDrag);
    win.removeEventListener('pointerout', leave);
    win.removeEventListener('blur', resetPointer);
    win.removeEventListener('resize', resize);
    doc.removeEventListener('visibilitychange', visibility);
    motion.removeEventListener('change', motionChange);
    onEntered();
  }
  function enter() {
    if (phase !== 'idle') return false;
    phase = 'opening'; stopFrame(); onStart();
    button.disabled = true; splash.classList.add('is-opening');
    shell.classList.add('is-previewing');
    const startRadius = button.querySelector('span').getBoundingClientRect().width / 2;
    const started = win.performance.now();
    let previousTime = started, previousRadius = startRadius;
    function animate(now) {
      const progress = Math.min(1, (now - started) / PORTAL_DURATION);
      const value = portalFrame(progress, win.innerWidth, win.innerHeight, startRadius, metrics);
      const dt = Math.max(0, (now - previousTime) / 1000);
      const frontSpeed = dt ? Math.max(0, value.radius - previousRadius) / dt : 0;
      splash.style.setProperty('--portal-radius', `${value.radius}px`);
      shell.style.setProperty('--menu-scale', value.menuScale);
      drawSignal(now, value.radius); drawLetters(value.radius, frontSpeed, dt);
      artworkPhysics?.step({ radius:value.radius,frontSpeed,dt });
      previousTime = now; previousRadius = value.radius;
      if (progress >= 1) finish(); else frame = win.requestAnimationFrame(animate);
    }
    if (motion.matches || doc.hidden) finish();
    else {
      measureSignal(); prepareLetters(); artworkPhysics = preparePortalArtwork(artwork,metrics);
      animate(started);
      // Tab throttling or a suspended animation must never leave navigation locked.
      fallback = win.setTimeout(finish, PORTAL_DURATION + 250);
    }
    return true;
  }
  function visibility() {
    if (doc.hidden) { if (phase === 'opening') finish(); else stopFrame(); }
    else resumeSignal();
  }
  function motionChange() {
    stopFrame();
    if (motion.matches) { if (phase === 'opening') finish(); else drawSignal(); }
    else if (phase === 'idle') resumeSignal();
  }
  function leave(event) { if (!event.relatedTarget) resetPointer(); }
  function resize() { if (phase === 'opening') finish(); else { measureSignal(); drawSignal(); } }
  button.addEventListener('click', enter);
  win.addEventListener('pointerdown', beginGlyphDrag, { passive: false });
  win.addEventListener('pointermove', move, { passive: true });
  win.addEventListener('pointermove', moveGlyphDrag, { passive: false });
  win.addEventListener('pointerup', endGlyphDrag, { passive: false });
  win.addEventListener('pointercancel', endGlyphDrag, { passive: false });
  win.addEventListener('pointerout', leave, { passive: true });
  win.addEventListener('blur', resetPointer);
  win.addEventListener('resize', resize);
  doc.addEventListener('visibilitychange', visibility);
  motion.addEventListener('change', motionChange);
  glyphElements = [...(splash.querySelectorAll?.('.boot-letter') ?? [])];
  measureSignal(); drawSignal(); resumeSignal();
  return { enter, get phase() { return phase; } };
}
