// Copy the staged batch-3 bundle into web/ the same way finishes and charms ship:
// files under web/, a manifest with licence, source and sha256, and a LICENSE
// beside each set. Metal032 is already in web/finishes and is skipped.
// Project: Illicit / cod.city.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const bundle = process.argv[2];
if (!bundle) throw Error('Usage: node tools/stage-batch3.mjs codcity-batch3-staged');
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

const guns = [];
for (const file of manifest.files.filter(item => item.file.startsWith('audio/sfx/'))) {
  const name = file.file.split('/').pop();
  const shipped = put(file.file, join(root, 'web/audio/cc0-guns', name));
  guns.push({
    id: name.replace(/\.ogg$/, ''), file: name, route: '/web/audio/cc0-guns/' + name,
    sha256: shipped.digest, bytes: shipped.bytes.length, license: 'CC0-1.0',
    source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256,
    credit: 'OpenGameArt',
  });
}
writeFileSync(join(root, 'web/audio/cc0-guns.json'), JSON.stringify({
  schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city', credit: 'OpenGameArt',
  note: 'Placeholder gun and reload clips. Native disc banks win; these play only when a weapon has no retail alias.',
  files: guns,
}, null, 2) + '\n');
writeFileSync(join(root, 'web/audio/cc0-guns/LICENSE-OpenGameArt.txt'), CC0 + 'Credit: OpenGameArt, CC0.\nGunshots: The Free Firearm Sound Library.\nReload and handling: Gun Reload Sounds and Gun Reload Sound Effects.\nSource: https://opengameart.org/\n');

const heads = [];
const headJobs = [
  ['models/hats/hat_antlers.glb', 'hat-antlers', 'Antlers', 'hat', 'Rare', 'crown'],
  ['models/hats/hat_elf.glb', 'hat-elf', 'Elf cap', 'hat', 'Rare', 'crown'],
  ['models/hats/hat_headphones.glb', 'hat-headphones', 'Headphones', 'hat', 'Rare', 'ears'],
  ['models/hats/hat_straw.glb', 'hat-straw', 'Straw hat', 'hat', 'Rare', 'crown'],
  ['models/hair/hair_buzzed.glb', 'hair-buzzed', 'Buzzed', 'hair', null, 'scalp'],
  ['models/hair/hair_buzzedfemale.glb', 'hair-buzzed-crop', 'Buzzed crop', 'hair', null, 'scalp'],
  ['models/hair/hair_buns.glb', 'hair-buns', 'Buns', 'hair', null, 'scalp'],
  ['models/hair/hair_long.glb', 'hair-long', 'Long', 'hair', null, 'scalp'],
  ['models/hair/hair_simpleparted.glb', 'hair-parted', 'Parted', 'hair', null, 'scalp'],
  ['models/hair/hair_beard.glb', 'hair-beard', 'Beard', 'hair', null, 'chin'],
];
for (const [rel, id, name, kind, rarity, place] of headJobs) {
  const nameOnDisk = rel.split('/').pop();
  const shipped = put(rel, join(root, 'web/cosmetics/heads', nameOnDisk));
  heads.push({
    id, name, kind, rarity, place, tint: kind === 'hair', file: nameOnDisk,
    route: '/web/cosmetics/heads/' + nameOnDisk, sha256: shipped.digest, bytes: shipped.bytes.length,
    license: 'CC0-1.0', source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256,
    credit: kind === 'hat' ? 'Teh_Bucket' : 'Quaternius',
  });
}
writeFileSync(join(root, 'web/cosmetics/heads/manifest.json'), JSON.stringify({
  schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city', files: heads,
}, null, 2) + '\n');
writeFileSync(join(root, 'web/cosmetics/heads/catalog.mjs'), `// CC0 head cosmetics. Hats are rare. Hair is neutral grey and takes the hair tint.\n// Project: Illicit / cod.city.\nexport const HEAD_COSMETICS = ${JSON.stringify(heads, null, 2)};\n`);
writeFileSync(join(root, 'web/cosmetics/heads/LICENSE-TehBucket.txt'), CC0 + 'Credit: Teh_Bucket, CC0.\nHats and clothing props.\nSource: https://opengameart.org/\n');
writeFileSync(join(root, 'web/cosmetics/heads/LICENSE-Quaternius.txt'), CC0 + 'Credit: Quaternius, CC0.\nUniversal Base Characters hair.\nSource: https://quaternius.com/\n');

