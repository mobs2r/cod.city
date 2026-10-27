import { KENNEY_ICON_SHAPES } from './kenney-icons.mjs';
import { GRAFFITI_EMBLEMS } from './graffiti/catalog.mjs';
// cod.city's own vector decals, plus a Kenney Game Icons set. Every shape sits
// in a unit box (-.5 to .5) and is filled with the layer colour; "fade" shapes
// fill with a gradient of it.
const f = n => +n.toFixed(4);
const polygon = (sides, radius = .5, turn = -90) => Array.from({ length: sides }, (_, i) => {
  const a = (turn + i * 360 / sides) * Math.PI / 180; return f(Math.cos(a) * radius) + ' ' + f(Math.sin(a) * radius);
});
const star = (points, inner, outer = .5) => Array.from({ length: points * 2 }, (_, i) => {
  const a = (-90 + i * 180 / points) * Math.PI / 180, r = i % 2 ? inner : outer; return f(Math.cos(a) * r) + ' ' + f(Math.sin(a) * r);
});
const closed = list => 'M' + list.join(' L') + ' Z';
const ring = (outer, inner) => `M${outer} 0 A${outer} ${outer} 0 1 0 ${-outer} 0 A${outer} ${outer} 0 1 0 ${outer} 0 Z M${inner} 0 A${inner} ${inner} 0 1 1 ${-inner} 0 A${inner} ${inner} 0 1 1 ${inner} 0 Z`;
const outline = (outerPoints, innerPoints) => closed(outerPoints) + ' ' + closed(innerPoints.reverse());
const rays = (count, inner, width) => Array.from({ length: count }, (_, i) => {
  const a = i * 2 * Math.PI / count, s = width / 2, p = (r, d) => f(Math.cos(a + d) * r) + ' ' + f(Math.sin(a + d) * r);
  return closed([p(inner, -s / inner), p(.5, -s * .2), p(.5, s * .2), p(inner, s / inner)]);
}).join(' ');

