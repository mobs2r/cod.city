import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WiiAddressSpace, loadDolImage, loadRelImage } from "../web/runtime/wii-memory.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function chunkFor(records, address) {
  let low = 0;
  let high = records.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const record = records[middle];
    if (address < record.start) high = middle - 1;
    else if (middle + 1 < records.length && address >= records[middle + 1].start) low = middle + 1;
    else return record;
  }
  return null;
}

export async function analyzeKinoReachability(projectRoot = root) {
  const host = join(projectRoot, ".runtime", "host", "SC7E52", "DATA");
  const space = new WiiAddressSpace();
  loadDolImage(space, await readFile(join(host, "sys", "main.dol")));
  const rel = loadRelImage(space, await readFile(join(host, "files", "wii_t5zombie_revf_rel.rel")), 0x80800000);
  const constructorSection = rel.sections[2];
  const constructors = [];
  const constructorView = new DataView(space.memory.buffer, space.offset(constructorSection.address, constructorSection.size), constructorSection.size);
  for (let offset = 0; offset + 4 <= constructorSection.size; offset += 4) {
    const address = constructorView.getUint32(offset, false);
    if (!address) break;
    constructors.push(address);
  }

  const directory = join(projectRoot, ".runtime", "dolrecomp-slice", "zombie-fine", "generated", "chunks");
  const records = [];
  for (const name of await readdir(directory)) {
    const match = name.match(/^chunk_(\d+)_rel1_([0-9A-F]{8})\.c$/i);
    if (!match) continue;
    const path = join(directory, name);
    records.push({ index: Number(match[1]), start: Number.parseInt(match[2], 16), name, path, bytes: (await stat(path)).size });
  }
  records.sort((a, b) => a.start - b.start);
  const selected = new Map();
  for (const address of constructors) {
    const chunk = chunkFor(records, address);
    if (!chunk) throw new Error(`Constructor 0x${address.toString(16)} is outside translated Zombies code.`);
    selected.set(chunk.index, chunk);
  }
  const seedCount = selected.size;
  const externalTargets = new Set();
  let rounds = 0;
  let changed = true;
  while (changed) {
    changed = false;
    rounds++;
    for (const chunk of [...selected.values()]) {
      const source = await readFile(chunk.path, "utf8");
      for (const match of source.matchAll(/\/\/ [0-9A-F]+: (?:b|bl)\s+0x([0-9A-F]+)/g)) {
        const address = Number.parseInt(match[1], 16);
        const target = chunkFor(records, address);
        if (!target) externalTargets.add(address);
        else if (!selected.has(target.index)) {
          selected.set(target.index, target);
          changed = true;
        }
      }
    }
  }
  const selectedRecords = [...selected.values()].sort((a, b) => a.index - b.index);
  const selectedBytes = selectedRecords.reduce((sum, chunk) => sum + chunk.bytes, 0);
  const totalBytes = records.reduce((sum, chunk) => sum + chunk.bytes, 0);
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    slice: "Kino der Toten / M1911",
    partition: { instructions: 128, guestBytes: 512, totalChunks: records.length, translatedSourceBytes: totalBytes },
    constructors: { tableAddress: `0x${constructorSection.address.toString(16)}`, count: constructors.length, seedChunks: seedCount },
    staticDirectClosure: {
      rounds,
      chunks: selectedRecords.length,
      percentOfZombiesModule: Number((selectedRecords.length / records.length * 100).toFixed(2)),
      translatedSourceBytes: selectedBytes,
      chunkIndices: selectedRecords.map((chunk) => chunk.index),
      externalMainDolTargets: [...externalTargets].sort((a, b) => a - b).map((address) => `0x${address.toString(16)}`),
    },
    interpretation: "This is a conservative static closure over every direct branch in each selected 512-byte partition. Indirect calls require runtime tracing. It is not a playable-percent metric.",
    performanceDecision: "Use lazy AOT partitions for cold initialization and bundle only profiled hot ranges; do not ship the 73 MB monolithic diagnostic module.",
  };
  await writeFile(join(projectRoot, "build", "kino-reachability.json"), `${JSON.stringify(output, null, 2)}\n`, "utf8");
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await analyzeKinoReachability(resolve(process.argv[2] ?? root));
  console.log(`Kino static closure: ${result.staticDirectClosure.chunks}/${result.partition.totalChunks} fine chunks (${result.staticDirectClosure.percentOfZombiesModule}%).`);
}
