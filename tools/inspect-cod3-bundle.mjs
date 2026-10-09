import { readFile } from 'node:fs/promises';
import { readCod3BundleDirectory } from '../web/runtime/cod3-bundle.mjs';
if (!process.argv[2]) throw new Error('Usage: node tools/inspect-cod3-bundle.mjs path/to/mission.cod');
const directory = readCod3BundleDirectory(await readFile(process.argv[2]));
console.log(JSON.stringify({ ...directory, sections: directory.sections.map(s => ({ name: s.name, chunks: s.chunks.length, files: s.files.length, examples: s.files.slice(0, 3).map(f => f.name) })) }, null, 2));
