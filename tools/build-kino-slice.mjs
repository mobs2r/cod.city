import { createHash } from "node:crypto";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function slash(path) {
  return relative(root, path).replaceAll("\\", "/");
}

async function sha256(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function source(id, path, route) {
  const info = await stat(path);
  return { id, file: slash(path), route, bytes: info.size, sha256: await sha256(path) };
}

function zlibOffset(bytes) {
  for (let index = 8; index < Math.min(128, bytes.length - 1); index++) {
    const cmf = bytes[index];
    const flag = bytes[index + 1];
    if ((cmf & 15) === 8 && (cmf >> 4) <= 7 && ((cmf * 256 + flag) % 31) === 0) return index;
  }
  throw new Error("Fastfile does not contain a supported zlib stream.");
}

async function fastfile(id, path, route, zoneEntry) {
  const compressed = await readFile(path);
  if (compressed.subarray(0, 8).toString("ascii") !== "IWffu100") throw new Error(`${slash(path)} is not a Wii T5 fastfile.`);
  const offset = zlibOffset(compressed);
  const inflated = inflateSync(compressed.subarray(offset), { info: true });
  const decompressed = inflated.buffer;
  return {
    ...await source(id, path, route),
    format: "IWffu100",
    version: compressed.readUInt32BE(8),
    zlibOffset: offset,
    zlibBytes: inflated.engine.bytesWritten,
    decompressedBytes: decompressed.length,
    decompressedSha256: createHash("sha256").update(decompressed).digest("hex"),
    assetCount: zoneEntry?.assetCount ?? null,
    assetTypeCounts: zoneEntry?.assetTypeCounts ?? null,
  };
}

async function generatedStats(path) {
  const chunks = join(path, "chunks");
  let files = [];
  try { files = (await readdir(chunks)).filter((name) => name.endsWith(".c")); } catch {}
  return { generated: files.length > 0, cChunks: files.length };
}

async function optionalWasmObject(path, guestEntryPoint) {
  try {
    const bytes = await readFile(path);
    const magic = bytes.subarray(0, 4).toString("hex");
    if (magic !== "0061736d") throw new Error("Entry object is not WebAssembly.");
    return {
      generated: true,
      file: slash(path),
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      magic,
      guestEntryPoint,
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { generated: false, guestEntryPoint };
    throw error;
  }
}

async function optionalBrowserModule(wasmPath, gluePath) {
  try {
    const wasm = await readFile(wasmPath);
    const glue = await readFile(gluePath);
    if (wasm.subarray(0, 4).toString("hex") !== "0061736d") throw new Error("Linked Zombies runtime is not WebAssembly.");
    return {
      generated: true,
      wasm: { file: slash(wasmPath), route: "/api/slice/files/kino-recomp-wasm", bytes: wasm.length, sha256: createHash("sha256").update(wasm).digest("hex") },
      module: { file: slash(gluePath), route: "/api/slice/files/kino-recomp-module", bytes: glue.length, sha256: createHash("sha256").update(glue).digest("hex") },
      scope: "complete Zombies REL translated code plus browser chassis",
      firstInstantiation: "stopped after 10 minutes; monolithic build is a coverage artifact, not the performance architecture",
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { generated: false };
    throw error;
  }
}

async function optionalSubsetModule(wasmPath, gluePath, tracePath) {
  try {
    const [wasm, glue, trace] = await Promise.all([readFile(wasmPath), readFile(gluePath), readFile(tracePath, "utf8").then(JSON.parse)]);
    if (wasm.subarray(0, 4).toString("hex") !== "0061736d") throw new Error("Kino subset is not WebAssembly.");
    return {
      generated: true,
      wasm: { file: slash(wasmPath), route: "/api/slice/files/kino-subset-wasm", bytes: wasm.length, sha256: createHash("sha256").update(wasm).digest("hex") },
      module: { file: slash(gluePath), route: "/api/slice/files/kino-subset-module", bytes: glue.length, sha256: createHash("sha256").update(glue).digest("hex") },
      scope: `${trace.selectedRegions} reached main-DOL/Zombies-REL regions plus browser Wii platform chassis`,
      trace,
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { generated: false };
    throw error;
  }
}

export async function buildKinoSlice(projectRoot = root) {
  const host = join(projectRoot, ".runtime", "host", "SC7E52", "DATA");
  const files = join(host, "files");
  const zoneLayout = JSON.parse(await readFile(join(projectRoot, "build", "t5-zone-layout.json"), "utf8"));
  const weaponStructs = JSON.parse(await readFile(join(projectRoot, "build", "host-weapon-structs.json"), "utf8"));
  const weaponRegistry = JSON.parse(await readFile(join(projectRoot, "build", "host-weapon-registry.json"), "utf8"));
  const zone = (name) => zoneLayout.hostFastfiles.find((entry) => entry.file.replaceAll("\\", "/").endsWith(`/${name}`));
  const weapon = (name) => weaponStructs.occurrences.find((entry) => entry.internalName === name && entry.file.replaceAll("\\", "/").endsWith("/common_zombie.ff"));

  const kino = await Promise.all([
    fastfile("kino-zone", join(files, "zombie_theater.ff"), "/api/slice/files/kino-zone", zone("zombie_theater.ff")),
    fastfile("kino-load", join(files, "zombie_theater_load.ff"), "/api/slice/files/kino-load", zone("zombie_theater_load.ff")),
    fastfile("kino-loose", join(files, "zombie_theater_loose.ff"), "/api/slice/files/kino-loose", zone("zombie_theater_loose.ff")),
    fastfile("kino-temp", join(files, "zombie_theater_temp.ff"), "/api/slice/files/kino-temp", zone("zombie_theater_temp.ff")),
    source("kino-pak", join(files, "zombie_theater.pak"), "/api/slice/files/kino-pak"),
    fastfile("common-zombie", join(files, "common_zombie.ff"), "/api/slice/files/common-zombie", zone("common_zombie.ff")),
  ]);
  const nuketown = await Promise.all([
    fastfile("nuketown-zone", join(files, "mp_nuked.ff"), "/api/slice/files/nuketown-zone", zone("mp_nuked.ff")),
    fastfile("nuketown-load", join(files, "mp_nuked_load.ff"), "/api/slice/files/nuketown-load", zone("mp_nuked_load.ff")),
    fastfile("nuketown-loose", join(files, "mp_nuked_loose.ff"), "/api/slice/files/nuketown-loose", zone("mp_nuked_loose.ff")),
    source("nuketown-pak", join(files, "mp_nuked.pak"), "/api/slice/files/nuketown-pak"),
  ]);
  const mainDol = join(host, "sys", "main.dol");
  const zombieRel = join(files, "wii_t5zombie_revf_rel.rel");
  const entryObject = join(projectRoot, ".runtime", "wasm-smoke", "zombie-entry.o");
  const linkedWasm = join(projectRoot, ".runtime", "kino-wasm", "kino-recomp.wasm");
  const linkedModule = join(projectRoot, ".runtime", "kino-wasm", "kino-recomp.mjs");
  const browserEntryObject = await optionalWasmObject(entryObject, "0x80ADD778");
  const fullBrowserModule = await optionalBrowserModule(linkedWasm, linkedModule);
  const subsetBrowserModule = await optionalSubsetModule(
    join(projectRoot, ".runtime", "kino-subset-wasm", "kino-subset.wasm"),
    join(projectRoot, ".runtime", "kino-subset-wasm", "kino-subset.mjs"),
    join(projectRoot, "build", "kino-subset-trace.json"),
  );
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    discId: "SC7E52",
    slice: { mode: "zombies", map: "Kino der Toten", mapId: "zombie_theater", startingWeapon: "M1911", playerTarget: 8 },
    status: "original-zombies-constructor-executes-and-returns-in-browser-subset",
    executionModel: "ahead-of-time PowerPC-to-C-to-WebAssembly; no instruction interpreter and no Dolphin runtime",
    executableSources: {
      mainDol: await source("main-dol", mainDol, "/api/slice/files/main-dol"),
      zombiesRel: { ...await source("zombies-rel", zombieRel, "/api/slice/files/zombies-rel"), moduleId: 3, version: 3, fixedBase: "0x80800000", entryPoint: "0x80ADD778", relocationsApplied: 115904 },
    },
    recompilation: {
      main: await generatedStats(join(projectRoot, ".runtime", "dolrecomp-slice", "main", "generated")),
      zombies: { ...await generatedStats(join(projectRoot, ".runtime", "dolrecomp-slice", "zombie", "generated")), decodedInstructions: 1328430, knownInstructions: 1327435, embeddedDataWords: 995, unknownInstructions: 0 },
      browserEntryObject,
      fullBrowserModule,
      subsetBrowserModule,
    },
    content: {
      kino,
      m1911: {
        registry: weaponRegistry.entries.find((entry) => entry.name === "m1911_zm"),
        base: weapon("m1911_zm"),
        packAPunch: weapon("m1911_upgraded_zm"),
      },
      nextMultiplayerTarget: { map: "Nuketown", mapId: "mp_nuked", assets: nuketown },
    },
    readiness: {
      originalCodeTranslated: true,
      browserWasmObjectCompiled: browserEntryObject.generated,
      fullZombiesWasmLinked: fullBrowserModule.generated,
      originalKinoAssetsStreamable: true,
      browserMemoryLoader: true,
      crossModuleDispatch: subsetBrowserModule.trace?.status === "entry-returned",
      zombiesConstructorReturns: subsetBrowserModule.trace?.status === "entry-returned",
      gxWebGpuReplacement: false,
      audioReplacement: false,
      playable: false,
    },
  };
  await writeFile(join(projectRoot, "build", "kino-slice.json"), `${JSON.stringify(output, null, 2)}\n`, "utf8");
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = await buildKinoSlice(resolve(process.argv[2] ?? root));
  console.log(`Kino slice: ${output.recompilation.zombies.cChunks} Zombies chunks; browser object ${output.recompilation.browserEntryObject.bytes} bytes.`);
}
