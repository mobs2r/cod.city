import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { findInlineMW3Images } from '../web/runtime/wii-ui-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { encodePNG } from './channel-art.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const menuNames = Object.freeze({ classic: ['classic', 'Classic'], snow: ['snow', 'Snow'], multi: ['multicam', 'Multicam'], d_urban: ['digital-urban', 'Digital Urban'],
  hex: ['hex', 'Hex'], choco: ['chocolate', 'Chocolate'], marine: ['marine', 'Marine'], snake: ['snake', 'Snake'], winter: ['winter', 'Winter'],
  blue: ['blue-tiger', 'Blue Tiger'], red: ['red-tiger', 'Red Tiger'], autumn: ['autumn', 'Autumn'], gold: ['engraved-gold', 'Engraved Gold'] });
const reflexNames = Object.freeze({ weapon_camo_brockhaurd: ['desert-pattern', 'Desert'], weapon_camo_bush_dweller: ['woodland-pattern', 'Woodland'],
  weapon_camo_black_white_marpat: ['digital-pattern', 'Digital'], weapon_camo_commando_tiger_red: ['red-tiger-pattern', 'Red Tiger'],
  weapon_camo_stagger_blue: ['blue-tiger-pattern', 'Blue Tiger'] });

export function classifySharedCamo(name, source) {
  if (source === 'RJAE52') {
    const mapped = reflexNames[name];
    return mapped ? { id: mapped[0], name: mapped[1], unlockKind: 'pattern', artUsage: 'retail-camo-image', retailMaterialPattern: true } : null;
  }
  if (source === 'RVYE52') return name === 'ui_camo_gold' ? { id: 'polished-gold', name: 'Polished Gold', unlockKind: 'solid', artUsage: 'retail-menu-camo-swatch', retailMaterialPattern: false } : null;
  if (source === 'SM8E52') {
    const match = /^weapon_camo_menu_([a-z_]+)_sm$/.exec(name), mapped = match && menuNames[match[1]];
    return mapped ? { id: mapped[0], name: mapped[1], unlockKind: 'pattern', artUsage: 'retail-menu-camo-swatch', retailMaterialPattern: false } : null;
  }
  if (source !== 'SC7E52') return null;
  if (name === 'camo_packapunch_c') return { id: 'pack-a-punch', name: 'Pack-a-Punch', unlockKind: 'pack-a-punch', artUsage: 'retail-camo-image', retailMaterialPattern: true };
  if (name === 'camo_gold_c') return { id: 'camo_gold', name: 'Gold', unlockKind: 'solid', artUsage: 'retail-camo-image', retailMaterialPattern: true };
  if (/^solid_camo_[a-z_]+$/.test(name)) return { id: name, name: name.replace(/^solid_camo_/, '').replaceAll('_', ' '), unlockKind: 'solid', artUsage: 'retail-solid-camo-image', retailMaterialPattern: true };
  // The ten named BO patterned payloads are byte-identical authored data.
  // Their names alone do not establish ten different looks without original
  // recolouring/shader parameters. Do not advertise duplicate art as distinct.
  return null;
}

export function decodeSharedCamoCandidates(bytes, source, fastfile) {
  const images = ['SC7E52', 'RJAE52', 'RVYE52'].includes(source) ? findInlineWiiImages(bytes) : source === 'SM8E52' ? findInlineMW3Images(bytes) : [];
  return images.flatMap(image => {
    const finish = classifySharedCamo(image.name, source);
    if (!finish) return [];
    const raw = bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes);
    const rgba = decodeGXTexture(raw, image.width, image.height, image.format), png = encodePNG(rgba, image.width, image.height);
    return [{ finish, image, source, fastfile, rawSha256: hash(raw), rgbaSha256: hash(rgba), pngSha256: hash(png), png }];
  });
}

