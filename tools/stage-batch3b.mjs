// Copy the staged batch-3b bundle into web/ the same way batch 3 ships:
// files under web/, a manifest with licence, source and sha256, and a LICENSE
// beside each set. Leather037 is already in web/finishes and is skipped.
// Project: Illicit / cod.city.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cosmeticPrimitives } from '../web/cosmetic-glb.mjs';

const bundle = process.argv[2];
if (!bundle) throw Error('Usage: node tools/stage-batch3b.mjs codcity-batch3b-staged');
const root = new URL('..', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf8'));
const byFile = new Map(manifest.files.map(file => [file.file, file]));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function take(rel) {
  const listed = byFile.get(rel);
  const bytes = readFileSync(join(bundle, rel));
  const digest = sha256(bytes);
  if (!listed || listed.sha256 !== digest) throw Error('Hash mismatch ' + rel);
  return { ...listed, bytes, digest };
}

function put(rel, dest) {
  const file = take(rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, file.bytes);
  return file;
}

const CC0 = `CC0 1.0 Universal

By marking the work with a CC0 public domain dedication, the creator is giving up their copyright and allowing reusers to distribute, remix, adapt, and build upon the material in any medium or format, even for commercial purposes.

Project: Illicit / cod.city
`;

const impacts = [];
for (const file of manifest.files.filter(item => item.file.startsWith('audio/sfx/'))) {
  const name = file.file.split('/').pop();
  const shipped = put(file.file, join(root, 'web/audio/cc0-impacts', name));
  impacts.push({
    id: name.replace(/\.ogg$/, ''), file: name, route: '/web/audio/cc0-impacts/' + name,
    sha256: shipped.digest, bytes: shipped.bytes.length, license: 'CC0-1.0',
    source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256,
    sourceInner: shipped.source_inner, credit: 'Still North Media',
  });
}
writeFileSync(join(root, 'web/audio/cc0-impacts.json'), JSON.stringify({
  schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city',
  credit: 'Still North Media (Ben Jaszczak, Brian Nelson) via OpenGameArt, CC0',
  note: 'Placeholder melee, knife and bullet-impact clips. Native disc banks win; these play only when that cue has no retail alias.',
  files: impacts,
}, null, 2) + '\n');
writeFileSync(join(root, 'web/audio/cc0-impacts/LICENSE-OpenGameArt.txt'), CC0 + 'Credit: Still North Media (Ben Jaszczak, Brian Nelson) via OpenGameArt, CC0.\nMedieval sound effects - Weapon impacts.\nSource: https://opengameart.org/content/medieval-sound-effects-weapon-impacts\n');

const { HEAD_COSMETICS } = await import('../web/cosmetics/heads/catalog.mjs');
const headJobs = [
  ['models/hats/hat_cloche.glb', 'hat-cloche', 'Cloche', 'crown'],
  ['models/hats/hat_construction.glb', 'hat-construction', 'Construction helmet', 'crown'],
  ['models/hats/hat_graduation.glb', 'hat-graduation', 'Graduation cap', 'crown'],
  ['models/hats/hat_snapback.glb', 'hat-snapback', 'Snapback', 'crown'],
  ['models/hats/hat_top.glb', 'hat-top', 'Top hat', 'crown'],
];
const addedHeads = [];
for (const [rel, id, name, place] of headJobs) {
  if (HEAD_COSMETICS.some(item => item.id === id)) continue;
  const file = rel.split('/').pop();
  const shipped = put(rel, join(root, 'web/cosmetics/heads', file));
  const primitives = cosmeticPrimitives(shipped.bytes);
  if (!primitives.some(item => item.texture?.bytes?.length)) throw Error('Hat has no colour texture ' + file);
  addedHeads.push({
    id, name, kind: 'hat', rarity: 'Rare', place, tint: false, file,
    route: '/web/cosmetics/heads/' + file, sha256: shipped.digest, bytes: shipped.bytes.length,
    license: 'CC0-1.0', source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256,
    credit: 'Teh_Bucket',
  });
}
const heads = [...HEAD_COSMETICS, ...addedHeads];
writeFileSync(join(root, 'web/cosmetics/heads/manifest.json'), JSON.stringify({
  schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city', files: heads,
}, null, 2) + '\n');
writeFileSync(join(root, 'web/cosmetics/heads/catalog.mjs'), `// CC0 head cosmetics. Hats are rare. Hair is neutral grey and takes the hair tint.\n// Project: Illicit / cod.city.\n// Batch 3b hats appended by tools/stage-batch3b.mjs.\nexport const HEAD_COSMETICS = ${JSON.stringify(heads, null, 2)};\n`);
const hatLicense = join(root, 'web/cosmetics/heads/LICENSE-TehBucket.txt');
const hatCredit = 'Batch 3b hats: cloche, construction helmet, graduation cap, snapback, top hat.\nTextures by Joao Paulo via 3dtextures.me. Snapback cat icon by chikiyo via openclipart.org.\n';
const hatText = readFileSync(hatLicense, 'utf8');
if (!hatText.includes('Batch 3b hats')) writeFileSync(hatLicense, hatText.trimEnd() + '\n' + hatCredit);

const { HALLOWEEN_CHARMS, HALLOWEEN_MARK } = await import('../web/cosmetics/halloween/catalog.mjs');
let charms = HALLOWEEN_CHARMS;
if (!charms.some(item => item.id === 'pumpkin-basket')) {
  const shipped = put('models/charms/charm_pumpkin_basket.glb', join(root, 'web/cosmetics/halloween/pumpkin-basket.glb'));
  const primitives = cosmeticPrimitives(shipped.bytes);
  if (!primitives.some(item => item.texture?.bytes?.length)) throw Error('Pumpkin basket has no colour texture');
  charms = [...charms, {
    id: 'pumpkin-basket', name: 'Pumpkin Basket', file: 'pumpkin-basket.glb',
    route: '/web/cosmetics/halloween/pumpkin-basket.glb', sha256: shipped.digest, bytes: shipped.bytes.length,
    source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256,
    license: 'CC0-1.0', credit: 'Teh_Bucket', textured: true, place: 'charm',
  }];
}
writeFileSync(join(root, 'web/cosmetics/halloween/catalog.mjs'), `// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: Illicit / cod.city.\n// Pumpkin basket appended by tools/stage-batch3b.mjs.\nexport const HALLOWEEN_CHARMS = ${JSON.stringify(charms, null, 2)};\nexport const HALLOWEEN_MARK = ${JSON.stringify(HALLOWEEN_MARK, null, 2)};\n`);
const halloweenManifest = JSON.parse(readFileSync(join(root, 'web/cosmetics/halloween/manifest.json'), 'utf8'));
const pumpkin = charms.find(item => item.id === 'pumpkin-basket');
if (!halloweenManifest.files.some(item => item.id === 'pumpkin-basket')) halloweenManifest.files.push(pumpkin);
halloweenManifest.batch3b = { note: 'Pumpkin basket charm from Teh_Bucket, beside the Halloween charms.', added: ['pumpkin-basket'] };
writeFileSync(join(root, 'web/cosmetics/halloween/manifest.json'), JSON.stringify(halloweenManifest, null, 2) + '\n');
writeFileSync(join(root, 'web/cosmetics/halloween/LICENSE-TehBucket.txt'), CC0 + 'Credit: Teh_Bucket, CC0.\nPumpkin basket backpack charm.\nTextures by Joao Paulo via 3dtextures.me.\nSource: https://opengameart.org/content/hats-clothing-props\n');

const FINISHES = {
  Metal041B: ['city-diamond-plate', 'Diamond Plate', 4, null],
  PaintedMetal004: ['city-chipped-enamel', 'Chipped Enamel', 3.6, null],
  PaintedMetal013: ['city-panel-paint', 'Panel Paint', 3.4, null],
  Fabric066: ['city-field-weave', 'Field Weave', 4.2, 0],
  Leather026: ['city-rough-hide', 'Rough Hide', 4, 0.04],
  Leather030: ['city-creased-leather', 'Creased Leather', 4, 0.04],
  Paint004: ['city-flat-coat', 'Flat Coat', 3.2, 0],
};
const staging = JSON.parse(readFileSync(join(bundle, 'finishes/finishes-staging.json'), 'utf8'));
const addedFiles = [];
const addedFinishes = [];
function rasterAverage(bytes) {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', '-i', 'pipe:0'], { input: bytes });
  const [width, height] = probe.toString().trim().split('x').map(Number);
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input: bytes, maxBuffer: width * height * 4 + 1024 });
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < width * height * 4; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
  const hex = value => Math.round(value / n).toString(16).padStart(2, '0');
  return '#' + hex(r) + hex(g) + hex(b);
}
const mix = (hex, toward, t) => {
  const parse = value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
  const a = parse(hex), b = parse(toward);
  return '#' + a.map((value, index) => Math.round(value + (b[index] - value) * t).toString(16).padStart(2, '0')).join('');
};
const { TEXTURE_FINISHES } = await import('../web/finishes/catalog.mjs');
for (const [set, [id, name, tiling, metalness]] of Object.entries(FINISHES)) {
  if (TEXTURE_FINISHES.some(finish => finish.id === id || finish.set === set)) continue;
  const maps = {};
  for (const role of ['color', 'normal', 'roughness', 'metalness']) {
    const listed = staging.files.find(file => file.set === set && file.role === role);
    if (!listed) continue;
    const bytes = readFileSync(join(bundle, 'finishes/maps', listed.file));
    if (sha256(bytes) !== listed.sha256) throw Error('Finish hash mismatch ' + listed.file);
    writeFileSync(join(root, 'web/finishes/maps', listed.file), bytes);
    const record = { role, file: listed.file, route: listed.route, sha256: listed.sha256, bytes: listed.bytes, from: listed.from };
    maps[role] = record;
    addedFiles.push({ ...record, license: 'CC0-1.0', source: listed.source, library: 'ambientCG', set });
  }
  const fallback = rasterAverage(readFileSync(join(root, 'web/finishes/maps', maps.color.file)));
  addedFinishes.push({
    id, name, set, library: 'ambientCG', source: 'https://ambientcg.com/view?id=' + set, tiling, fallback,
    palette: [mix(fallback, '#000000', .45), fallback, mix(fallback, '#ffffff', .45)],
    metalness: maps.metalness ? null : metalness, maps,
  });
}
const finishes = [...TEXTURE_FINISHES, ...addedFinishes];
writeFileSync(join(root, 'web/finishes/catalog.mjs'), `// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: Illicit / cod.city.\n// Batch 3 ambientCG sets appended by tools/stage-batch3.mjs. Metal032 was already shipped and is not replaced.\n// Batch 3b ambientCG sets appended by tools/stage-batch3b.mjs. Leather037 was already shipped and is not replaced.\nexport const TEXTURE_FINISHES = ${JSON.stringify(finishes, null, 2)};\n`);
const finishManifest = JSON.parse(readFileSync(join(root, 'web/finishes/manifest.json'), 'utf8'));
for (const source of staging.stagingSources.filter(item => item.set !== 'Leather037')) {
  if (!finishManifest.stagingSources.some(item => item.set === source.set)) finishManifest.stagingSources.push(source);
}
for (const file of addedFiles) if (!finishManifest.files.some(item => item.file === file.file)) finishManifest.files.push(file);
finishManifest.batch3b = { note: 'Leather037 from this bundle was skipped because web/finishes already ships it.', skipped: ['Leather037'], added: addedFinishes.map(item => item.id) };
writeFileSync(join(root, 'web/finishes/manifest.json'), JSON.stringify(finishManifest, null, 2) + '\n');
const licensePath = join(root, 'web/finishes/LICENSE-ambientCG.txt');
const license = readFileSync(licensePath, 'utf8').replace(/Sets: .*/, 'Sets: Rust004, Metal032, MetalPlates006, Leather037, Fabric026, WoodFloor041, Metal063, Metal049A, Metal055A, Metal009, PaintedMetal006, PaintedMetal016, Fabric061, Metal041B, PaintedMetal004, PaintedMetal013, Fabric066, Leather026, Leather030, Paint004.');
writeFileSync(licensePath, license.endsWith('\n') ? license : license + '\n');

