// Emblem decal library from the player's own Wii discs (BO1 SC7E52, MW3 SM8E52).
// Pairs split -rgb/-a images, turns alpha-only art into tintable masks and adds
// each decal to the local customization catalogue as an emblem image with a
// category. Nothing here is shipped: it runs against local extractions only.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { findInlineMW3Images } from '../web/runtime/wii-ui-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { encodePNG } from './channel-art.mjs';

export const DECAL_SOURCES = Object.freeze([
  ['SM8E52', 'ui_mp'], ['SM8E52', 'common_mp'], ['SM8E52', 'ui'],
  ['SC7E52', 'ui_mp'], ['SC7E52', 'common_mp'], ['SC7E52', 'frontend'],
]);

// First match wins. Franchise and studio logos are left out on purpose.
export const DECAL_CATEGORIES = Object.freeze([
  ['icons', /^(iw5_)?cardicon_(?!cod4|raven)/],
  ['medals', /^icon_(expert|marksman)_|^weapon_(concgrenade|flashbang|smokegrenade)$/],
  ['killstreaks', /^hud_(ks|icon)_[a-z0-9_]+_drop$|^specialty_[a-z_]+_crate$/],
  ['perks', /^perk_[a-z_]+_256_pro$|^specialty_(?!new$|placeholder$)(?![a-z_]*_inactive$)[a-z_]+$/],
  ['prestige', /^(rank_prestige_|cod4_prestige_)/],
  ['factions', /^faction_128_/],
  ['flags', /^mp_flags_(allies|axis)_\d$|^hudicon_[a-z]+_ctf_flag(_carry)?$/],
]);

// "~cardicon_bear-a" -> {stem:'cardicon_bear', channel:'a'}; "_s" are selected-state copies.
export function decalStem(name) {
  const clean = String(name).replace(/^~/, '').replace(/~[0-9a-f]{8}$/i, '');
  const match = /^(.*?)(?:-(rgb|a))?$/.exec(clean);
  return { stem: match[1], channel: match[2] ?? 'full' };
}
export function decalCategory(stem) {
  if (/_s$/.test(stem)) return null;
  return DECAL_CATEGORIES.find(([, pattern]) => pattern.test(stem))?.[0] ?? null;
}
export function decalName(stem) {
  return stem.replace(/^(iw5_)?cardicon_|^icon_|^perk_|^specialty_|^hud_(ks|icon)_|^faction_128_|^hudicon_|^mp_flags_|^weapon_/, '')
    .replace(/_256_pro$|_drop$|_black$|_ctf/g, '').replace(/^rank_prestige_/, 'prestige ').replace(/_/g, ' ').trim();
}

// Groups one fastfile's image list into decals: full colour, rgb+alpha pairs, or alpha masks.
export function selectDecals(images) {
  const stems = new Map();
  for (const image of images) {
    const { stem, channel } = decalStem(image.name), category = decalCategory(stem);
    if (!category) continue;
    const entry = stems.get(stem) ?? { stem, category, parts: {} };
    entry.parts[channel] ??= image;
    stems.set(stem, entry);
  }
  return [...stems.values()].filter(e => e.parts.full || e.parts.rgb || e.parts.a)
    .map(e => ({ ...e, mask: !e.parts.full && !e.parts.rgb }));
}

// Alpha masks become white with the source intensity as alpha so a tint can colour them.
export function composeDecal(rgb, alpha, width, height) {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (rgb) out.set(rgb.subarray(i * 4, i * 4 + 3), i * 4); else out.fill(255, i * 4, i * 4 + 3);
    out[i * 4 + 3] = alpha ? alpha[i * 4] : rgb[i * 4 + 3];
  }
  return out;
}

// Alpha-only art whose silhouette is a plain blob (perimeter²/area under 20) reads as a
// smudge without its colour pass, so it is skipped rather than offered as a decal.
export function silhouetteDetail(rgba, width, height) {
  const on = (x, y) => x >= 0 && y >= 0 && x < width && y < height && rgba[(y * width + x) * 4 + 3] >= 128;
  let area = 0, edge = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (on(x, y)) { area++; if (!(on(x + 1, y) && on(x - 1, y) && on(x, y + 1) && on(x, y - 1))) edge++; }
  return area ? edge * edge / area : 0;
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const exists = url => stat(url).then(s => s.isFile()).catch(e => { if (e.code === 'ENOENT') return false; throw e; });

export async function buildEmblemDecals(root = new URL('../', import.meta.url)) {
  const folder = new URL('.runtime/customization/', root), catalogUrl = new URL('catalog.json', folder);
  const catalog = JSON.parse(await readFile(catalogUrl, 'utf8'));
  if (catalog.schema !== 1 || !Array.isArray(catalog.images)) throw Error('Build the customization catalogue first');
  await mkdir(folder, { recursive: true });
  const seen = new Set(), added = [];
  for (const [source, stem] of DECAL_SOURCES) {
    const file = new URL(`.runtime/host/${source}/DATA/files/${stem}.ff`, root);
    if (!await exists(file)) continue;
    const original = await readFile(file), bytes = inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset));
    const images = source === 'SM8E52' ? findInlineMW3Images(bytes) : findInlineWiiImages(bytes);
    for (const decal of selectDecals(images)) {
      if (seen.has(decal.stem)) continue;
      const base = decal.parts.full ?? decal.parts.rgb ?? decal.parts.a, { width, height } = base;
      if (decal.parts.a && (decal.parts.a.width !== width || decal.parts.a.height !== height)) continue;
      const decode = image => decodeGXTexture(bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes), image.width, image.height, image.format);
      const colour = decal.parts.full ?? decal.parts.rgb, rgba = composeDecal(colour && decode(colour), decal.parts.a && decode(decal.parts.a), width, height);
      if (!rgba.some((v, i) => i % 4 === 3 && v) || decal.mask && silhouetteDetail(rgba, width, height) < 20) continue;
      seen.add(decal.stem);
      const id = `decal-${source.toLowerCase()}-${decal.stem.replace(/[^a-z0-9_-]/gi, '')}`.slice(0, 140), png = encodePNG(rgba, width, height);
      await writeFile(new URL(id + '.png', folder), png);
      added.push({ id, kind: 'emblem', name: decal.stem, label: decalName(decal.stem), category: decal.category, mask: decal.mask, source, fastfile: stem + '.ff',
        cosmeticId: 'emblem-' + decal.stem, unlockKind: 'emblem', width, height, route: '/api/customization/files/' + id, rgbaSha256: hash(rgba), sha256: hash(png) });
    }
  }
  const ids = new Set(added.map(i => i.id));
  catalog.images = [...catalog.images.filter(i => !ids.has(i.id)), ...added];
  await writeFile(catalogUrl, JSON.stringify(catalog, null, 2) + '\n');
  return added.reduce((o, i) => (o[i.category] = (o[i.category] || 0) + 1, o), {});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(JSON.stringify(await buildEmblemDecals()));
