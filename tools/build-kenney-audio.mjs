// Copy the Kenney CC0 clips cod.city actually plays. The packs stay zipped
// outside the repo; pass the directory that holds the six Kenney zips.
// Nothing is downloaded. Shipped bytes are the original .ogg files.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const packs = [
  { zip: 'kenney_interface-sounds.zip', sha256: 'f2193d072726d6758a5f7871b2dcc54dcce0d5c35c6f0a62f92549b327c81232' },
  { zip: 'kenney_ui-audio.zip', sha256: '946fc23a63d535d693eb31b2eabb80c8c28d6351e2186b344ceb71b2cb1d5eb6' },
  { zip: 'kenney_impact-sounds.zip', sha256: '029d734af1582474edf3a694d1b0cebc97c1c152f2f39fa34d4c2bafc5de77f8' },
  { zip: 'kenney_sci-fi-sounds.zip', sha256: '119340f351a5098ad814f78719438c0da355a9ce8a4c8a3af6a8d48aa3d49e04' },
  { zip: 'kenney_rpg-audio.zip', sha256: '6dbeaf8544da958d8f2adcb4a4a4b76c1ade34a05f8ab9edccd327da7375f38b' },
  { zip: 'kenney_digital-audio.zip', sha256: '24e6ce28b76a6d8c89cff4d331e0965ff5c3de8a73c612028e9d363cc64e4f06' },
];

// One file per placeholder. melee reuses the punch clip (see aliases).
const clips = [
  { id: 'hover', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/tick_004.ogg', file: 'tick_004.ogg' },
  { id: 'click', group: 'menu', zip: 'kenney_ui-audio.zip', sourcePath: 'Audio/click1.ogg', file: 'click1.ogg' },
  { id: 'back', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/back_001.ogg', file: 'back_001.ogg' },
  { id: 'maximize', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/maximize_001.ogg', file: 'maximize_001.ogg' },
  { id: 'error', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/error_001.ogg', file: 'error_001.ogg' },
  { id: 'confirm', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/confirmation_001.ogg', file: 'confirmation_001.ogg' },
  { id: 'glitch', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/glitch_001.ogg', file: 'glitch_001.ogg' },
  { id: 'scroll', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/scroll_001.ogg', file: 'scroll_001.ogg' },
  { id: 'drop', group: 'menu', zip: 'kenney_interface-sounds.zip', sourcePath: 'Audio/drop_001.ogg', file: 'drop_001.ogg' },
  { id: 'shot', group: 'game', zip: 'kenney_impact-sounds.zip', sourcePath: 'Audio/impactMetal_heavy_002.ogg', file: 'impactMetal_heavy_002.ogg' },
  { id: 'ray', group: 'game', zip: 'kenney_sci-fi-sounds.zip', sourcePath: 'Audio/laserSmall_000.ogg', file: 'laserSmall_000.ogg' },
  { id: 'thunder', group: 'game', zip: 'kenney_sci-fi-sounds.zip', sourcePath: 'Audio/lowFrequency_explosion_001.ogg', file: 'lowFrequency_explosion_001.ogg' },
  { id: 'reload', group: 'game', zip: 'kenney_rpg-audio.zip', sourcePath: 'Audio/beltHandle1.ogg', file: 'beltHandle1.ogg' },
  { id: 'hit', group: 'game', zip: 'kenney_digital-audio.zip', sourcePath: 'Audio/highUp.ogg', file: 'highUp.ogg' },
  { id: 'hurt', group: 'game', zip: 'kenney_impact-sounds.zip', sourcePath: 'Audio/impactPunch_medium_000.ogg', file: 'impactPunch_medium_000.ogg' },
  { id: 'buy', group: 'game', zip: 'kenney_rpg-audio.zip', sourcePath: 'Audio/handleCoins2.ogg', file: 'handleCoins2.ogg' },
  { id: 'round', group: 'game', zip: 'kenney_digital-audio.zip', sourcePath: 'Audio/powerUp2.ogg', file: 'powerUp2.ogg' },
  { id: 'target', group: 'game', zip: 'kenney_impact-sounds.zip', sourcePath: 'Audio/impactBell_heavy_004.ogg', file: 'impactBell_heavy_004.ogg' },
];

const root = new URL('..', import.meta.url);
const outDir = new URL('web/audio/kenney/', root);
const zipDir = process.argv[2];
if (!zipDir) {
  console.error('Usage: node tools/build-kenney-audio.mjs <directory-of-kenney-zips>');
  process.exit(1);
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const found = new Map();
for (const name of await readdir(zipDir)) {
  if (!name.endsWith('.zip')) continue;
  const bytes = await readFile(join(zipDir, name));
  found.set(hash(bytes), join(zipDir, name));
}
const zipPath = new Map();
for (const pack of packs) {
  const path = found.get(pack.sha256);
  if (!path) throw new Error('Missing or mismatched ' + pack.zip + ' (sha256 ' + pack.sha256 + ')');
  zipPath.set(pack.zip, path);
}

function unzip(pack, member) {
  return execFileSync('unzip', ['-p', zipPath.get(pack), member], { maxBuffer: 8e6 });
}

await mkdir(outDir, { recursive: true });
const files = [];
for (const clip of clips) {
  const bytes = unzip(clip.zip, clip.sourcePath);
  if (bytes.length < 4 || bytes.subarray(0, 4).toString('ascii') !== 'OggS') throw new Error('Not an Ogg file: ' + clip.sourcePath);
  if (!/^[A-Za-z0-9._-]+$/.test(clip.file)) throw new Error('Unsafe clip name: ' + clip.file);
  await writeFile(new URL(clip.file, outDir), bytes);
  const pack = packs.find(item => item.zip === clip.zip);
  files.push({
    id: clip.id,
    group: clip.group,
    file: clip.file,
    bytes: bytes.length,
    sha256: hash(bytes),
    license: 'CC0-1.0',
    source: pack.zip,
    sourcePath: clip.sourcePath,
    sourceZipSha256: pack.sha256,
  });
}
const total = files.reduce((sum, file) => sum + file.bytes, 0);
if (total > 2e6) throw new Error('Kenney audio exceeds 2 MB: ' + total);

const manifest = {
  schema: 1,
  license: 'CC0-1.0',
  credit: 'Kenney (kenney.nl)',
  project: 'Illicit / cod.city',
  aliases: { melee: 'hurt' },
  sources: packs.map(pack => ({ zip: pack.zip, sha256: pack.sha256 })),
  files,
};
await writeFile(new URL('../kenney-audio.json', outDir), JSON.stringify(manifest, null, 2) + '\n');

const licenseParts = [
  'Kenney (kenney.nl)',
  'License: CC0-1.0',
  'Project: Illicit / cod.city',
  '',
  'The .ogg files in this directory are the Kenney clips cod.city plays.',
  'Each pack\'s original License.txt is copied below, unmodified.',
  '',
];
for (const pack of packs) {
  if (!files.some(file => file.source === pack.zip)) continue;
  const text = unzip(pack.zip, 'License.txt').toString('utf8').replaceAll('\r\n', '\n').replaceAll('\r', '\n').trimEnd();
  if (!/CC0|Creative Commons Zero/i.test(text)) throw new Error('Unexpected license in ' + pack.zip);
  licenseParts.push('======== ' + pack.zip + ' ========', text, '');
}
await writeFile(new URL('LICENSE-Kenney.txt', outDir), licenseParts.join('\n'));
console.log(JSON.stringify({ files: files.length, bytes: total, output: outDir.pathname }, null, 2));
