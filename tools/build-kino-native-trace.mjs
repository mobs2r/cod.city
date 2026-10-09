import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WiiAddressSpace, loadDolImage, loadRelImage } from "../web/runtime/wii-memory.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const zig = join(root, ".runtime", "toolchain", "zig-x86_64-windows-0.17.0", "zig.exe");
const llvmAr = join(root, ".runtime", "toolchain", "emsdk", "upstream", "bin", "llvm-ar.exe");
const dolRoot = join(root, ".research", "DolRecomp", "src");
const output = join(root, ".runtime", "kino-trace");
const objects = join(output, "objects");

function run(command, args, { quiet = false } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit", windowsHide: true });
    let stderr = "";
    if (quiet) child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${basename(command)} exited ${code}: ${stderr.slice(-3000)}`)));
  });
}

async function sourceRecords(directory, module) {
  const records = [];
  for (const name of await readdir(directory)) {
    const match = name.match(/^chunk_(\d+)_(?:text\d+|rel\d+)_([0-9A-F]{8})\.c$/i);
    if (!match) continue;
    const path = join(directory, name);
    const source = await readFile(path, "utf8");
    const addresses = [...source.matchAll(/case 0x([0-9A-F]{8})u:/gi)].map((item) => Number.parseInt(item[1], 16));
    if (!addresses.length) throw new Error(`No dispatch cases in ${name}.`);
    records.push({ module, index: Number(match[1]), name, path, functionName: `func_${match[2].toUpperCase()}`, start: Math.min(...addresses), end: Math.max(...addresses) + 4 });
  }
  return records.sort((a, b) => a.start - b.start);
}

function patchedHeader(source) {
  const replacement = `DolRecompFunction codtendo_lookup_original(u32 address);\n\nstatic inline DolRecompFunction dolrecomp_find_original(u32 address) {\n    return codtendo_lookup_original(address);\n}\n\nstatic inline int dolrecomp_call_original`;
  const startMarker = "static inline DolRecompFunction dolrecomp_find_original(u32 address) {";
  const endMarker = "static inline int dolrecomp_call_original";
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error("Generated header dispatch function was not found.");
  return `${source.slice(0, start)}${replacement}${source.slice(end + endMarker.length)}`;
}

function dispatcherSource(records) {
  const declarations = records.map((entry) => `void ${entry.functionName}(CPUState* ctx);`).join("\n");
  const table = records.map((entry) => `    { 0x${entry.start.toString(16).toUpperCase()}u, 0x${entry.end.toString(16).toUpperCase()}u, ${entry.functionName}, 0 },`).join("\n");
  return `#include <stdio.h>\n#include "cpu/cpu.h"\n\ntypedef void (*DolRecompFunction)(CPUState*);\n${declarations}\n\ntypedef struct { u32 start; u32 end; DolRecompFunction function; unsigned long long hits; } TraceRange;\nstatic TraceRange ranges[] = {\n${table}\n};\nstatic const unsigned range_count = sizeof(ranges) / sizeof(ranges[0]);\nstatic u32 sequence[100000];\nstatic unsigned sequence_count = 0;\n\nDolRecompFunction codtendo_lookup_original(u32 address) {\n    if (sequence_count < sizeof(sequence) / sizeof(sequence[0])) sequence[sequence_count++] = address;\n    unsigned low = 0, high = range_count;\n    while (low < high) {\n        unsigned middle = low + (high - low) / 2;\n        TraceRange* range = &ranges[middle];\n        if (address < range->start) high = middle;\n        else if (address >= range->end) low = middle + 1;\n        else { range->hits++; return range->function; }\n    }\n    return NULL;\n}\n\nvoid codtendo_dump_trace(FILE* file) {\n    fprintf(file, "counts\\n");\n    for (unsigned i = 0; i < range_count; i++) {\n        if (ranges[i].hits) fprintf(file, "0x%08X,%llu\\n", ranges[i].start, ranges[i].hits);\n    }\n    fprintf(file, "sequence\\n");\n    for (unsigned i = 0; i < sequence_count; i++) fprintf(file, "%u,0x%08X\\n", i, sequence[i]);\n}\n`;
}

