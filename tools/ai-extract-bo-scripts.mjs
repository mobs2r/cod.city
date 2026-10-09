import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { findWiiScripts } from './kino-dependencies.mjs';

// Black Ops (Wii, SC7E52) single-player GSC rawfiles from the retail zones: common,
// common_level_temp and every SP level zone (+ _temp/_loose). Same as ai-extract-waw-scripts.mjs.
// Sources go to .runtime/bo-scripts/<zone>/<path> (local only); index -> build/ai-bo-scripts.json.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/files/', root), out = new URL('.runtime/bo-scripts/', root);
const sha = b => createHash('sha256').update(b).digest('hex');
const zones = (await readdir(host)).filter(n => n.endsWith('.ff') && !/^(mp_|zombie|common_mp|common_zombie|code_post_gfx_(mp|zombie)|common_level_temp_(mp|zombie)|common_ingame|ui|frontend|dev|ffotd|so_narrative|mychanges|patch|en_)/.test(n) && !/_load\.ff$/.test(n)).sort();
const index = { schemaVersion: 1, status: 'original-bo-wii-sp-scripts', zones: {} };
const deadline = Date.now() + 170000;
for (const file of zones) {
  if (Date.now() > deadline) { index.zones[file] = { skipped: 'time cap' }; continue; }
  const bytes = await readFile(new URL(file, host));
  let zone = null; for (let o = 8; o < 48 && !zone; o++) { try { zone = inflateSync(bytes.subarray(o)); } catch {} }
  if (!zone) { index.zones[file] = { error: 'no zlib payload' }; continue; }
  const scripts = findWiiScripts(zone), dir = new URL(file.replace(/\.ff$/, '') + '/', out);
  for (const s of scripts) { const target = new URL(s.name, dir); await mkdir(new URL('./', target), { recursive: true }); await writeFile(target, s.source); }
  index.zones[file] = { sha256: sha(bytes), scripts: scripts.map(s => ({ name: s.name, bytes: s.bytes, sha256: s.sha256 })) };
  console.log(file, scripts.length);
}
index.gameplayReady = false;
await writeFile(new URL('build/ai-bo-scripts.json', root), JSON.stringify(index) + '\n');
