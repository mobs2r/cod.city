import { WiiAddressSpace, loadDolImage, loadRelImage } from "./wii-memory.mjs";
import { loadFastfile, sha256Hex } from "./slice-loader.mjs";

async function verifiedBytes(entry, fetcher) {
  let response;
  try {
    response = await fetcher(entry.route, { cache: "no-store" });
  } catch (error) {
    throw new Error(`${entry.id} network request failed: ${error.message}`);
  }
  if (!response.ok) throw new Error(`${entry.id} failed: HTTP ${response.status}`);
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new Error(`${entry.id} response could not be read: ${error.message}`);
  }
  if (await sha256Hex(bytes) !== entry.sha256) throw new Error(`${entry.id} hash mismatch.`);
  return bytes;
}

export async function loadPlayableSliceManifest(fetcher = fetch) {
  const response = await fetcher("/api/playable-slices", { cache: "no-store" });
  if (!response.ok) throw new Error(`Playable-slice manifest failed: HTTP ${response.status}`);
  return response.json();
}

function statusOf(runtimeStatus, pc, missing) {
  if (runtimeStatus === 0 && pc === 0 && missing === 0) return "entry-returned";
  if (runtimeStatus === 0) return "missing-region";
  if (runtimeStatus === -1) return "guest-exception";
  return "step-limit";
}

export async function bootPlayableSlice(id, { fetcher = fetch, manifest = null, stepLimit = 10000 } = {}) {
  const catalog = manifest ?? await loadPlayableSliceManifest(fetcher);
  const slice = catalog.slices.find((entry) => entry.id === id);
  if (!slice) throw new Error(`Unknown playable slice ${id}.`);
  const started = performance.now();
  const [factory, dolBytes, relBytes, loadedContent] = await Promise.all([
    import(`${slice.executable.module.route}?v=${encodeURIComponent(slice.executable.module.sha256.slice(0, 12))}`)
      .then((module) => module.default)
      .catch((error) => { throw new Error(`${slice.executable.module.id} import failed: ${error.message}`); }),
    verifiedBytes(slice.executable.dol, fetcher),
    verifiedBytes(slice.executable.rel, fetcher),
    slice.discId === 'SC7E52' ? loadFastfile(slice.content[0], fetcher) : verifiedBytes(slice.content[0], fetcher),
  ]);
  const content = loadedContent.zone ? { format: loadedContent.envelope.magic, decompressedBytes: loadedContent.bytes.length, assetCount: loadedContent.zone.assetCount, typeCounts: loadedContent.zone.typeCounts, directoryStatus: 'parsed' } : { assetCount: null, directoryStatus: 'MW3-body-decoder-pending' };
  const runtime = await factory({ locateFile: (name) => name.endsWith(".wasm") ? slice.executable.wasm.route : name });
  const instantiated = performance.now();
  if (!runtime._codtendo_init()) throw new Error(`${slice.map} could not allocate Wii memory.`);
  try {
    const memory = new WiiAddressSpace({
      memory: runtime.wasmMemory,
      mem1Bytes: runtime._codtendo_mem1_size(),
      mem2Bytes: runtime._codtendo_mem2_size(),
      mem1Offset: runtime._codtendo_mem1_pointer(),
      mem2Offset: runtime._codtendo_mem2_pointer(),
    });
    const dol = loadDolImage(memory, dolBytes);
    const rel = loadRelImage(memory, relBytes, Number.parseInt(slice.executable.rel.fixedBase));
    runtime._codtendo_set_pc(rel.entryPoint);
    const executing = performance.now();
    let runtimeStatus = 1;
    while (runtimeStatus === 1 && runtime._codtendo_get_dispatch_count() < stepLimit) runtimeStatus = runtime._codtendo_step();
    const finished = performance.now();
    const pc = runtime._codtendo_get_pc() >>> 0;
    const missing = runtime._codtendo_get_missing_address() >>> 0;
    const status = statusOf(runtimeStatus, pc, missing);
    if (status !== "entry-returned") throw new Error(`${slice.map} translated core stopped with ${status} at 0x${pc.toString(16).toUpperCase()}.`);
    return {
      slice, content, status,
      dispatches: runtime._codtendo_get_dispatch_count() >>> 0,
      relocationsApplied: rel.relocationCount,
      dolSections: dol.sections.length,
      relSections: rel.sections.length,
      instantiateMilliseconds: Math.round((instantiated - started) * 100) / 100,
      executeMilliseconds: Math.round((finished - executing) * 100) / 100,
    };
  } finally {
    runtime._codtendo_shutdown();
  }
}
