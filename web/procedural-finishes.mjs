const rows = [
  ['city-mint-condition', 'Mint Condition', ['#14372f', '#9ee9cb', '#fff5ef'], 'pearl'],
  ['city-bubblegum-blackout', 'Bubblegum Blackout', ['#191323', '#ff9bd0', '#efe8ff'], 'grid'],
  ['city-night-ops', 'Night Ops', ['#0f141a', '#26313d', '#4fc3f7'], 'solid'],
  ['city-nickel-plate', 'Nickel Plate', ['#6f7378', '#c5cad0', '#ffffff'], 'chrome'],
  ['city-barnwood', 'Barnwood', ['#3e2a1b', '#7b5636', '#c9a77c'], 'wood'],
  ['city-redacted', 'Redacted', ['#1a1a1a', '#000000', '#ff3b3b'], 'redacted'],
  ['city-walnut', 'Walnut Stock', ['#2a170b', '#6d4527', '#9a6a40'], 'wood'],
  ['city-olive-grove', 'Olive Grove', ['#2f3a1c', '#6b7f3a', '#d9cf9c'], 'wood'],
  ['city-surveillance', 'Surveillance', ['#1b1f24', '#3c4652', '#7cfc00'], 'grid'],
  ['city-chrome-switch', 'Chrome Switch', ['#2b2b2b', '#cfd8dc', '#ffffff'], 'chrome'],
  ['city-pearl-grip', 'Pearl Grip', ['#c8b99a', '#f3efe6', '#e8d6f5'], 'pearl'],
  ['city-rose-quartz', 'Rose Quartz', ['#5a2235', '#f7a8c4', '#fff0f5'], 'crystal'],
  ['city-ransom', 'Ransom', ['#f5f0e6', '#111111', '#e53935'], 'collage'],
  ['city-nonnas-recipe', 'Nonna’s Recipe', ['#ffffff', '#c0392b', '#f6d48b'], 'checker'],
  ['city-brass-knuckle', 'Brass Knuckle', ['#3a2a10', '#b8862b', '#ffe08a'], 'brass'],
  ['city-black-budget', 'Black Budget', ['#0d0d0d', '#5c4a00', '#ffcc00'], 'glow'],
  ['city-gilded', 'Gilded', ['#3d2b00', '#d4af37', '#fff3b0'], 'gold'],
  ['city-glitch', 'Glitch', ['#0a0a0a', '#00ffd5', '#ff00aa'], 'static'],
  ['city-casino-royale', 'Casino Royale', ['#0b3d2e', '#d4af37', '#b71c1c'], 'checker'],
  ['city-disco-inferno', 'Disco Inferno', ['#2b1036', '#ff3d00', '#ffe66b'], 'disco'],
  ['city-ectoplasm', 'Ectoplasm', ['#062b14', '#39ff14', '#c6ffb3'], 'ghost'],
  ['city-crab-rave', 'Crab Rave', ['#2b0a3d', '#ff5a36', '#00e5ff'], 'shell'],
  ['city-fade', 'Fade', ['#ff4fd8', '#ffd23f', '#3ad1ff'], 'fade'],
  ['city-doppler-static', 'Doppler Static', ['#120a2a', '#7c4dff', '#00e5ff'], 'doppler'],
];

export const PROCEDURAL_FINISHES = Object.freeze(rows.map(([id, name, palette, pattern]) => Object.freeze({ id, name, palette: Object.freeze(palette), pattern, available: true, procedural: true })));
const byId = new Map(PROCEDURAL_FINISHES.map(finish => [finish.id, finish]));
// Already-issued Omerta finishes: keep their existing palettes, not blank
// previews or silent substitution with the stock texture.
byId.set('whiteout',Object.freeze({id:'whiteout',name:'Whiteout',palette:['#bfc4c8','#e8eaec','#8a9096'],pattern:'pearl',available:true,procedural:true}));
byId.set('red',Object.freeze({id:'red',name:'Red',palette:['#4a0c0c','#9c1c1c','#d44040'],pattern:'ghost',available:true,procedural:true}));
export const proceduralFinish = id => byId.get(String(id || '')) || null;

