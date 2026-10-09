import { WiiAddressSpace, loadDolImage, loadRelImage } from "./wii-memory.mjs";
import { loadSliceManifest, sha256Hex } from "./slice-loader.mjs";

async function verifiedBytes(entry, fetcher) {
  const response = await fetcher(entry.route);
  if (!response.ok) throw new Error(`${entry.id ?? entry.file} failed: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (await sha256Hex(bytes) !== entry.sha256) throw new Error(`${entry.id ?? entry.file} hash mismatch.`);
  return bytes;
}

export async function prepareKinoRecomp({ fetcher = fetch, manifest = null } = {}) {
  const slice = manifest ?? await loadSliceManifest(fetcher);
  const linked = slice.recompilation.fullBrowserModule;
  if (!linked?.generated) throw new Error("The complete Zombies WebAssembly module has not been built locally.");
  const factoryModule = await import(linked.module.route);
  const runtime = await factoryModule.default({ locateFile: (name) => name.endsWith(".wasm") ? linked.wasm.route : name });
  if (!runtime._codtendo_init()) throw new Error("The Kino recompilation chassis could not allocate Wii memory.");
  const [dolBytes, relBytes] = await Promise.all([
    verifiedBytes(slice.executableSources.mainDol, fetcher),
    verifiedBytes(slice.executableSources.zombiesRel, fetcher),
  ]);
  const memory = new WiiAddressSpace({
    memory: { get buffer() { return runtime.HEAPU8.buffer; } },
    mem1Bytes: runtime._codtendo_mem1_size(),
    mem2Bytes: runtime._codtendo_mem2_size(),
    mem1Offset: runtime._codtendo_mem1_pointer(),
    mem2Offset: runtime._codtendo_mem2_pointer(),
  });
  const dol = loadDolImage(memory, dolBytes);
  const zombies = loadRelImage(memory, relBytes, Number.parseInt(slice.executableSources.zombiesRel.fixedBase));
  if (zombies.relocationCount !== slice.executableSources.zombiesRel.relocationsApplied) throw new Error("Zombies relocation count differs from the recompilation manifest.");
  runtime._codtendo_set_pc(zombies.entryPoint);
  return {
    slice, runtime, memory, dol, zombies,
    step(blocks = 1) { return runtime._codtendo_step(blocks); },
    get pc() { return runtime._codtendo_get_pc() >>> 0; },
    get exception() { return runtime._codtendo_get_exception() >>> 0; },
    get performanceRegisterWrites() { return runtime._codtendo_get_performance_register_writes() >>> 0; },
    get mmioReads() { return runtime._codtendo_get_mmio_reads() >>> 0; },
    get mmioWrites() { return runtime._codtendo_get_mmio_writes() >>> 0; },
    get lastMmioRead() { return runtime._codtendo_get_last_mmio_read() >>> 0; },
    shutdown() { runtime._codtendo_shutdown(); },
  };
}
