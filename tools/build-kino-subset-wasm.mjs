import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pythonDir = "C:\\Users\\mobs2\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python";
const python = join(pythonDir, "python.exe");
const emcc = join(root, ".runtime", "toolchain", "emsdk", "upstream", "emscripten", "emcc.py");
const dolRoot = join(root, ".research", "DolRecomp", "src");
const SPECS = {
  database: {
    main: ["dolrecomp-slice", "main", "generated"], rel: ["dolrecomp-slice", "zombie", "generated"],
    output: "database-subset-wasm", trace: "database-execution-trace.json", growth: "database-subset-growth.json",
    entry: "0x808D14F4", r2: "0x802459C0", r13: "0x80244680",
    // Asset loading and native world-collision bring-up share the original RAM.
    extraAddresses: ["0x808DDBF8", "0x808C516C", "0x808CA6D0", "0x808CB5E0", "0x80004350", "0x8005DE50", "0x80BC7514", "0x808D5D1C", "0x80A9E988", "0x800C5F80", "0x808DA004", "0x80A9AEAC", "0x800B4AD0", "0x80A8B0B4", "0x800AA890", "0x800A9410", "0x80BD24D0", "0x80B627B0", "0x80B5AF48", "0x80B5D134", "0x8005D434", "0x80064258", "0x8006D310"],
  },
  animation: {
    main: ["dolrecomp-slice", "main", "generated"], rel: ["dolrecomp-slice", "zombie", "generated"],
    output: "animation-subset-wasm", trace: "animation-execution-trace.json", growth: "animation-subset-growth.json",
    entry: "0x80AB45E8", r2: "0x802459C0", r13: "0x80244680",
    extraAddresses: ["0x80AB8308", "0x8005DE50", "0x8005DE9C", "0x800AA890", "0x800A9410", "0x80AAA6E0", "0x80AAACF8", "0x80AAB534"],
  },
  movement: {
    main: ["dolrecomp-slice", "main", "generated"], rel: ["dolrecomp-slice", "zombie", "generated"],
    output: "movement-subset-wasm", trace: "movement-execution-trace.json", growth: "movement-subset-growth.json",
    entry: "0x80816A64", r2: "0x802459C0", r13: "0x80244680",
  },
  kino: {
    main: ["dolrecomp-slice", "main", "generated"], rel: ["dolrecomp-slice", "zombie", "generated"],
    output: "kino-subset-wasm", trace: "kino-execution-trace.json", growth: "kino-subset-growth.json",
    entry: "0x80ADD778", r2: "0x802459C0", r13: "0x80244680",
  },
  multiplayer: {
    main: ["dolrecomp-slice", "main", "generated"], rel: ["dolrecomp-slice", "multiplayer", "generated"],
    output: "nuketown-subset-wasm", trace: "nuketown-execution-trace.json", growth: "nuketown-subset-growth.json",
    entry: "0x80B3DB38", r2: "0x802459C0", r13: "0x80244680",
  },
  survival: {
    main: ["dolrecomp-slice", "mw3-main", "generated"], rel: ["dolrecomp-slice", "survival", "generated"],
    output: "underground-subset-wasm", trace: "underground-execution-trace.json", growth: "underground-subset-growth.json",
    entry: "0x80AE0170", r2: "0x80241D00", r13: "0x802409C0",
  },
};
// Player startup is an isolated development probe. Do not make the verified
// browser DB worker download every unconnected static-constructor region.
SPECS.player = { ...SPECS.database, output: 'player-subset-wasm', growth: 'player-subset-growth.json', entry: '0x80820D4C' };

