// Reproducible, local-only code generation experiment. This does not boot CoD.
import { readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseRel } from './analyze-host-runtime.mjs';

export const RECOMPILER_REVISION = 'd6e2bfc1816c661ad90b04083f240b1bbbe3ccec';
export function inspectDol(bytes) {
  if (bytes.length < 0x100) throw new Error('Truncated DOL header');
  const sections = [];
  for (let i = 0; i < 18; i++) {
    const fileOffset = bytes.readUInt32BE(i * 4);
    const address = bytes.readUInt32BE(0x48 + i * 4);
    const size = bytes.readUInt32BE(0x90 + i * 4);
    if (!size) continue;
    if (fileOffset < 0x100 || fileOffset + size > bytes.length || address + size > 0x100000000)
      throw new Error(`Invalid DOL section ${i}`);
    if (sections.some(s => address < s.address + s.size && address + size > s.address))
      throw new Error('Overlapping DOL sections');
    sections.push({ index: i, executable: i < 7, fileOffset, address, size });
  }
  const entry = bytes.readUInt32BE(0xe0);
  if (!sections.some(s => s.executable && entry >= s.address && entry < s.address + s.size))
    throw new Error('Entry point is outside executable sections');
  return { entry, bssAddress: bytes.readUInt32BE(0xd8), bssSize: bytes.readUInt32BE(0xdc), sections };
}

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const python = process.argv[2];
  if (!python) throw new Error('Usage: node tools/recompile-host.mjs <python executable>');
  const tool = join(root, '.research/WiiRecomp');
  const rev = spawnSync('git', ['-C', tool, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (rev.status !== 0 || rev.stdout.trim() !== RECOMPILER_REVISION)
    throw new Error(`Expected WiiRecomp revision ${RECOMPILER_REVISION}; see BROWSER-RUNTIME.md`);
  const source = join(root, '.runtime/host/SC7E52/DATA');
  const bytes = await readFile(join(source, 'sys/main.dol'));
  const dol = inspectDol(bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  // Hash-specific outputs prevent reusing a function cache for another binary.
  const output = join(root, '.runtime/recomp', sha256);
  await mkdir(join(output, 'config'), { recursive: true });
  await copyFile(join(source, 'sys/main.dol'), join(output, 'main.dol'));
  const run = spawnSync(python, [join(tool, 'recompile_wii.py'), join(output, 'main.dol'),
    '--no-scaffold', '--config-dir', join(output, 'config'), '--out', join(output, 'generated')],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
  await writeFile(join(output, 'translation.log'), `${run.stdout ?? ''}\n${run.stderr ?? ''}`);
  if (run.error || run.status !== 0) throw run.error ?? new Error(run.stderr || 'Translation failed');
  const manifest = JSON.parse(await readFile(join(output, 'config/recompile_manifest.json'), 'utf8'));
  const statuses = {};
  for (const status of Object.values(manifest)) statuses[status] = (statuses[status] ?? 0) + 1;
  const modules = [];
  for (const file of ['wii_t5_revf_rel.rel', 'wii_t5mp_revf_rel.rel', 'wii_t5zombie_revf_rel.rel']) {
    const content = await readFile(join(source, 'files', file));
    const rel = parseRel(content);
    modules.push({ file, sha256: createHash('sha256').update(content).digest('hex'),
      moduleId: rel.moduleId, sections: rel.sections.length,
      executableBytes: rel.sections.filter(s => s.executable).reduce((n, s) => n + s.size, 0),
      relocationCount: rel.imports.reduce((n, item) => n + item.relocations.length, 0),
      translated: false, blocker: 'Upstream RSO loader does not implement this Nintendo REL header/relocation layout.' });
  }
  const report = { schemaVersion: 1, generatedAt: new Date().toISOString(),
    recompiler: { repository: 'https://github.com/Eggscantfly/WiiRecomp', revision: RECOMPILER_REVISION },
    input: { file: '.runtime/host/SC7E52/DATA/sys/main.dol', sha256, ...dol },
    output: output.slice(root.length).replaceAll('\\', '/'),
    candidateFunctions: Object.keys(manifest).length, translatorStatuses: statuses,
    partialFunctions: Object.entries(manifest).filter(([, status]) => status === 'PARTIAL').map(([address]) => `0x${address}`),
    modules, compiled: false, browserBootVerified: false, gameplayVerified: false,
    warning: 'COMPLETE is an upstream code-emission status, not semantic validation or game completeness.',
    blockers: ['Nintendo REL loader and relocation-aware discovery', 'Partial instruction translations and function-boundary validation',
      'Wii OS/IOS, disc I/O, GX rendering, audio, controller and scheduling runtime', 'WebAssembly toolchain and browser integration',
      'Actual host map boot and gameplay verification before cross-title content integration'] };
  await mkdir(join(root, 'build'), { recursive: true });
  await writeFile(join(root, 'build/recompilation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ candidateFunctions: report.candidateFunctions, statuses, output: report.output,
    browserBootVerified: false, untranslatedModules: modules.length }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
