import { WiiAddressSpace, loadDolImage, loadRelImage } from "./wii-memory.mjs";
import { loadSliceManifest, sha256Hex } from "./slice-loader.mjs";

async function verifiedBytes(entry, fetcher) {
  const response = await fetcher(entry.route);
  if (!response.ok) throw new Error(`${entry.id ?? entry.file} failed: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (await sha256Hex(bytes) !== entry.sha256) throw new Error(`${entry.id ?? entry.file} hash mismatch.`);
  return bytes;
}

function hex(value) {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export async function bootKinoSubset({ fetcher = fetch, manifest = null, stepLimit = 10000 } = {}) {
  const slice = manifest ?? await loadSliceManifest(fetcher);
  const started = performance.now();
  const factory = (await import("/api/slice/files/kino-subset-module")).default;
  const runtime = await factory({ locateFile: (name) => name.endsWith(".wasm") ? "/api/slice/files/kino-subset-wasm" : name });
  const instantiated = performance.now();
  if (!runtime._codtendo_init()) throw new Error("The Kino recompilation slice could not allocate Wii memory.");
  try {
    const [dolBytes, relBytes] = await Promise.all([
      verifiedBytes(slice.executableSources.mainDol, fetcher),
      verifiedBytes(slice.executableSources.zombiesRel, fetcher),
    ]);
    const memory = new WiiAddressSpace({
      memory: runtime.wasmMemory,
      mem1Bytes: runtime._codtendo_mem1_size(),
      mem2Bytes: runtime._codtendo_mem2_size(),
      mem1Offset: runtime._codtendo_mem1_pointer(),
      mem2Offset: runtime._codtendo_mem2_pointer(),
    });
    const dol = loadDolImage(memory, dolBytes);
    const zombies = loadRelImage(memory, relBytes, Number.parseInt(slice.executableSources.zombiesRel.fixedBase));
    runtime._codtendo_set_pc(zombies.entryPoint);
    const executing = performance.now();
    let status = 1;
    while (status === 1 && runtime._codtendo_get_dispatch_count() < stepLimit) status = runtime._codtendo_step();
    const finished = performance.now();
    const pc = runtime._codtendo_get_pc() >>> 0;
    const missing = runtime._codtendo_get_missing_address() >>> 0;
    return {
      status: status === 0 && pc === 0 && missing === 0 ? "entry-returned" : status === 0 ? "missing-region" : status === -1 ? "guest-exception" : "step-limit",
      dispatches: runtime._codtendo_get_dispatch_count() >>> 0,
      pc: hex(pc),
      exception: runtime._codtendo_get_exception() >>> 0,
      mmioReads: runtime._codtendo_get_mmio_reads() >>> 0,
      mmioWrites: runtime._codtendo_get_mmio_writes() >>> 0,
      relocationsApplied: zombies.relocationCount,
      dolSections: dol.sections.length,
      relSections: zombies.sections.length,
      instantiateMilliseconds: Math.round((instantiated - started) * 100) / 100,
      executeMilliseconds: Math.round((finished - executing) * 100) / 100,
    };
  } finally {
    runtime._codtendo_shutdown();
  }
}
