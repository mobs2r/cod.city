// Scan mounted retail zones for head xmodels. Writes
// .runtime/customization/heads.json only when a zone is present.
// Retail files are never downloaded and never committed.
import { readdir, readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { CREW, enumerateHeads } from '../web/game/head-models.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const ROOTS = [join(ROOT, '.runtime'), join(ROOT, '.runtime', 'host')];
const NAME = /(?:^|[^a-z0-9_])((?:c|char|charw)_[a-z0-9_]{2,40})(?![a-z0-9_])/g;

async function walk(dir, out) {
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, out);
    else if (/\.(?:ff|json|bin)$/i.test(entry.name)) out.push(path);
  }
}

function stringsFrom(buffer) {
  const text = buffer.toString('latin1');
  const names = new Set();
  for (const match of text.matchAll(NAME)) names.add(match[1].toLowerCase());
  return [...names];
}

const files = [];
for (const root of ROOTS) await walk(root, files);
const fastfiles = files.filter(path => path.endsWith('.ff'));
const assets = [];
for (const path of files) {
  let info;
  try { info = await stat(path); } catch { continue; }
  if (!info.isFile() || info.size > 256 * 1024 * 1024) continue;
  const buffer = await readFile(path);
  const zone = basename(path);
  for (const name of stringsFrom(buffer)) assets.push({ name, file: zone, game: /zombie|zom_/i.test(zone) ? 'zombies' : /waw|t4|mak|charw/i.test(zone) ? 'waw' : 'bo' });
}
const { heads, byGame, crew } = enumerateHeads(assets);
if (heads.length) {
  const dest = join(ROOT, '.runtime', 'customization');
  await mkdir(dest, { recursive: true });
  await writeFile(join(dest, 'heads.json'), JSON.stringify({ schema: 1, assets: heads.map(head => ({ name: head.id, file: head.file, game: head.game })) }, null, 2));
}
const report = {
  roots: ROOTS,
  filesScanned: files.length,
  fastfiles: fastfiles.map(path => basename(path)),
  byGame,
  heads: heads.map(head => ({ id: head.id, name: head.name, group: head.group, file: head.file })),
  crew: Object.fromEntries(CREW.map(member => [member.name, crew[member.id].map(head => `${head.id} (${head.file})`)])),
};
console.log(JSON.stringify(report, null, 2));
if (!fastfiles.length) console.log('No retail fastfiles are mounted. Takeo, Nikolai, Dempsey, and Richtofen were not found as xmodels.');