export async function expandSharedCamos(root = new URL('../', import.meta.url)) {
  const folder = new URL('.runtime/customization/', root), candidates = [], sources = [];
  await mkdir(folder, { recursive: true });
  for (const [source, stem, path] of [['SC7E52', 'common_mp', '.runtime/host/SC7E52/DATA/files/common_mp.ff'],
    ['SC7E52', 'zombie_theater', '.runtime/host/SC7E52/DATA/files/zombie_theater.ff'], ['SM8E52', 'ui_mp', '.runtime/host/SM8E52/DATA/files/ui_mp.ff'],
    ['RJAE52', 'common_mp', '.runtime/analysis/RJAE52/DATA/files/english/common_mp.ff'], ['RVYE52', 'common_mp', '.runtime/analysis/RVYE52/DATA/files/common_mp.ff']]) {
    const original = await readFile(new URL(path, root));
    const bytes = inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset));
    sources.push({ source, file: `${stem}.ff`, path, sha256: hash(original) });
    candidates.push(...decodeSharedCamoCandidates(bytes, source, `${stem}.ff`));
  }
  // Read immediately before the merge: preserve armory, animation and all other
  // catalogue fields built by independent extraction stages.
  const catalog = JSON.parse(await readFile(new URL('catalog.json', folder), 'utf8'));
  if (catalog.schema !== 1 || !Array.isArray(catalog.images) || !Array.isArray(catalog.weapons)) throw Error('Build the customization catalogue first.');
  catalog.finishes ??= [];
  let added = 0;
  for (const candidate of candidates) {
    const existing = catalog.images.find(image => image.source === candidate.source && image.name === candidate.image.name && image.sha256 === candidate.pngSha256);
    const id = existing?.id ?? `shared-camo-${candidate.finish.id}-${candidate.pngSha256.slice(0, 16)}`;
    const route = existing?.route ?? `/api/customization/files/${id}`;
    const image = { ...existing, id, kind: 'camo', name: candidate.image.name, source: candidate.source, fastfile: candidate.fastfile,
      cosmeticId: `camo-${candidate.finish.id}`, unlockKind: candidate.finish.unlockKind, width: candidate.image.width, height: candidate.image.height,
      route, sha256: candidate.pngSha256, rgbaSha256: candidate.rgbaSha256, rawSha256: candidate.rawSha256, distinctArtwork: true,
      artUsage: candidate.finish.artUsage, retailMaterialPattern: candidate.finish.retailMaterialPattern,
      originalGX: { headerOffset: candidate.image.headerOffset, dataOffset: candidate.image.dataOffset, dataBytes: candidate.image.dataBytes, format: candidate.image.format } };
    if (existing) Object.assign(existing, image);
    else { catalog.images.push(image); added++; }
    await writeFile(new URL(id + '.png', folder), candidate.png);
    const priorFinish = catalog.finishes.find(finish => finish.id === candidate.finish.id);
    const finish = { ...priorFinish, id: candidate.finish.id, name: candidate.finish.name, cosmeticId: image.cosmeticId, kind: 'camo', available: true,
      scope: 'all-weapons', unlockKind: candidate.finish.unlockKind, route, sha256: candidate.pngSha256, rgbaSha256: candidate.rgbaSha256,
      provenance: { ...priorFinish?.provenance, source: candidate.source, fastfile: candidate.fastfile, image: candidate.image.name,
        rawSha256: candidate.rawSha256, artUsage: candidate.finish.artUsage, retailMaterialPattern: candidate.finish.retailMaterialPattern },
      binding: priorFinish?.binding ?? 'universal-cosmetic-overlay-original-art',
      compatibility: { preferred: 'original-material-paint-mask', fallback: 'browser-cosmetic-bridge', retailParity: false } };
    if (priorFinish) Object.assign(priorFinish, finish);
    else catalog.finishes.push(finish);
  }
  catalog.sources ??= [];
  for (const source of sources) if (!catalog.sources.some(existing => existing.source === source.source && existing.file === source.file && existing.sha256 === source.sha256)) catalog.sources.push(source);
  catalog.identity = 'one-unified-game';
  catalog.sharedCamos = { schema: 1, identity: 'one-shared-source-independent-finish-pool', decodedArtwork: candidates.length,
    uniquePixelHashes: new Set(candidates.map(candidate => candidate.rgbaSha256)).size, sources,
    sourceCoverage: { 'black-ops': 'original-solid-and-pack-a-punch-images', mw3: '13-original-colour-menu-swatch-patterns',
      cod4: '5-original-weapon-camo-patterns-from-partial-Reflex-zone', waw: 'original-gold-menu-swatch-from-partial-WaW-zone-no-pack-a-punch' },
    gaps: ['Original WaW Pack-a-Punch artwork is not present in the extracted partial donor zone; BO artwork is not renamed WaW.',
      'MW3 menu swatches are authentic donor art, not a claim of original weapon-shader parity.', 'Ten named BO pattern payloads are identical; they are not ten distinct finishes.'] };
  await writeFile(new URL('catalog.json', folder), JSON.stringify(catalog, null, 2) + '\n');
  return { added, decodedArtwork: candidates.length, uniquePixelHashes: catalog.sharedCamos.uniquePixelHashes, sharedFinishes: catalog.finishes.filter(finish => finish.available).length,
    weaponsPreserved: catalog.weapons.length, gaps: catalog.sharedCamos.gaps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(JSON.stringify(await expandSharedCamos()));
