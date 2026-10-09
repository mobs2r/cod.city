import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { findWiiScripts } from './kino-dependencies.mjs';

// World at War (Wii, RVYE52) single-player GSC rawfiles from the retail
// zones: common, common_level_temp and every level zone (+ _temp/_load).
// Sources go to .runtime/waw-scripts/<zone>/<path> (local only); the index
// (names, sizes, hashes) goes to build/ai-waw-scripts.json.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/files/', root), out = new URL('.runtime/waw-scripts/', root);
const sha = b => createHash('sha256').update(b).digest('hex');
const zones = (await readdir(host)).filter(n => n.endsWith('.ff') && !/^(mp_|common_mp|code_post_gfx_mp|common_level_temp_mp|ui_mp)/.test(n)).sort();
const index = { schemaVersion: 1, status: 'original-waw-wii-scripts', zones: {} };
for (const file of zones) {
  const bytes = await readFile(new URL(file, host));
  let zone = null; for (let o = 8; o < 48 && !zone; o++) { try { zone = inflateSync(bytes.subarray(o)); } catch {} }
  if (!zone) { index.zones[file] = { error: 'no zlib payload' }; continue; }
  const scripts = findWiiScripts(zone), dir = new URL(file.replace(/\.ff$/, '') + '/', out);
  for (const s of scripts) { const target = new URL(s.name, dir); await mkdir(new URL('./', target), { recursive: true }); await writeFile(target, s.source); }
  index.zones[file] = { sha256: sha(bytes), scripts: scripts.map(s => ({ name: s.name, bytes: s.bytes, sha256: s.sha256 })) };
  console.log(file, scripts.length);
}
index.gameplayReady = false;
await writeFile(new URL('build/ai-waw-scripts.json', root), JSON.stringify(index) + '\n');