const skins = [];
const props = [];
const skinJobs = [
  ['models/kaykit/characters/kaykit_barbarian.glb', 'kaykit-barbarian', 'Barbarian'],
  ['models/kaykit/characters/kaykit_knight.glb', 'kaykit-knight', 'Knight'],
  ['models/kaykit/characters/kaykit_mage.glb', 'kaykit-mage', 'Mage'],
  ['models/kaykit/characters/kaykit_ranger.glb', 'kaykit-ranger', 'Ranger'],
  ['models/kaykit/characters/kaykit_rogue.glb', 'kaykit-rogue', 'Rogue'],
  ['models/kaykit/characters/kaykit_rogue_hooded.glb', 'kaykit-rogue-hooded', 'Hooded rogue'],
];
const propJobs = [
  ['models/kaykit/props/kaykit_mug_empty.glb', 'kaykit-mug', 'Empty mug'],
  ['models/kaykit/props/kaykit_mug_full.glb', 'kaykit-mug-full', 'Full mug'],
  ['models/kaykit/props/kaykit_spellbook_closed.glb', 'kaykit-spellbook', 'Spellbook'],
  ['models/kaykit/props/kaykit_shield_badge.glb', 'kaykit-shield-badge', 'Badge shield'],
  ['models/kaykit/props/kaykit_shield_round.glb', 'kaykit-shield-round', 'Round shield'],
  ['models/kaykit/props/kaykit_shield_round_color.glb', 'kaykit-shield-round-color', 'Painted round shield'],
  ['models/kaykit/props/kaykit_shield_square.glb', 'kaykit-shield-square', 'Square shield'],
  ['models/kaykit/props/kaykit_shield_square_color.glb', 'kaykit-shield-square-color', 'Painted square shield'],
  ['models/kaykit/props/kaykit_quiver.glb', 'kaykit-quiver', 'Quiver'],
  ['models/kaykit/props/kaykit_smokebomb.glb', 'kaykit-smokebomb', 'Smoke bomb'],
];
for (const [rel, id, name] of skinJobs) {
  const file = rel.split('/').pop();
  const shipped = put(rel, join(root, 'web/cosmetics/kaykit', file));
  skins.push({ id, name, kind: 'skin', place: 'skin', file, route: '/web/cosmetics/kaykit/' + file, sha256: shipped.digest, bytes: shipped.bytes.length, license: 'CC0-1.0', source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256, credit: 'KayKit' });
}
for (const [rel, id, name] of propJobs) {
  const file = rel.split('/').pop();
  const shipped = put(rel, join(root, 'web/cosmetics/kaykit', file));
  props.push({ id, name, kind: 'charm', place: 'charm', textured: true, file, route: '/web/cosmetics/kaykit/' + file, sha256: shipped.digest, bytes: shipped.bytes.length, license: 'CC0-1.0', source: shipped.source_archive.path, sourceSha256: shipped.source_archive.sha256, credit: 'KayKit' });
}
writeFileSync(join(root, 'web/cosmetics/kaykit/manifest.json'), JSON.stringify({
  schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city', credit: 'KayKit',
  note: 'Optional customize skins and backpack charms. The default player model stays the CIA operative.',
  skins, props,
}, null, 2) + '\n');
writeFileSync(join(root, 'web/cosmetics/kaykit/catalog.mjs'), `// KayKit Adventurers. Optional skins and backpack charms. Default bodies stay the CIA operative.\n// License CC0-1.0. Project: Illicit / cod.city.\nexport const KAYKIT_SKINS = ${JSON.stringify(skins, null, 2)};\nexport const KAYKIT_PROPS = ${JSON.stringify(props, null, 2)};\n`);
writeFileSync(join(root, 'web/cosmetics/kaykit/LICENSE-KayKit.txt'), CC0 + 'Credit: KayKit, CC0.\nAdventurers 2.0 characters and props.\n');

