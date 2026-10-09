import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Inspect the existing translated instruction comments without executing the
// game or exposing the enormous generated C scaffolding.
const root = fileURLToPath(new URL('../.runtime/dolrecomp-slice/', import.meta.url));
const [module, startText, endText] = process.argv.slice(2);
const start = Number(startText), end = Number(endText);
if (!['main', 'zombie', 'multiplayer', 'survival'].includes(module) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end || end - start > 0x10000) throw new Error('Usage: node tools/read-retail-disassembly.mjs zombie 0xSTART 0xEND (maximum 64 KiB).');
const directory = join(root, module, 'generated', 'chunks');
const instructions = new Map();
for (const file of await readdir(directory)) {
  const base = Number.parseInt(file.match(/_([0-9A-F]{8})\.c$/i)?.[1] ?? '', 16);
  if (!Number.isFinite(base) || base >= end || base + 0x4000 <= start) continue;
  const source = await readFile(join(directory, file), 'utf8');
  for (const match of source.matchAll(/^\s*\/\/ ([0-9A-F]{8}): (.+)$/gm)) {
    const address = Number.parseInt(match[1], 16);
    if (address >= start && address < end) instructions.set(address, `${match[1]}: ${match[2]}`);
  }
}
for (const [, instruction] of [...instructions].sort((a, b) => a[0] - b[0])) console.log(instruction);