function chassisSource() {
  return `#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include "cpu/cpu.h"\n\ntypedef void (*DolRecompFunction)(CPUState*);\nDolRecompFunction codtendo_lookup_original(u32 address);\nvoid codtendo_dump_trace(FILE* file);\n\nint main(int argc, char** argv) {\n    if (argc < 3) { fprintf(stderr, "usage: kino-trace mem1.bin trace.csv\\n"); return 2; }\n    CPUState cpu;\n    memset(&cpu, 0, sizeof(cpu));\n    if (!cpu_init(&cpu)) return 3;\n    cpu_reset(&cpu);\n    FILE* memory = fopen(argv[1], "rb");\n    if (!memory) return 4;\n    size_t loaded = fread(cpu.ram, 1, cpu.ram_size, memory);\n    fclose(memory);\n    if (loaded != cpu.ram_size) return 5;\n    cpu.msr |= 0x00002000u;\n    cpu.gpr[1] = 0x817FF000u;\n    cpu.gpr[3] = 0;\n    cpu.gpr[4] = 0;\n    cpu.pc = 0x80ADD778u;\n    u32 missing = 0;\n    unsigned long long dispatches = 0;\n    const unsigned long long limit = 10000000ull;\n    while (dispatches < limit && !cpu.exception) {\n        DolRecompFunction function = codtendo_lookup_original(cpu.pc);\n        if (!function) { missing = cpu.pc; break; }\n        cpu.downcount = 0;\n        function(&cpu);\n        dispatches++;\n    }\n    FILE* trace = fopen(argv[2], "wb");\n    if (!trace) return 6;\n    codtendo_dump_trace(trace);\n    fclose(trace);\n    printf("{\\\"dispatches\\\":%llu,\\\"pc\\\":\\\"0x%08X\\\",\\\"missing\\\":\\\"0x%08X\\\",\\\"exception\\\":%u}\\n", dispatches, cpu.pc, missing, cpu.exception);\n    cpu_free(&cpu);\n    return 0;\n}\n`;
}

async function pool(items, workers, task) {
  let cursor = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await task(items[index], index);
    }
  }));
}

async function newer(outputPath, inputPath) {
  try { return (await stat(outputPath)).mtimeMs >= (await stat(inputPath)).mtimeMs; } catch { return false; }
}

export async function buildKinoNativeTrace() {
  await mkdir(objects, { recursive: true });
  const mainGenerated = join(root, ".runtime", "dolrecomp-slice", "main", "generated");
  const zombieGenerated = join(root, ".runtime", "dolrecomp-slice", "zombie", "generated");
  const mainHeader = join(mainGenerated, "generated.h");
  const zombieHeader = join(zombieGenerated, "generated.h");
  const [mainOriginal, zombieOriginal] = await Promise.all([readFile(mainHeader, "utf8"), readFile(zombieHeader, "utf8")]);
  const records = [
    ...await sourceRecords(join(mainGenerated, "chunks"), "main"),
    ...await sourceRecords(join(zombieGenerated, "chunks"), "zombies"),
  ].sort((a, b) => a.start - b.start);
  const dispatcher = join(output, "dispatcher.c");
  const chassis = join(root, "runtime", "recomp", "native_trace_chassis.c");
  await Promise.all([
    writeFile(dispatcher, dispatcherSource(records), "utf8"),
    writeFile(mainHeader, patchedHeader(mainOriginal), "utf8"),
    writeFile(zombieHeader, patchedHeader(zombieOriginal), "utf8"),
  ]);
  try {
    const sourceEntries = [
      ...records.map((record) => ({ source: record.path, key: `${record.module}-${record.index}` })),
      { source: join(dolRoot, "cpu", "cpu.c"), key: "cpu" },
      { source: dispatcher, key: "dispatcher" },
      { source: chassis, key: "chassis" },
    ];
    const objectPaths = sourceEntries.map((entry) => join(objects, `${entry.key}.o`));
    let rebuilt = 0;
    await pool(sourceEntries, Math.min(8, Number(process.env.NUMBER_OF_PROCESSORS) || 4), async (entry, index) => {
      if (!await newer(objectPaths[index], entry.source)) {
        await run(zig, ["cc", "-O1", "-fno-sanitize=all", `-I${dolRoot}`, "-c", entry.source, "-o", objectPaths[index]], { quiet: true });
        rebuilt++;
      }
      if ((index + 1) % 50 === 0) console.log(`native trace objects ${index + 1}/${sourceEntries.length}`);
    });
    const archiveResponse = join(output, "archive.rsp");
    await writeFile(archiveResponse, `${objectPaths.slice(0, records.length).map((path) => `"${path}"`).join("\n")}\n`, "utf8");
    const archive = join(output, "translated.lib");
    await run(llvmAr, ["rcs", archive, `@${archiveResponse}`]);
    const executable = join(output, "kino-trace.exe");
    await run(zig, ["cc", "-O1", objectPaths[records.length], objectPaths[records.length + 1], objectPaths[records.length + 2], archive, "-o", executable]);

    const space = new WiiAddressSpace();
    const host = join(root, ".runtime", "host", "SC7E52", "DATA");
    loadDolImage(space, await readFile(join(host, "sys", "main.dol")));
    loadRelImage(space, await readFile(join(host, "files", "wii_t5zombie_revf_rel.rel")), 0x80800000);
    const memoryImage = join(output, "mem1.bin");
    await writeFile(memoryImage, space.bytes.subarray(0, 24 * 1024 * 1024));
    console.log(`Native trace built: ${records.length} translated chunks, ${rebuilt} objects rebuilt.`);
    return { executable, memoryImage, trace: join(output, "trace.csv") };
  } finally {
    await Promise.all([writeFile(mainHeader, mainOriginal, "utf8"), writeFile(zombieHeader, zombieOriginal, "utf8")]);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildKinoNativeTrace();
  await run(result.executable, [result.memoryImage, result.trace]);
}
