import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pythonDir = "C:\\Users\\mobs2\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python";
const python = join(pythonDir, "python.exe");
const emcc = join(root, ".runtime", "toolchain", "emsdk", "upstream", "emscripten", "emcc.py");
const generated = join(root, ".runtime", "dolrecomp-slice", "zombie", "generated");
const chunks = join(generated, "chunks");
const output = join(root, ".runtime", "kino-wasm");
const objectDir = join(output, "objects-nolto");

function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? root,
      env: { ...process.env, PATH: `${pythonDir};${process.env.PATH}` },
      stdio: options.quiet ? ["ignore", "pipe", "pipe"] : "inherit",
      windowsHide: true,
    });
    let stderr = "";
    if (options.quiet) child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${basename(command)} exited ${code}: ${stderr.slice(-2000)}`)));
  });
}

async function newer(outputPath, inputPath) {
  try { return (await stat(outputPath)).mtimeMs >= (await stat(inputPath)).mtimeMs; } catch { return false; }
}

async function compile(source, object, common) {
  const platformHeaders = [join(root, "runtime", "recomp", "wii_platform_bus.h"), join(root, "runtime", "recomp", "wii_platform_cpu.h")];
  const chassis = source === join(root, "runtime", "recomp", "browser_chassis.c");
  const headersCurrent = !chassis || !(await Promise.all(platformHeaders.map((path) => newer(object, path)))).includes(false);
  if (await newer(object, source) && headersCurrent) return false;
  await run(python, [emcc, source, ...common, "-c", "-o", object], { quiet: true });
  return true;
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

export async function buildKinoWasm() {
  await mkdir(objectDir, { recursive: true });
  const chunkSources = (await readdir(chunks)).filter((name) => name.endsWith(".c")).sort().map((name) => join(chunks, name));
  if (chunkSources.length !== 325) throw new Error(`Expected 325 translated Zombies chunks, found ${chunkSources.length}.`);
  const sources = [
    ...chunkSources,
    join(root, "runtime", "recomp", "zombie_bridge.c"),
    join(root, "runtime", "recomp", "browser_chassis.c"),
    join(root, ".research", "DolRecomp", "src", "cpu", "cpu.c"),
  ];
  const common = [
    `-I${join(root, ".research", "DolRecomp", "src")}`,
    `-I${generated}`,
    "-O1", "-fno-exceptions", "-ffunction-sections", "-fdata-sections",
  ];
  const objects = sources.map((source, index) => join(objectDir, `${String(index).padStart(3, "0")}-${basename(source, ".c")}.o`));
  let compiled = 0;
  await pool(sources, Math.min(8, Number(process.env.NUMBER_OF_PROCESSORS) || 4), async (source, index) => {
    if (await compile(source, objects[index], common)) compiled++;
    if ((index + 1) % 25 === 0) console.log(`compiled ${index + 1}/${sources.length}`);
  });
  const outputModule = join(output, "kino-recomp.mjs");
  const responseFile = join(output, "link-objects.rsp");
  await writeFile(responseFile, `${objects.map((path) => `"${path}"`).join("\n")}\n`, "utf8");
  await run(python, [emcc, `@${responseFile}`,
    "-O1", "-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sENVIRONMENT=web",
    "-sALLOW_MEMORY_GROWTH=1", "-sINITIAL_MEMORY=134217728", "-sMAXIMUM_MEMORY=536870912",
    "-sFILESYSTEM=0", "-sASSERTIONS=1",
    "-sEXPORTED_RUNTIME_METHODS=['HEAPU8','wasmMemory']",
    "-sEXPORTED_FUNCTIONS=['_codtendo_init','_codtendo_mem1_pointer','_codtendo_mem2_pointer','_codtendo_mem1_size','_codtendo_mem2_size','_codtendo_set_pc','_codtendo_get_pc','_codtendo_get_exception','_codtendo_get_performance_register_writes','_codtendo_get_mmio_reads','_codtendo_get_mmio_writes','_codtendo_get_last_mmio_read','_codtendo_step','_codtendo_shutdown']",
    "-o", outputModule,
  ]);
  const wasm = join(output, "kino-recomp.wasm");
  console.log(`Kino Zombies module linked: ${wasm} (${(await stat(wasm)).size} bytes; ${compiled} objects rebuilt).`);
  return { module: outputModule, wasm };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildKinoWasm();