const tags = JSON.parse(readFileSync(join(bundle, 'emblems/graffiti/graffiti_emblems.json'), 'utf8'));
const graffiti = [];
mkdirSync(join(root, 'web/emblem/graffiti'), { recursive: true });
for (const [id, entry] of Object.entries(tags.emblems)) {
  const shipped = put('emblems/graffiti/' + entry.file, join(root, 'web/emblem/graffiti', entry.file));
  const ink = '#' + entry.dominant_rgb.map(value => value.toString(16).padStart(2, '0')).join('');
  const name = String(entry.reads).replace(/\b[a-z]/g, char => char.toUpperCase());
  graffiti.push({
    id: id.replaceAll('_', '-'), name, reads: entry.reads, group: 'graffiti', file: entry.file,
    route: '/web/emblem/graffiti/' + entry.file, sha256: shipped.digest, bytes: shipped.bytes.length,
    license: 'CC0-1.0', source: tags.source, sourceArchive: shipped.source_archive.path,
    sourceSha256: shipped.source_archive.sha256, credit: 'ambientCG', ink,
  });
}
writeFileSync(join(root, 'web/emblem/graffiti/catalog.mjs'), `// ambientCG graffiti tags. Tintable emblem shapes. License CC0-1.0. Project: Illicit / cod.city.\nexport const GRAFFITI_EMBLEMS = ${JSON.stringify(graffiti, null, 2)};\n`);
writeFileSync(join(root, 'web/emblem/graffiti/manifest.json'), JSON.stringify({
  schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city', credit: 'ambientCG',
  source: tags.source, category: 'Graffiti', files: graffiti,
}, null, 2) + '\n');
writeFileSync(join(root, 'web/emblem/graffiti/LICENSE-ambientCG.txt'), CC0 + 'Credit: ambientCG, CC0.\nGraffitiSet001 tags, used as emblem shapes.\nSource: https://ambientcg.com/view?id=GraffitiSet001\n');

const shippedBytes = impacts.reduce((sum, item) => sum + item.bytes, 0)
  + addedHeads.reduce((sum, item) => sum + item.bytes, 0)
  + (pumpkin?.bytes ?? 0)
  + addedFiles.reduce((sum, item) => sum + item.bytes, 0)
  + graffiti.reduce((sum, item) => sum + item.bytes, 0);
console.log(JSON.stringify({
  impacts: impacts.length, hats: addedHeads.map(item => item.id), charm: pumpkin?.id,
  finishes: addedFinishes.map(item => item.id), graffiti: graffiti.length, bytes: shippedBytes,
}, null, 2));