const path = d => ({ d });
export const EMBLEM_SHAPE_LIBRARY = Object.freeze({
  // Basic
  circle: { group: 'basic', name: 'Circle', svg: '<circle r=".5"/>' },
  square: { group: 'basic', name: 'Square', svg: '<rect x="-.5" y="-.5" width="1" height="1"/>' },
  triangle: { group: 'basic', name: 'Triangle', ...path('M0 -.5 L.5 .5 L-.5 .5 Z') },
  star: { group: 'basic', name: 'Star', ...path('M0 -.5 L.12 -.16 .48 -.16 .2 .06 .29 .45 0 .23 -.29 .45 -.2 .06 -.48 -.16 -.12 -.16 Z') },
  rounded: { group: 'basic', name: 'Rounded square', svg: '<rect x="-.5" y="-.5" width="1" height="1" rx=".18"/>' },
  diamond: { group: 'basic', name: 'Diamond', ...path('M0 -.5 L.5 0 L0 .5 L-.5 0 Z') },
  pentagon: { group: 'basic', name: 'Pentagon', ...path(closed(polygon(5))) },
  hexagon: { group: 'basic', name: 'Hexagon', ...path(closed(polygon(6, .5, 0))) },
  octagon: { group: 'basic', name: 'Octagon', ...path(closed(polygon(8, .5, 22.5))) },
  'half-circle': { group: 'basic', name: 'Half circle', ...path('M-.5 .25 A.5 .5 0 0 1 .5 .25 Z') },
  quarter: { group: 'basic', name: 'Quarter', ...path('M-.5 .5 L-.5 -.5 A1 1 0 0 1 .5 .5 Z') },
  wedge: { group: 'basic', name: 'Wedge', ...path('M0 .5 L-.29 -.5 L.29 -.5 Z') },
  'right-triangle': { group: 'basic', name: 'Right triangle', ...path('M-.5 -.5 L.5 .5 L-.5 .5 Z') },
  parallelogram: { group: 'basic', name: 'Slant', ...path('M-.2 -.5 L.5 -.5 L.2 .5 L-.5 .5 Z') },
  // Outlines
  ring: { group: 'outline', name: 'Ring', ...path(ring(.5, .4)), evenodd: true },
  'thin-ring': { group: 'outline', name: 'Thin ring', ...path(ring(.5, .46)), evenodd: true },
  frame: { group: 'outline', name: 'Frame', ...path('M-.5 -.5 H.5 V.5 H-.5 Z M-.4 -.4 V.4 H.4 V-.4 Z'), evenodd: true },
  'triangle-outline': { group: 'outline', name: 'Triangle outline', ...path('M0 -.5 L.5 .5 L-.5 .5 Z M0 -.27 L-.34 .42 L.34 .42 Z'), evenodd: true },
  'hexagon-outline': { group: 'outline', name: 'Hexagon outline', ...path(outline(polygon(6, .5, 0), polygon(6, .41, 0))), evenodd: true },
  'star-outline': { group: 'outline', name: 'Star outline', ...path(outline(star(5, .2), star(5, .12, .36))), evenodd: true },
  'diamond-outline': { group: 'outline', name: 'Diamond outline', ...path('M0 -.5 L.5 0 L0 .5 L-.5 0 Z M0 -.38 L-.38 0 L0 .38 L.38 0 Z'), evenodd: true },
  'shield-outline': { group: 'outline', name: 'Shield outline', ...path('M-.42 -.5 H.42 V0 C.42 .25 .2 .4 0 .5 C-.2 .4 -.42 .25 -.42 0 Z M-.33 -.41 V0 C-.33 .19 -.16 .31 0 .4 C.16 .31 .33 .19 .33 0 V-.41 Z'), evenodd: true },
  // Insignia
  star6: { group: 'insignia', name: 'Six-point star', ...path(closed(star(6, .28))) },
  star8: { group: 'insignia', name: 'Compass star', ...path(closed(star(8, .18))) },
  burst: { group: 'insignia', name: 'Burst', ...path(closed(star(16, .36))) },
  sunburst: { group: 'insignia', name: 'Sunburst', ...path(rays(16, .14, .13)) },
  chevron: { group: 'insignia', name: 'Chevron', ...path('M-.5 .05 L0 -.35 L.5 .05 L.5 .35 L0 -.05 L-.5 .35 Z') },
  'double-chevron': { group: 'insignia', name: 'Double chevron', ...path('M-.5 -.1 L0 -.45 L.5 -.1 L.5 .08 L0 -.27 L-.5 .08 Z M-.5 .2 L0 -.15 L.5 .2 L.5 .38 L0 .03 L-.5 .38 Z') },
  arrow: { group: 'insignia', name: 'Arrow', ...path('M0 -.5 L.42 -.05 L.14 -.05 L.14 .5 L-.14 .5 L-.14 -.05 L-.42 -.05 Z') },
  cross: { group: 'insignia', name: 'Cross', ...path('M-.14 -.5 H.14 V-.14 H.5 V.14 H.14 V.5 H-.14 V.14 H-.5 V-.14 H-.14 Z') },
  'iron-cross': { group: 'insignia', name: 'Medal cross', ...path('M-.12 -.5 H.12 L.07 -.07 L.5 -.12 V.12 L.07 .07 L.12 .5 H-.12 L-.07 .07 L-.5 .12 V-.12 L-.07 -.07 Z') },
  x: { group: 'insignia', name: 'X', ...path('M-.5 -.36 L-.36 -.5 L0 -.14 L.36 -.5 L.5 -.36 L.14 0 L.5 .36 L.36 .5 L0 .14 L-.36 .5 L-.5 .36 L-.14 0 Z') },
  shield: { group: 'insignia', name: 'Shield', ...path('M-.42 -.5 H.42 V0 C.42 .25 .2 .4 0 .5 C-.2 .4 -.42 .25 -.42 0 Z') },
  crest: { group: 'insignia', name: 'Crest', ...path('M0 -.5 C.15 -.38 .33 -.36 .45 -.38 V0 C.45 .26 .22 .42 0 .5 C-.22 .42 -.45 .26 -.45 0 V-.38 C-.33 -.36 -.15 -.38 0 -.5 Z') },
  wing: { group: 'insignia', name: 'Wing', ...path('M-.5 -.1 C-.2 -.32 .2 -.42 .5 -.4 C.38 -.3 .3 -.24 .22 -.2 C.34 -.18 .4 -.16 .46 -.12 C.32 -.06 .22 -.04 .14 -.03 C.24 0 .3 .03 .34 .08 C.18 .1 .02 .1 -.12 .08 C-.3 .12 -.42 .1 -.5 .02 Z') },
  wings: { group: 'insignia', name: 'Wings', svg: '<g transform="translate(.25 0) scale(.5)"><path d="M-.5 -.1 C-.2 -.32 .2 -.42 .5 -.4 C.38 -.3 .3 -.24 .22 -.2 C.34 -.18 .4 -.16 .46 -.12 C.32 -.06 .22 -.04 .14 -.03 C.24 0 .3 .03 .34 .08 C.18 .1 .02 .1 -.12 .08 C-.3 .12 -.42 .1 -.5 .02 Z"/></g><g transform="translate(-.25 0) scale(-.5 .5)"><path d="M-.5 -.1 C-.2 -.32 .2 -.42 .5 -.4 C.38 -.3 .3 -.24 .22 -.2 C.34 -.18 .4 -.16 .46 -.12 C.32 -.06 .22 -.04 .14 -.03 C.24 0 .3 .03 .34 .08 C.18 .1 .02 .1 -.12 .08 C-.3 .12 -.42 .1 -.5 .02 Z"/></g>' },
  crown: { group: 'insignia', name: 'Crown', ...path('M-.5 .3 L-.45 -.3 L-.22 -.02 L0 -.42 L.22 -.02 L.45 -.3 L.5 .3 Z') },
  bolt: { group: 'insignia', name: 'Bolt', ...path('M.1 -.5 L-.34 .06 L-.04 .06 L-.14 .5 L.34 -.1 L.04 -.1 Z') },
  flame: { group: 'insignia', name: 'Flame', ...path('M0 -.5 C.12 -.3 .36 -.16 .36 .14 C.36 .36 .2 .5 0 .5 C-.2 .5 -.36 .36 -.36 .14 C-.36 -.02 -.26 -.1 -.2 -.2 C-.16 -.06 -.1 0 -.04 .02 C-.1 -.18 -.06 -.34 0 -.5 Z') },
  heart: { group: 'insignia', name: 'Heart', ...path('M0 .45 C-.3 .2 -.5 .02 -.5 -.18 C-.5 -.36 -.36 -.46 -.22 -.46 C-.1 -.46 -.03 -.38 0 -.3 C.03 -.38 .1 -.46 .22 -.46 C.36 -.46 .5 -.36 .5 -.18 C.5 .02 .3 .2 0 .45 Z') },
  crescent: { group: 'insignia', name: 'Crescent', ...path('M.25 -.433 A.5 .5 0 1 0 .25 .433 A.45 .45 0 0 1 .25 -.433 Z') },
  crosshair: { group: 'insignia', name: 'Crosshair', ...path(ring(.36, .29) + ' M-.04 -.5 H.04 V-.14 H-.04 Z M-.04 .14 H.04 V.5 H-.04 Z M-.5 -.04 V.04 H-.14 V-.04 Z M.14 -.04 V.04 H.5 V-.04 Z'), evenodd: true },
  target: { group: 'insignia', name: 'Target', ...path(ring(.5, .4) + ' ' + ring(.3, .2) + ' M.1 0 A.1 .1 0 1 0 -.1 0 A.1 .1 0 1 0 .1 0 Z'), evenodd: true },
  skull: { group: 'insignia', name: 'Skull', ...path('M0 -.46 C.27 -.46 .42 -.28 .42 -.06 C.42 .08 .36 .16 .28 .2 V.36 C.28 .42 .24 .46 .18 .46 H-.18 C-.24 .46 -.28 .42 -.28 .36 V.2 C-.36 .16 -.42 .08 -.42 -.06 C-.42 -.28 -.27 -.46 0 -.46 Z M-.2 -.12 A.1 .11 0 1 0 -.2 .1 A.1 .11 0 1 0 -.2 -.12 Z M.2 -.12 A.1 .11 0 1 1 .2 .1 A.1 .11 0 1 1 .2 -.12 Z M0 .1 L-.06 .22 H.06 Z'), evenodd: true },
  paw: { group: 'insignia', name: 'Paw', svg: '<path d="M0 .05 C.2 .05 .3 .3 .24 .4 C.18 .5 .06 .42 0 .42 C-.06 .42 -.18 .5 -.24 .4 C-.3 .3 -.2 .05 0 .05 Z"/><ellipse cx="-.32" cy="-.06" rx=".11" ry=".14"/><ellipse cx=".32" cy="-.06" rx=".11" ry=".14"/><ellipse cx="-.13" cy="-.32" rx=".11" ry=".15"/><ellipse cx=".13" cy="-.32" rx=".11" ry=".15"/>' },
  splat: { group: 'insignia', name: 'Splat', ...path('M0 -.34 C.08 -.5 .16 -.34 .18 -.26 C.3 -.4 .38 -.32 .3 -.16 C.48 -.2 .5 -.08 .34 0 C.5 .1 .42 .22 .28 .18 C.34 .36 .22 .44 .12 .3 C.06 .5 -.08 .48 -.1 .3 C-.22 .44 -.36 .36 -.26 .2 C-.46 .22 -.5 .08 -.34 0 C-.5 -.12 -.4 -.24 -.26 -.18 C-.36 -.36 -.18 -.42 -.1 -.28 C-.08 -.4 -.04 -.44 0 -.34 Z') },
  // Lines
  bar: { group: 'lines', name: 'Bar', svg: '<rect x="-.5" y="-.1" width="1" height=".2"/>' },
  'thin-bar': { group: 'lines', name: 'Thin bar', svg: '<rect x="-.5" y="-.03" width="1" height=".06"/>' },
  stripes: { group: 'lines', name: 'Stripes', svg: '<rect x="-.5" y="-.42" width="1" height=".14"/><rect x="-.5" y="-.07" width="1" height=".14"/><rect x="-.5" y=".28" width="1" height=".14"/>' },
  'pin-stripes': { group: 'lines', name: 'Pin stripes', svg: Array.from({ length: 9 }, (_, i) => `<rect x="${f(-.5 + i * .12)}" y="-.5" width=".04" height="1"/>`).join('') },
  checker: { group: 'lines', name: 'Checker', svg: Array.from({ length: 16 }, (_, i) => (i % 4 + (i >> 2)) % 2 ? '' : `<rect x="${-.5 + (i % 4) * .25}" y="${-.5 + (i >> 2) * .25}" width=".25" height=".25"/>`).join('') },
  dots: { group: 'lines', name: 'Dots', svg: Array.from({ length: 16 }, (_, i) => `<circle cx="${-.375 + (i % 4) * .25}" cy="${-.375 + (i >> 2) * .25}" r=".08"/>`).join('') },
  hazard: { group: 'lines', name: 'Hazard', svg: '<clipPath id="CLIP"><rect x="-.5" y="-.5" width="1" height="1"/></clipPath><g clip-path="url(#CLIP)">' + Array.from({ length: 6 }, (_, i) => `<path d="M${f(-1 + i * .36)} .5 L${f(-.5 + i * .36)} -.5 L${f(-.32 + i * .36)} -.5 L${f(-.82 + i * .36)} .5 Z"/>`).join('') + '</g>' },
  // Fades: gradient of the layer colour to transparent
  'fade-linear': { group: 'fades', name: 'Linear fade', gradient: 'linear', svg: '<rect x="-.5" y="-.5" width="1" height="1"/>' },
  'fade-radial': { group: 'fades', name: 'Radial glow', gradient: 'radial', svg: '<circle r=".5"/>' },
  'fade-bar': { group: 'fades', name: 'Fade bar', gradient: 'linear', svg: '<rect x="-.5" y="-.12" width="1" height=".24"/>' },
  'fade-ring': { group: 'fades', name: 'Glow ring', gradient: 'radial-ring', ...path(ring(.5, .3)), evenodd: true },
  ...KENNEY_ICON_SHAPES,
  ...Object.fromEntries(GRAFFITI_EMBLEMS.map(item => [item.id, {
    group: 'graffiti', name: item.name, image: item.route, ink: item.ink,
    svg: '<rect x="-.5" y="-.5" width="1" height="1"/>',
  }])),
});