function run(command, args, { quiet = false } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, PATH: `${pythonDir};${process.env.PATH}` },
      stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
      windowsHide: true,
    });
    let stderr = "";
    if (quiet) child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${basename(command)} exited ${code}: ${stderr.slice(-4000)}`)));
  });
}

async function sourceRecords(directory, module) {
  const records = [];
  for (const name of await readdir(join(directory, "chunks"))) {
    const match = name.match(/^chunk_(\d+)_(?:text\d+|rel\d+)_([0-9A-F]{8})\.c$/i);
    if (!match) continue;
    const path = join(directory, "chunks", name);
    const source = await readFile(path, "utf8");
    const addresses = [...source.matchAll(/case 0x([0-9A-F]{8})u:/gi)].map((item) => Number.parseInt(item[1], 16));
    if (!addresses.length) throw new Error(`No dispatch cases in ${name}.`);
    records.push({
      module,
      index: Number(match[1]),
      name,
      path,
      functionName: `func_${match[2].toUpperCase()}`,
      start: Math.min(...addresses),
      end: Math.max(...addresses) + 4,
    });
  }
  return records.sort((a, b) => a.start - b.start);
}

function findRecord(records, address) {
  return records.find((record) => address >= record.start && address < record.end);
}

function patchedHeader(source) {
  const startMarker = "static inline DolRecompFunction dolrecomp_find_original(u32 address) {";
  const endMarker = "static inline int dolrecomp_call_original";
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error("Generated header dispatch function was not found.");
  const replacement = "DolRecompFunction codtendo_lookup_original(u32 address);\n\nstatic inline DolRecompFunction dolrecomp_find_original(u32 address) {\n    return codtendo_lookup_original(address);\n}\n\nstatic inline int dolrecomp_call_original";
  return `${source.slice(0, start)}${replacement}${source.slice(end + endMarker.length)}`;
}

function dispatcherSource(records) {
  const declarations = records.map((entry) => `void ${entry.functionName}(CPUState* ctx);`).join("\n");
  const table = records.map((entry) => `    { 0x${entry.start.toString(16).toUpperCase()}u, 0x${entry.end.toString(16).toUpperCase()}u, ${entry.functionName} },`).join("\n");
  return `#include <stddef.h>\n#include "cpu/cpu.h"\n\ntypedef void (*DolRecompFunction)(CPUState*);\n${declarations}\n\ntypedef struct { u32 start; u32 end; DolRecompFunction function; } RecompRange;\nstatic const RecompRange ranges[] = {\n${table}\n};\nstatic const unsigned range_count = sizeof(ranges) / sizeof(ranges[0]);\n\nDolRecompFunction codtendo_lookup_original(u32 address) {\n    unsigned low = 0, high = range_count;\n    while (low < high) {\n        unsigned middle = low + (high - low) / 2;\n        const RecompRange* range = &ranges[middle];\n        if (address < range->start) high = middle;\n        else if (address >= range->end) low = middle + 1;\n        else return range->function;\n    }\n    return NULL;\n}\n`;
}

async function newer(outputPath, inputPath) {
  try { return (await stat(outputPath)).mtimeMs >= (await stat(inputPath)).mtimeMs; } catch { return false; }
}

