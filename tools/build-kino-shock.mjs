import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';

// Original shellshock definitions (shock/*.shock rawfiles in the Zombies boot
// zone): `bg_shock_<key> "<value>"` lines. Numbers and short strings only.
// Output: build/kino-shock.json, used by world.player.shellshock (Kino).
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/files/', root);
export function parseShockFiles(zone) {
  const text = zone.toString('latin1'), shocks = {};
  for (const m of text.matchAll(/shock\/([a-z0-9_]+)\.shock\0/g)) {
    const start = m.index + m[0].length, end = text.indexOf('\0', start), body = text.slice(start, end < 0 ? start + 4096 : end), values = {};
    for (const kv of body.matchAll(/bg_shock_([A-Za-z]+)\s+"([^"\n\r]*)"/g)) { const n = Number(kv[2]); values[kv[1]] = kv[2] !== '' && Number.isFinite(n) ? n : kv[2]; }
    if (Object.keys(values).length) shocks[m[1]] = values;
  }
  return shocks;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bytes = await readFile(new URL('code_post_gfx_zombie.ff', host)), zone = inflateSync(bytes.subarray(parseFastfileEnvelope(bytes).zlibOffset));
  const shocks = parseShockFiles(zone);
  if (!shocks.explosion || shocks.explosion.screenType !== 'blurred') throw new Error('Original explosion shock was not found.');
  await writeFile(new URL('build/kino-shock.json', root), JSON.stringify({ schemaVersion: 1, status: 'original-shellshock-definitions', source: 'code_post_gfx_zombie.ff shock/*.shock', shocks, gameplayReady: false }, null, 1) + '\n');
  console.log(JSON.stringify(Object.fromEntries(Object.entries(shocks).map(([k, v]) => [k, `${v.screenType ?? '-'} blend ${v.screenBlurBlendTime ?? '-'} fade ${v.screenBlurBlendFadeTime ?? '-'} move ${v.movement ?? '-'}`]))));
}
