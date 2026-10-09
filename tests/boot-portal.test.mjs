import test from 'node:test';
import assert from 'node:assert/strict';
import { PORTAL_DURATION, portalFrame, signalPath, ribbonPath, sceneryClipPath, mountBootPortal } from '../web/boot-portal.mjs';

class Events {
  listeners = new Map();
  addEventListener(type, callback) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(callback); }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
  dispatch(type, values = {}) { for (const callback of [...(this.listeners.get(type) ?? [])]) callback({ type, ...values }); }
  count(type) { return this.listeners.get(type)?.size ?? 0; }
}
function node(doc) {
  const element = new Events(), classes = new Set(), style = new Map(), attributes = new Map();
  return Object.assign(element, { ownerDocument: doc, hidden: false, inert: false, disabled: false,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    style: { setProperty: (key, value) => style.set(key, String(value)), removeProperty: key => style.delete(key), getPropertyValue: key => style.get(key) ?? '' },
    setAttribute: (key, value) => attributes.set(key, String(value)), getAttribute: key => attributes.get(key) ?? null });
}
function fixture({ reduced = false, hidden = false, glyphs = false, scenery = false } = {}) {
  const win = new Events(), doc = new Events(), motion = Object.assign(new Events(), { matches: reduced });
  const frames = new Map(), timers = new Map();
  let now = 0, sequence = 0, starts = 0, entries = 0;
  Object.assign(win, { innerWidth: 1280, innerHeight: 720, performance: { now: () => now }, matchMedia: () => motion,
    requestAnimationFrame: callback => { const id = ++sequence; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: (callback, delay) => { const id = ++sequence; timers.set(id, { callback, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id) });
  Object.assign(doc, { defaultView: win, hidden });
  const splash = node(doc), shell = node(doc), button = node(doc), signal = node(doc), paths = [node(doc), node(doc), node(doc)];
  const layers = [], originals = glyphs ? [node(doc), node(doc)] : [];
  const eraScene = node(doc), eraEdge = node(doc), eraClip = node(doc), eraImage = node(doc), eraMask = node(doc);
  splash.querySelector = selector => scenery && selector === '.boot-era-scene' ? eraScene : null;
  eraScene.querySelector = selector => ({ '.era-fade-edge': eraEdge, '.era-clip-edge': eraClip, image: eraImage, mask: eraMask })[selector];
  originals.forEach((element, index) => {
    element.textContent = index ? 'i' : 'D';
    element.getBoundingClientRect = () => ({ left: index ? 670 : 550, top: 260, width: 60, height: 110 });
  });
  splash.querySelectorAll = selector => { assert.equal(selector, '.boot-letter'); return originals; };
  doc.createElement = () => Object.assign(node(doc), { children: [], append(child) { this.children.push(child); }, remove() { this.removed = true; } });
  doc.body = { append: layer => layers.push(layer) };
  win.getComputedStyle = () => ({ font: '500 110px Mono', color: '#4f9f91', letterSpacing: '-9px', textShadow: 'none' });
  shell.inert = true; shell.setAttribute('aria-hidden', 'true');
  button.querySelector = name => { assert.equal(name, 'span'); return { getBoundingClientRect: () => ({ width: 20 }) }; };
  signal.querySelectorAll = name => { assert.equal(name, 'path'); return paths; };
  const portal = mountBootPortal({ splash, shell, button, signal, onStart: () => starts++, onEntered: () => entries++ });
  return { win, doc, motion, splash, shell, button, paths, frames, timers, portal, layers, originals, eraScene, eraEdge, eraClip, eraImage,
    get starts() { return starts; }, get entries() { return entries; },
    frame(time) { now = time; const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(now); },
    timeouts(time) { now = time; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); } },
    visibility(value) { doc.hidden = value; doc.dispatch('visibilitychange'); },
  };
}

test('portal geometry starts at the dot, expands continuously, and covers viewport corners', () => {
  const initial = portalFrame(0, 1600, 900);
  assert.deepEqual(initial, { radius: 10, menuScale: .965 });
  assert.deepEqual(portalFrame(-1, 1600, 900), initial);
  assert.deepEqual(portalFrame(.1, 1600, 900), initial);
  let previous = 0;
  for (let i = 0; i <= 100; i++) {
    const value = portalFrame(i / 100, 1600, 900);
    assert.ok(value.radius >= previous); previous = value.radius;
    assert.ok(value.menuScale >= .965 && value.menuScale <= 1);
  }
  const complete = portalFrame(1, 1600, 900);
  assert.equal(complete.radius, Math.hypot(800, 450) + 4);
  assert.equal(complete.menuScale, 1);
  assert.deepEqual(portalFrame(5, 1600, 900), complete);
});

test('signal path is deterministic, continuous and reacts locally to the pointer', () => {
  const parse = path => [...path.matchAll(/[ML]([\d.-]+),([\d.-]+)/g)].map(match => [Number(match[1]), Number(match[2])]);
  const baseline = signalPath(0), points = parse(baseline);
  assert.equal(points.length, 101);
  assert.deepEqual(points[0], [0, 110]); assert.deepEqual(points[100], [1000, 110]);
  assert.ok(points.every((point, index) => point[0] === index * 10 && point.every(Number.isFinite)));
  assert.equal(signalPath(0), baseline);
  assert.notEqual(signalPath(1), baseline);
  assert.notEqual(signalPath(0, { x: 0, y: 0 }, 1), baseline);
  assert.notEqual(signalPath(0, { x: .7, y: 0 }), baseline);
  const hovered = parse(signalPath(0, { x: 0, y: 1 }));
  assert.ok(Math.abs(hovered[50][1] - points[50][1] - 96) < 1e-9);
  assert.deepEqual(hovered[0], points[0]); assert.deepEqual(hovered[100], points[100]);
  assert.equal(signalPath(0, { x: 999, y: -999 }), signalPath(0, { x: 1, y: -1 }));
});

test('scenery dissolve follows the moving ribbons and adapts to the viewport', () => {
  const f = fixture({ scenery: true });
  assert.equal(f.eraScene.getAttribute('viewBox'), '0 0 1280 720');
  assert.equal(Number(f.eraImage.getAttribute('height')), 1280 * 520 / 1440);
  assert.ok(Number(f.eraImage.getAttribute('y')) + Number(f.eraImage.getAttribute('height')) > 720 / 2 + 58);
  const initial = f.eraEdge.getAttribute('d');
  f.win.dispatch('pointermove', { clientX: 900, clientY: 600 }); f.frame(1000);
  assert.notEqual(f.eraEdge.getAttribute('d'), initial);
  assert.equal(f.eraClip.getAttribute('d'), f.eraEdge.getAttribute('d'));
  const coords = [...f.eraEdge.getAttribute('d').matchAll(/L([\d.-]+),([\d.-]+)/g)];
  assert.equal(coords.length, 102);
  assert.ok(coords.every(match => Number.isFinite(Number(match[1])) && Number.isFinite(Number(match[2]))));
  f.win.innerWidth = 390; f.win.innerHeight = 844; f.win.dispatch('resize');
  assert.equal(f.eraScene.getAttribute('viewBox'), '0 0 390 844');
  assert.equal(f.eraImage.getAttribute('preserveAspectRatio'), 'xMidYMax meet');
  assert.equal(Number(f.eraImage.getAttribute('height')),844*.62);
  assert.equal(Number(f.eraImage.getAttribute('y')),0);
});

test('hard scenery boundary can follow the upper envelope or exact central strand, including pointer bends', () => {
  const metrics = { width: 1304, height: 884, signalTop: 488, signalHeight: 120 };
  const parse = path => [...path.matchAll(/L([\d.-]+),([\d.-]+)/g)].map(m => [Number(m[1]),Number(m[2])]);
  for (const pointer of [{ x:0,y:0 },{ x:-1,y:-1 },{ x:1,y:1 }]) {
    const boundary = parse(sceneryClipPath(2,pointer,metrics)).slice(0,101).reverse();
    for (let strand=0;strand<9;strand++) {
      const ribbon = [...signalPath(2,pointer,strand,metrics).matchAll(/[ML]([\d.-]+),([\d.-]+)/g)];
      for(let i=0;i<101;i++) assert.ok(boundary[i][1] <= metrics.signalTop + Number(ribbon[i][2])/220*metrics.signalHeight - 3.98);
    }
    const center = parse(sceneryClipPath(2,pointer,{...metrics,sceneryStrand:4})).slice(0,101).reverse();
    const ribbon = [...signalPath(2,pointer,4,metrics).matchAll(/[ML]([\d.-]+),([\d.-]+)/g)];
    for(let i=0;i<101;i++) assert.ok(Math.abs(center[i][1]-(metrics.signalTop+Number(ribbon[i][2])/220*metrics.signalHeight-4)) < .02);
  }
});

test('a centered full wordmark opens from its actual off-center period and covers every corner', () => {
  const origin = { centerX: 650,centerY:360 };
  const radius = portalFrame(1,1280,720,10,origin).radius;
  for(const x of [0,1280])for(const y of [0,720])assert.ok(radius>Math.hypot(x-origin.centerX,y-origin.centerY));
});

test('dragged splash glyph anchors bend the ribbons at their screen position', () => {
  const metrics = { width: 1280, height: 720, signalTop: 420, signalHeight: 180 };
  const centered = signalPath(0, { x: 0, y: 0 }, 0, { ...metrics, anchors: [{ x: 640, y: 360, radius: 120, weight: 1 }] });
  const dragged = signalPath(0, { x: 0, y: 0 }, 0, { ...metrics, anchors: [{ x: 920, y: 520, radius: 120, weight: 1 }] });
  assert.notEqual(dragged, centered);
  const points = path => [...path.matchAll(/[ML]([\d.-]+),([\d.-]+)/g)].map(match => [Number(match[1]), Number(match[2])]);
  assert.ok(points(centered).every(point => point.every(Number.isFinite)));
  assert.ok(points(dragged).every(point => point.every(Number.isFinite)));
});

test('nine distinct tapered ribbons stay finite and expand outside the portal in real screen coordinates', () => {
  const parse = path => [...path.matchAll(/[ML]([\d.-]+),([\d.-]+)/g)].map(match => [Number(match[1]), Number(match[2])]);
  const metrics = { width: 1280, height: 720, signalTop: 420, signalHeight: 180, radius: 340 };
  const ribbons = new Set();
  for (let strand = 0; strand < 9; strand++) {
    const ribbon = ribbonPath(1, { x: .4, y: .8 }, strand, metrics);
    assert.match(ribbon, / Z$/); assert.equal(parse(ribbon).length, 202);
    assert.ok(parse(ribbon).flat().every(Number.isFinite)); ribbons.add(ribbon);
    for (const [x, y] of parse(signalPath(1, { x: .4, y: .8 }, strand, metrics))) {
      const distance = Math.hypot(x / 1000 * metrics.width - 640, metrics.signalTop + y / 220 * metrics.signalHeight - 360);
      assert.ok(distance >= metrics.radius + 17, 'Ribbon samples must move around the circle, not through it.');
    }
  }
  assert.equal(ribbons.size, 9);
  assert.notEqual(ribbonPath(1), ribbonPath(1, { x: .9, y: -.9 }));
});

test('portal hands off each impacted glyph to an unmasked physics layer and removes all debris at completion', () => {
  const f = fixture({ glyphs: true });
  f.portal.enter(); assert.equal(f.layers.length, 1);
  const layer = f.layers[0]; assert.equal(layer.getAttribute('aria-hidden'), 'true');
  assert.ok(layer.children.every(piece => piece.hidden));
  f.frame(PORTAL_DURATION * .4);
  assert.ok(f.originals.every(original => original.style.visibility === 'hidden'));
  assert.ok(layer.children.every(piece => !piece.hidden && /translate3d\(.*rotate\(/.test(piece.style.transform)));
  const initial = layer.children[0].style.transform;
  f.frame(PORTAL_DURATION * .45); assert.notEqual(layer.children[0].style.transform, initial);
  f.frame(PORTAL_DURATION); assert.equal(layer.removed, true);
  assert.equal(f.shell.inert, false); assert.equal(f.frames.size, 0);
  assert.equal(f.win.count('resize'), 0);
  const reduced = fixture({ glyphs: true, reduced: true }); reduced.portal.enter(); assert.equal(reduced.layers.length, 0);
});

test('resizing during opening unlocks immediately without keeping stale letter bounds or a render loop', () => {
  const f = fixture({ glyphs: true }); f.portal.enter(); f.win.dispatch('resize');
  assert.equal(f.portal.phase, 'entered'); assert.equal(f.layers[0].removed, true);
  assert.equal(f.frames.size, 0); assert.equal(f.timers.size, 0); assert.equal(f.entries, 1);
});

test('enter is idempotent and shell stays locked until portal completion', () => {
  const f = fixture();
  assert.equal(f.portal.phase, 'idle'); assert.equal(f.frames.size, 1);
  assert.ok(f.paths.every(path => path.getAttribute('d')?.startsWith('M0.00,')));
  assert.equal(f.portal.enter(), true); assert.equal(f.portal.enter(), false);
  f.button.dispatch('click');
  assert.equal(f.starts, 1); assert.equal(f.entries, 0);
  assert.equal(f.button.disabled, true); assert.equal(f.portal.phase, 'opening');
  f.frame(PORTAL_DURATION / 2);
  assert.equal(f.shell.inert, true); assert.equal(f.shell.getAttribute('aria-hidden'), 'true');
  assert.equal(f.shell.classList.contains('is-active'), false);
  assert.equal(f.splash.hidden, false);
  f.frame(PORTAL_DURATION);
  assert.equal(f.portal.phase, 'entered'); assert.equal(f.entries, 1);
  assert.equal(f.shell.inert, false); assert.equal(f.shell.getAttribute('aria-hidden'), 'false');
  assert.equal(f.shell.classList.contains('is-active'), true); assert.equal(f.shell.classList.contains('is-previewing'), false);
  assert.equal(f.splash.hidden, true); assert.equal(f.splash.inert, true);
  assert.equal(f.shell.style.getPropertyValue('--menu-scale'), '');
  f.button.dispatch('click'); assert.equal(f.portal.enter(), false); assert.equal(f.entries, 1);
});

test('reduced motion completes instantly without idle frames or a timeout', () => {
  const f = fixture({ reduced: true });
  assert.equal(f.frames.size, 0);
  assert.equal(f.portal.enter(), true);
  assert.equal(f.portal.phase, 'entered'); assert.equal(f.shell.inert, false); assert.equal(f.entries, 1);
  assert.equal(f.frames.size, 0); assert.equal(f.timers.size, 0);
});

test('hidden-tab transition finishes opening and removes all animation subscriptions', () => {
  const f = fixture();
  f.portal.enter(); f.frame(100); f.visibility(true);
  assert.equal(f.portal.phase, 'entered'); assert.equal(f.entries, 1);
  assert.equal(f.frames.size, 0); assert.equal(f.timers.size, 0);
  for (const type of ['pointermove', 'pointerout', 'blur']) assert.equal(f.win.count(type), 0);
  assert.equal(f.doc.count('visibilitychange'), 0); assert.equal(f.motion.count('change'), 0);
  f.visibility(false); f.win.dispatch('pointermove', { clientX: 400, clientY: 300 });
  assert.equal(f.frames.size, 0); assert.equal(f.entries, 1);
  const hidden = fixture({ hidden: true });
  assert.equal(hidden.frames.size, 0); hidden.portal.enter();
  assert.equal(hidden.portal.phase, 'entered'); assert.equal(hidden.shell.inert, false);
});

test('fallback completes a suspended animation and completed portal never restarts idle rendering', () => {
  const f = fixture();
  f.portal.enter();
  assert.equal(f.frames.size, 1); assert.equal(f.timers.size, 1);
  f.timeouts(PORTAL_DURATION + 250);
  assert.equal(f.portal.phase, 'entered'); assert.equal(f.frames.size, 0); assert.equal(f.timers.size, 0);
  f.motion.matches = false; f.motion.dispatch('change'); f.visibility(false); f.frame(10000);
  assert.equal(f.frames.size, 0); assert.equal(f.entries, 1);
});