function stageAtlas(relJson, relImage, destDir, routeBase) {
  const jsonFile = take(relJson);
  const imageFile = take(relImage);
  mkdirSync(join(root, destDir), { recursive: true });
  writeFileSync(join(root, destDir, relJson.split('/').pop()), jsonFile.bytes);
  writeFileSync(join(root, destDir, relImage.split('/').pop()), imageFile.bytes);
  const record = [jsonFile, imageFile].map(file => ({
    file: file.file.split('/').pop(), route: routeBase + file.file.split('/').pop(),
    sha256: file.digest, bytes: file.bytes.length, license: 'CC0-1.0',
    source: file.source_archive.path, sourceSha256: file.source_archive.sha256, credit: 'Kenney',
  }));
  writeFileSync(join(root, destDir, 'manifest.json'), JSON.stringify({ schema: 1, license: 'CC0-1.0', project: 'Illicit / cod.city', credit: 'Kenney', files: record }, null, 2) + '\n');
  return record;
}
stageAtlas('ui/emotes/kenney_emotes_atlas.json', 'ui/emotes/kenney_emotes_atlas.webp', 'web/ui/emotes', '/web/ui/emotes/');
writeFileSync(join(root, 'web/ui/emotes/LICENSE-Kenney.txt'), CC0 + 'Credit: Kenney (kenney.nl), CC0.\nEmote speech-bubble atlas.\nSource: https://kenney.nl/assets/emotes-pack\n');
stageAtlas('fx/particles/kenney_particles_atlas.json', 'fx/particles/kenney_particles_atlas.webp', 'web/fx/particles', '/web/fx/particles/');
writeFileSync(join(root, 'web/fx/particles/LICENSE-Kenney.txt'), CC0 + 'Credit: Kenney (kenney.nl), CC0.\nParticle atlas for muzzle flash, smoke, sparks and dust.\nSource: https://kenney.nl/assets/particle-pack\n');

const FINISHES = {
  Metal063: ['city-scuffed-metal', 'Scuffed Metal', 4.2, null],
  Metal049A: ['city-dark-iron', 'Dark Iron', 4.4, null],
  Metal055A: ['city-worn-plate', 'Worn Plate', 3.8, null],
  Metal009: ['city-galvanized', 'Galvanized', 5, null],
  PaintedMetal006: ['city-painted-panel', 'Painted Panel', 3.6, null],
  PaintedMetal016: ['city-painted-steel', 'Painted Steel', 3.4, null],
  Fabric061: ['city-field-cloth', 'Field Cloth', 4.2, 0],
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
for (const [set, [id, name, tiling, metalness]] of Object.entries(FINISHES)) {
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
    palette: [mix(fallback, '#000000', .45), fallback, mix(fallback, '#ffffff', .45)], metalness, maps,
  });
}
const { TEXTURE_FINISHES } = await import('../web/finishes/catalog.mjs');
const finishes = [...TEXTURE_FINISHES, ...addedFinishes];
writeFileSync(join(root, 'web/finishes/catalog.mjs'), `// Generated by tools/build-cc0-cosmetics.mjs. License CC0-1.0. Project: Illicit / cod.city.\n// Batch 3 ambientCG sets appended by tools/stage-batch3.mjs. Metal032 was already shipped and is not replaced.\nexport const TEXTURE_FINISHES = ${JSON.stringify(finishes, null, 2)};\n`);
const finishManifest = JSON.parse(readFileSync(join(root, 'web/finishes/manifest.json'), 'utf8'));
finishManifest.stagingSources.push(...staging.stagingSources.filter(source => source.set !== 'Metal032'));
finishManifest.files.push(...addedFiles);
finishManifest.batch3 = { note: 'Metal032 from this bundle was skipped because web/finishes already ships it.', skipped: ['Metal032'] };
writeFileSync(join(root, 'web/finishes/manifest.json'), JSON.stringify(finishManifest, null, 2) + '\n');
const licensePath = join(root, 'web/finishes/LICENSE-ambientCG.txt');
const license = readFileSync(licensePath, 'utf8').replace(/Sets: .*/, 'Sets: Rust004, Metal032, MetalPlates006, Leather037, Fabric026, WoodFloor041, Metal063, Metal049A, Metal055A, Metal009, PaintedMetal006, PaintedMetal016, Fabric061.');
writeFileSync(licensePath, license.endsWith('\n') ? license : license + '\n');

const shipped = [...guns, ...heads, ...skins, ...props];
console.log(JSON.stringify({
  guns: guns.length, heads: heads.length, skins: skins.length, props: props.length, finishes: addedFinishes.map(item => item.id),
  bytes: shipped.reduce((sum, item) => sum + item.bytes, 0) + addedFiles.reduce((sum, item) => sum + item.bytes, 0),
}, null, 2));
