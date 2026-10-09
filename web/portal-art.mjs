import { createPortalLetters, stepPortalLetters } from './portal-physics.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const PAINT = ['fill','fillOpacity','stroke','strokeOpacity','strokeWidth','strokeLinecap','strokeLinejoin','opacity'];

// Inline our own decorative asset so the rendered, animated pieces can become
// physics bodies. Keep the original image as a fallback until this is ready.
export async function loadPortalArtwork(image) {
  const doc = image.ownerDocument, win = doc.defaultView;
  const response = await win.fetch(image.getAttribute('href'));
  if (!response.ok) throw Error('Splash artwork unavailable');
  const parsed = new win.DOMParser().parseFromString(await response.text(), 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.namespaceURI !== SVG) throw Error('Invalid splash artwork');
  const artwork = doc.importNode(parsed.documentElement, true);
  artwork.classList.add('era-artwork');
  for (const name of ['x','y','width','height','mask','clip-path','preserveAspectRatio']) {
    if (image.hasAttribute(name)) artwork.setAttribute(name, image.getAttribute(name));
  }
  // Expand the three reusable palms. Each animated canopy now contains six
  // actual, individually detachable fronds rather than opaque <use> instances.
  for (const use of artwork.querySelectorAll('use')) {
    const template = artwork.querySelector(use.getAttribute('href'));
    if (!template) continue;
    const group = doc.createElementNS(SVG, 'g');
    for (const attribute of ['transform','style']) if (use.hasAttribute(attribute)) group.setAttribute(attribute, use.getAttribute(attribute));
    group.append(template.cloneNode(true)); group.firstElementChild.removeAttribute('id'); use.replaceWith(group);
  }
  return artwork;
}

export function artworkOpacity(element, win, width) {
  let opacity = 1;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) opacity *= Number(win.getComputedStyle(parent).opacity) || 0;
  const rect = element.getBoundingClientRect(), x = (rect.left + rect.width / 2) / width;
  // Match the original scene's quiet center, including its horizontal mask.
  const fade = x < .28 || x > .72 ? 1 : x < .46 ? 1 - (x - .28) / .18 * .8 : x > .54 ? .2 + (x - .54) / .18 * .8 : .2;
  return opacity * fade;
}

export function preparePortalArtwork(artwork, metrics) {
  if (!artwork) return null;
  const doc = artwork.ownerDocument, win = doc.defaultView;
  const originals = [...artwork.querySelectorAll('[data-era-piece], .wheel-pod, [data-era-sandbags] rect')]
    .filter(element => !element.closest('defs'));
  const layer = doc.createElement('div'); layer.className = 'portal-letter-layer portal-art-layer'; layer.setAttribute('aria-hidden','true');
  layer.style.setProperty('--portal-center-x', `${metrics.centerX}px`);
  layer.style.setProperty('--portal-center-y', `${metrics.centerY}px`);
  const pieces = [];
  for (const original of originals) {
    const rect = original.getBoundingClientRect(), matrix = original.getScreenCTM();
    if (!matrix || !(rect.width > 0 && rect.height > 0)) continue;
    const piece = doc.createElementNS(SVG,'svg'); piece.setAttribute('width',rect.width); piece.setAttribute('height',rect.height);
    piece.setAttribute('viewBox',`0 0 ${rect.width} ${rect.height}`); piece.classList.add('portal-letter-piece','portal-art-piece'); piece.setAttribute('hidden','');
    piece.style.opacity = artworkOpacity(original,win,metrics.width);
    const placement = doc.createElementNS(SVG,'g');
    placement.setAttribute('transform',`matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e - rect.left} ${matrix.f - rect.top})`);
    const clone = original.cloneNode(true), sourceNodes = [original,...original.querySelectorAll('*')], cloneNodes = [clone,...clone.querySelectorAll('*')];
    sourceNodes.forEach((source,i) => {
      const paint = win.getComputedStyle(source), target = cloneNodes[i];
      for (const property of PAINT) target.style[property] = paint[property];
      target.style.animation = 'none'; target.style.visibility = 'visible';
      target.removeAttribute('id');
    });
    // getScreenCTM already captures the root's current sway/counterrotation.
    clone.removeAttribute('transform'); clone.style.transform = 'none';
    placement.append(clone); piece.append(placement); layer.append(piece);
    pieces.push({ original, piece, bounds: { x:rect.left,y:rect.top,width:rect.width,height:rect.height } });
  }
  if (!pieces.length) return null;
  doc.body.append(layer);
  const states = createPortalLetters(pieces.map(piece => piece.bounds),metrics.width,metrics.height,metrics);
  return {
    step({radius,frontSpeed,dt}) {
      layer.style.setProperty('--portal-radius',`${radius}px`);
      stepPortalLetters(states,{ ...metrics,radius,frontSpeed,dt,keepOutside:true,clearance:12 });
      states.forEach((state,i) => {
        if (!state.released) return;
        const {original,piece} = pieces[i]; original.style.visibility = 'hidden';
        if (state.culled) { piece.remove(); return; }
        piece.removeAttribute('hidden');
        piece.style.transform = `translate3d(${state.x.toFixed(2)}px,${state.y.toFixed(2)}px,0) rotate(${state.rotation.toFixed(4)}rad)`;
      });
    },
    dispose() { layer.remove(); },
  };
}