// spec: one of SPECS, or a caller-supplied spec (e.g. the multiplayer DB
// subset, tools/build-mp-database.mjs) with its own boundaries/componentEntries.
async function linkSubsetWasm(id, spec) {
  if (!spec) throw new Error(`Unknown recompilation slice ${id}.`);
  const output = join(root, ".runtime", spec.output);
  const objects = join(output, "objects");
  await mkdir(objects, { recursive: true });
  const mainGenerated = join(root, ".runtime", ...spec.main);
  const relGenerated = join(root, ".runtime", ...spec.rel);
  const [mainRecords, relRecords, trace, growth] = await Promise.all([
    sourceRecords(mainGenerated, "main"),
    sourceRecords(relGenerated, id),
    readFile(join(root, "build", spec.trace), "utf8").then(JSON.parse).catch(() => ({ sequence: [spec.entry], dispatches: 0 })),
    readFile(join(root, "build", spec.growth), "utf8").then(JSON.parse).catch(() => ({ addresses: [] })),
  ]);
  const allRecords = [...mainRecords, ...relRecords].sort((a, b) => a.start - b.start);
  const selected = [];
  const dependencyGrowth = id === 'player' ? JSON.parse(await readFile(join(root, 'build/database-subset-growth.json'), 'utf8')).addresses : [];
  const componentEntries = spec.componentEntries ? [...spec.componentEntries] : ['database', 'player'].includes(id) ? ['0x80A1CB5C', '0x80A209FC', '0x80838BA4', '0x808370A8', '0x8083908C', '0x800CDAD0', '0x808DC700'] : [];
  if (id === 'player') componentEntries.push('0x80820D4C');
  for (const text of [...trace.sequence, ...growth.addresses, ...dependencyGrowth, ...(spec.extraAddresses ?? []), ...componentEntries]) {
    const address = Number.parseInt(text);
    const record = findRecord(allRecords, address);
    if (!record) throw new Error(`Trace address ${text} has no translated region.`);
    if (!selected.some((entry) => entry.path === record.path)) selected.push(record);
  }
  selected.sort((a, b) => a.start - b.start);

  const mainHeader = join(mainGenerated, "generated.h");
  const relHeader = join(relGenerated, "generated.h");
  const [mainOriginal, relOriginal] = await Promise.all([readFile(mainHeader, "utf8"), readFile(relHeader, "utf8")]);
  const dispatcher = join(output, "dispatcher.c");
  const chassis = join(root, "runtime", "recomp", "subset_chassis.c");
  await Promise.all([
    writeFile(dispatcher, dispatcherSource(selected), "utf8"),
    writeFile(mainHeader, patchedHeader(mainOriginal), "utf8"),
    writeFile(relHeader, patchedHeader(relOriginal), "utf8"),
  ]);

  try {
    const translatedSources = selected.map(record => record.path);
    if (['database', 'player'].includes(id) || spec.dbInput) {
      // Keep generated retail sources pristine. Copied chunks contain narrow
      // host file/DVD platform guards, including same-chunk native calls.
      const boundaries = [
        [Number(spec.dbInput ?? 0x808C516C), 'codtendo_db_input_boundary(ctx)'],
        // DVD platform boundaries in this title's main.dol (Black Ops defaults;
        // another title passes its mapped addresses in spec.dvdBoundaries).
        ...(spec.dvdBoundaries ?? [0x800C9B40, 0x800C96B0, 0x800C97A0, 0x800CDAD0]).map(a => [Number(a), `codtendo_dvd_boundary(ctx, 0x${Number(a).toString(16).toUpperCase()}u)`]),
      ];
      for (const record of selected) {
        const guards = boundaries.filter(([address]) => findRecord(selected, address) === record);
        if (!guards.length) continue;
        let patched = (await readFile(record.path, 'utf8')).replace('#include "../generated.h"', `#include "${(record.module === 'main' ? mainHeader : relHeader).replaceAll('\\', '/')}"\nextern int codtendo_db_input_boundary(CPUState*);\nextern int codtendo_dvd_boundary(CPUState*, u32);`);
        for (const [address, expression] of guards) {
          const name = address.toString(16).toUpperCase(), label = new RegExp(`label_${name}:\\r?\\n`);
          if (!label.test(patched)) throw new Error(`Retail platform boundary ${name} is missing.`);
          patched = patched.replace(label, `label_${name}:\n    if (${expression}) return;\n`);
        }
        const path = join(output, record.name);
        if (await readFile(path, 'utf8').catch(() => null) !== patched) await writeFile(path, patched);
        translatedSources[selected.indexOf(record)] = path;
      }
    }
    const sources = [...translatedSources, dispatcher, chassis, join(dolRoot, "cpu", "cpu.c")];
    const platformHeaders = [join(root, "runtime", "recomp", "wii_platform_bus.h"), join(root, "runtime", "recomp", "wii_platform_cpu.h")];
    // spec.defines: title-specific chassis constants (e.g. another main.dol's
    // DVD boundaries) as NAME=value; Black Ops subsets use the chassis defaults.
    const common = [`-I${dolRoot}`, `-DCODTENDO_R2=${spec.r2}u`, `-DCODTENDO_R13=${spec.r13}u`, ...(spec.defines ?? []).map(d => `-D${d}`), "-O1", "-fno-exceptions", "-ffunction-sections", "-fdata-sections"];
    // Stable names avoid recompiling every later region when a reachability
    // probe adds an earlier one. Reuse matching old numbered cache entries.
    const cached = await readdir(objects);
    const objectPaths = sources.map(source => join(objects, `${basename(source, ".c")}.o`));
    for (let index = 0; index < sources.length; index++) {
      if (!await newer(objectPaths[index], sources[index])) {
        const old = cached.find(name => /^\d{3}-/.test(name) && name.endsWith(`-${basename(sources[index], '.c')}.o`));
        if (old && await newer(join(objects, old), sources[index])) await copyFile(join(objects, old), objectPaths[index]);
      }
      const chassisDependencyChanged = sources[index] === chassis && (await Promise.all(platformHeaders.map((path) => newer(objectPaths[index], path)))).includes(false);
      if (!await newer(objectPaths[index], sources[index]) || chassisDependencyChanged) {
        await run(python, [emcc, sources[index], ...common, "-c", "-o", objectPaths[index]], { quiet: true });
      }
    }
    const responseFile = join(output, "link-objects.rsp");
    await writeFile(responseFile, `${objectPaths.map((path) => `"${path}"`).join("\n")}\n`, "utf8");
    const module = join(output, `${id}-subset.mjs`);
    await run(python, [emcc, `@${responseFile}`,
      "-O1", "-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sENVIRONMENT=node,web,worker",
      "-sALLOW_MEMORY_GROWTH=1", "-sINITIAL_MEMORY=134217728", "-sMAXIMUM_MEMORY=536870912",
      "-sFILESYSTEM=0", "-sASSERTIONS=1",
      "-sEXPORTED_RUNTIME_METHODS=['HEAPU8','wasmMemory']",
      "-sEXPORTED_FUNCTIONS=['_codtendo_init','_codtendo_mem1_pointer','_codtendo_mem2_pointer','_codtendo_mem1_size','_codtendo_mem2_size','_codtendo_set_pc','_codtendo_set_gpr','_codtendo_set_fpr','_codtendo_set_lr','_codtendo_get_pc','_codtendo_get_exception','_codtendo_get_srr0','_codtendo_get_program_exception','_codtendo_get_dispatch_count','_codtendo_get_missing_address','_codtendo_get_last_dispatch_address','_codtendo_get_performance_register_writes','_codtendo_get_mmio_reads','_codtendo_get_mmio_writes','_codtendo_get_last_mmio_read','_codtendo_step','_codtendo_shutdown']",
      "-o", module,
    ]);
    const wasm = join(output, `${id}-subset.wasm`);
    const manifest = {
      schemaVersion: 1,
      traceDispatches: trace.dispatches,
      selectedRegions: selected.map(({ module: sourceModule, start, end, name }) => ({ sourceModule, start: `0x${start.toString(16).toUpperCase()}`, end: `0x${end.toString(16).toUpperCase()}`, name })),
      wasmBytes: (await stat(wasm)).size,
    };
    await writeFile(join(output, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    console.log(`${id} trace subset linked: ${selected.length} regions, ${manifest.wasmBytes} bytes.`);
    return { module, wasm, manifest };
  } finally {
    await Promise.all([writeFile(mainHeader, mainOriginal, "utf8"), writeFile(relHeader, relOriginal, "utf8")]);
  }
}

// Every link of a verified subset, from the CLI or any importing script,
// re-runs its verifier so the browser manifest never lags the WASM.
// A loader outside this file names its verifier in spec.verifier (its own
// status file); it may defer only inside its grow loop, which must finish
// with a verified build. The Kino subsets never defer.
export async function buildSubsetWasm(id = "kino", spec = SPECS[id]) {
  const result = await linkSubsetWasm(id, spec);
  const verifier = VERIFIERS[id] ?? spec.verifier;
  if (verifier && !(spec.deferVerify === true && !["database", "movement"].includes(id))) runVerifier(id, verifier);
  return result;
}

// Subsets the browser loads through a verified manifest, and their verifiers.
// database-mp may defer only inside tools/build-mp-database.mjs's grow loop,
// which always finishes with a verified build; the Kino subsets never defer.
export const VERIFIERS = Object.freeze({
  database: "tools/verify-native-database.mjs",
  movement: "tools/verify-native-database.mjs",
  "database-mp": "tools/verify-native-mp.mjs",
});
export const VERIFIED_SUBSETS = Object.freeze(Object.keys(VERIFIERS));
export function runVerifier(id, verifier = VERIFIERS[id]) {
  console.log(`${id} subset rebuilt; re-running ${verifier} so its manifest hashes match.`);
  const verified = spawnSync(process.execPath, [verifier], { cwd: root, stdio: "inherit", windowsHide: true });
  if (verified.status !== 0) throw new Error(`Native verification failed after rebuilding the ${id} subset.`);
}

export function buildKinoSubsetWasm() { return buildSubsetWasm("kino"); }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSubsetWasm(process.argv[2] ?? "kino"); // verified subsets re-verify inside
}
