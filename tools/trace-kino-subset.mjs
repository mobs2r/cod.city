import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL, fileURLToPath } from "node:url";
import { buildSubsetWasm } from "./build-kino-subset-wasm.mjs";
import { WiiAddressSpace, loadDolImage, loadRelImage } from "../web/runtime/wii-memory.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SPECS = {
  kino: { disc: "SC7E52", rel: "wii_t5zombie_revf_rel.rel", report: "kino-subset-trace.json", growth: "kino-subset-growth.json", target: "zombies-rel-constructor" },
  multiplayer: { disc: "SC7E52", rel: "wii_t5mp_revf_rel.rel", report: "nuketown-subset-trace.json", growth: "nuketown-subset-growth.json", target: "multiplayer-rel-constructor" },
  survival: { disc: "SM8E52", rel: "iw5so_revf_rel.rel", report: "underground-subset-trace.json", growth: "underground-subset-growth.json", target: "special-ops-rel-constructor" },
};

function hex(value) {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export async function traceKinoSubset({ stepLimit = 100000, entry = "zombies" } = {}) {
  return traceSliceSubset("kino", { stepLimit, entry: entry === "main" ? "main" : "rel" });
}

export async function traceSliceSubset(id, { stepLimit = 100000, entry = "rel" } = {}) {
  const spec = SPECS[id];
  if (!spec) throw new Error(`Unknown recompilation slice ${id}.`);
  const built = await buildSubsetWasm(id);
  const instantiateStarted = performance.now();
  const factory = (await import(`${pathToFileURL(built.module).href}?v=${Date.now()}`)).default;
  const runtime = await factory({ locateFile: (name) => name.endsWith(".wasm") ? built.wasm : join(dirname(built.module), name) });
  const instantiateMilliseconds = performance.now() - instantiateStarted;
  if (!runtime._codtendo_init()) throw new Error("The subset runtime could not allocate Wii memory.");

  const memory = new WiiAddressSpace({
    memory: { get buffer() { return runtime.HEAPU8.buffer; } },
    mem1Bytes: runtime._codtendo_mem1_size(),
    mem2Bytes: runtime._codtendo_mem2_size(),
    mem1Offset: runtime._codtendo_mem1_pointer(),
    mem2Offset: runtime._codtendo_mem2_pointer(),
  });
  const host = join(root, ".runtime", "host", spec.disc, "DATA");
  const [dolBytes, relBytes] = await Promise.all([
    readFile(join(host, "sys", "main.dol")),
    readFile(join(host, "files", spec.rel)),
  ]);
  const dol = loadDolImage(memory, dolBytes);
  const zombies = loadRelImage(memory, relBytes, 0x80800000);
  const entryPoint = entry === "main" ? dol.entryPoint : zombies.entryPoint;
  runtime._codtendo_set_pc(entryPoint);

  const executeStarted = performance.now();
  let status = 1;
  while (status === 1 && runtime._codtendo_get_dispatch_count() < stepLimit) status = runtime._codtendo_step();
  const executeMilliseconds = performance.now() - executeStarted;
  const finalPc = runtime._codtendo_get_pc() >>> 0;
  const missingAddress = runtime._codtendo_get_missing_address() >>> 0;
  const srr0 = runtime._codtendo_get_srr0() >>> 0;
  let exceptionInstruction = null;
  if (srr0 >= 0x80000000 && srr0 < 0x81800000) {
    const bytes = memory.view(srr0, 4);
    exceptionInstruction = hex(new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false));
  }
  const report = {
    schemaVersion: 1,
    engine: "DolRecomp translated PowerPC C compiled to WebAssembly",
    emulation: false,
    target: entry === "main" ? "main-dol-entry" : spec.target,
    entryPoint: hex(entryPoint),
    status: status === 0 && finalPc === 0 && missingAddress === 0 ? "entry-returned" : status === 0 ? "missing-region" : status === -1 ? "guest-exception" : "step-limit",
    dispatches: runtime._codtendo_get_dispatch_count() >>> 0,
    pc: hex(finalPc),
    missingAddress: hex(missingAddress),
    lastDispatchAddress: hex(runtime._codtendo_get_last_dispatch_address()),
    exception: runtime._codtendo_get_exception() >>> 0,
    programException: runtime._codtendo_get_program_exception() >>> 0,
    srr0: hex(srr0),
    exceptionInstruction,
    performanceRegisterWrites: runtime._codtendo_get_performance_register_writes() >>> 0,
    mmioReads: runtime._codtendo_get_mmio_reads() >>> 0,
    mmioWrites: runtime._codtendo_get_mmio_writes() >>> 0,
    lastMmioRead: hex(runtime._codtendo_get_last_mmio_read()),
    selectedRegions: built.manifest.selectedRegions.length,
    wasmBytes: built.manifest.wasmBytes,
    instantiateMilliseconds: Math.round(instantiateMilliseconds * 100) / 100,
    executeMilliseconds: Math.round(executeMilliseconds * 100) / 100,
    dolSections: dol.sections.length,
    relSections: zombies.sections.length,
    relocationsApplied: zombies.relocationCount,
  };
  runtime._codtendo_shutdown();
  await writeFile(join(root, "build", entry === "main" ? `${id}-main-trace.json` : spec.report), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  if (report.status === "missing-region" && report.missingAddress !== "0x00000000") {
    const growthPath = join(root, "build", spec.growth);
    const growth = await readFile(growthPath, "utf8").then(JSON.parse).catch(() => ({ schemaVersion: 1, addresses: [] }));
    if (!growth.addresses.includes(report.missingAddress)) growth.addresses.push(report.missingAddress);
    await writeFile(growthPath, `${JSON.stringify(growth, null, 2)}\n`, "utf8");
  }
  console.log(JSON.stringify(report));
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv.find((value) => Object.hasOwn(SPECS, value)) ?? "kino";
  await traceSliceSubset(id, { entry: process.argv.includes("--main") ? "main" : "rel" });
}