const rgb = value => {
  const hex = Number.parseInt(value.slice(1), 16);
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
};
const mix = (a, b, t) => a.map((value, index) => Math.round(value + (b[index] - value) * t));
function hash(x, y, seed) {
  let n = Math.imul(x + seed, 374761393) ^ Math.imul(y - seed, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function proceduralFinishPixels(finish, size = 64) {
  if (!finish?.procedural || !Number.isInteger(size) || size < 8 || size > 256) throw Error('Invalid procedural finish.');
  const colors = finish.palette.map(rgb), data = new Uint8Array(size * size * 4);
  const seed = [...finish.id].reduce((sum, char) => (Math.imul(sum, 33) + char.codePointAt(0)) | 0, 5381);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / (size - 1), v = y / (size - 1), noise = hash(x, y, seed),px=u*63,py=v*63;
    let color;
    switch (finish.pattern) {
      case 'wood': color = mix(colors[0], colors[1], .35 + .35 * Math.sin((u * 10 + noise) * Math.PI) + noise * .2); break;
      case 'chrome': color = mix(colors[0], colors[2], Math.min(1, .12 + Math.abs(Math.sin((u + v) * Math.PI * 3)) * .75)); break;
      case 'grid': color = px % 12 < 2 || py % 12 < 2 ? colors[2] : mix(colors[0], colors[1], noise * .35); break;
      case 'checker': color = colors[(Math.floor(px / 10) + Math.floor(py / 10)) % Math.min(3, colors.length)]; break;
      case 'fade': color = u < .5 ? mix(colors[0], colors[1], u * 2) : mix(colors[1], colors[2], (u - .5) * 2); break;
      case 'doppler': color = mix(colors[Math.floor((u + v) * 3) % colors.length], colors[(Math.floor((u + v) * 3) + 1) % colors.length], .5 + .5 * Math.sin((u * 5 - v * 4) * Math.PI)); break;
      case 'static': color = noise > .82 ? colors[2] : noise > .62 ? colors[1] : colors[0]; break;
      case 'redacted': color = py % 18 < 7 ? colors[1] : noise > .96 ? colors[2] : colors[0]; break;
      case 'disco': color = mix(colors[Math.floor((u * 7 + v * 5)) % colors.length], colors[2], noise * .5); break;
      case 'ghost': color = mix(colors[0], colors[noise > .6 ? 2 : 1], Math.max(0, Math.sin((u * 4 + v * 3) * Math.PI)) * .8); break;
      case 'shell': color = mix(colors[0], colors[(Math.floor(Math.atan2(v - .5, u - .5) * 4 + 20)) % colors.length], .65); break;
      case 'crystal': case 'pearl': color = mix(colors[0], colors[noise > .55 ? 2 : 1], .45 + .4 * Math.abs(Math.sin((u - v) * Math.PI * 5))); break;
      case 'gold': case 'brass': case 'glow': color = mix(colors[0], colors[noise > .75 ? 2 : 1], .3 + .6 * Math.abs(Math.sin((u + v) * Math.PI * 2))); break;
      case 'collage': color = colors[Math.floor(noise * colors.length)]; break;
      default: color = mix(colors[0], colors[1], .35 + noise * .3);
    }
    const at = (y * size + x) * 4; data[at] = color[0]; data[at + 1] = color[1]; data[at + 2] = color[2]; data[at + 3] = 255;
  }
  return data;
}

export function createProceduralFinishTexture(THREE, finish, size = 256) {
  const texture = new THREE.DataTexture(proceduralFinishPixels(finish, size), size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;texture.generateMipmaps=true; texture.needsUpdate = true; return texture;
}