export const EMBLEM_SHAPE_GROUPS = Object.freeze([['basic', 'Basic'], ['outline', 'Outlines'], ['insignia', 'Insignia'], ['lines', 'Patterns'], ['fades', 'Fades'], ['icons', 'Icons'], ['graffiti', 'Graffiti']]);
export const EMBLEM_GLYPHS = Object.freeze([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', '!', '?', '#', '&', '+', '★']);
export const EMBLEM_SHAPES = Object.freeze([...Object.keys(EMBLEM_SHAPE_LIBRARY), ...EMBLEM_GLYPHS.map(glyph => 'glyph-' + glyph.codePointAt(0).toString(16))]);

export function glyphOf(shape) {
  const match = /^glyph-([0-9a-f]{2,5})$/.exec(shape);
  const glyph = match && String.fromCodePoint(parseInt(match[1], 16));
  return EMBLEM_GLYPHS.includes(glyph) ? glyph : null;
}
export function shapeLabel(shape) { return EMBLEM_SHAPE_LIBRARY[shape]?.name ?? (glyphOf(shape) ? 'Letter ' + glyphOf(shape) : shape); }

// SVG body for one shape in unit space. `id` must be unique in the document; it
// names any clip path or gradient the shape needs.
export function shapeMarkup(shape, id, color) {
  const glyph = glyphOf(shape);
  if (glyph) return `<text x="0" y=".36" text-anchor="middle" font-size="1" font-weight="900" font-family="Impact,'Arial Black','Arial Narrow',sans-serif">${glyph === '&' ? '&amp;' : glyph}</text>`;
  const entry = EMBLEM_SHAPE_LIBRARY[shape] ?? EMBLEM_SHAPE_LIBRARY.circle;
  if (entry.image && /^\/web\/emblem\/graffiti\/graffiti_tag_\d{2}\.webp$/.test(entry.image)) {
    return `<defs><mask id="${id}-mask" mask-type="alpha"><image href="${entry.image}" x="-.5" y="-.5" width="1" height="1" preserveAspectRatio="xMidYMid meet"/></mask></defs><rect x="-.5" y="-.5" width="1" height="1" mask="url(#${id}-mask)"/>`;
  }
  let body = entry.svg ? entry.svg.replaceAll('CLIP', id + '-clip') : `<path d="${entry.d}"${entry.evenodd ? ' fill-rule="evenodd"' : ''}/>`;
  if (!entry.gradient) return body;
  const stops = entry.gradient === 'radial-ring'
    ? `<stop offset=".55" stop-color="${color}" stop-opacity="0"/><stop offset=".8" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>`
    : `<stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>`;
  const def = entry.gradient === 'linear'
    ? `<linearGradient id="${id}-fade" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient>`
    : `<radialGradient id="${id}-fade">${stops}</radialGradient>`;
  return `<defs>${def}</defs><g fill="url(#${id}-fade)">${body}</g>`;
}
