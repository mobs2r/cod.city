import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RELOCATION_TYPES = {
  0: "R_PPC_NONE", 1: "R_PPC_ADDR32", 2: "R_PPC_ADDR24", 3: "R_PPC_ADDR16",
  4: "R_PPC_ADDR16_LO", 5: "R_PPC_ADDR16_HI", 6: "R_PPC_ADDR16_HA",
  10: "R_PPC_REL24", 11: "R_PPC_REL14", 201: "R_DOLPHIN_NOP",
  202: "R_DOLPHIN_SECTION", 203: "R_DOLPHIN_END",
};

const ANCHOR_RULES = [
  ["player-limits", /^(?:com_maxclients|sv_maxclients|maxlocalplayers|maxLocalPlayers|party_max(?:local)?players(?:_[A-Za-z0-9_]+)?)$/],
  ["weapon-registry", /^(?:g_WeaponVariantDefPool|BG_GetNumWeapons|CG_RegisterWeapon|CG_SetupWeaponConfigString|giveweapon|getweaponindexfromname|GetWeaponName|SaveRegisteredWeapons)$/i],
  ["coop-state", /^(?:CodeCallback_PlayerRevive|remote_revive|startrevive|stoprevive|reviveplayer|needsRevive|score\.revives|g_revive)$/i],
  ["mode-routing", /^(?:g_gametype|legacy_zombiemode)$/i],
];

function ensureRange(buffer, offset, bytes, label) {
  if (!Number.isInteger(offset) || offset < 0 || offset + bytes > buffer.length) {
    throw new Error(`${label} is outside the REL (${offset} + ${bytes} > ${buffer.length}).`);
  }
}

function u32(buffer, offset) { ensureRange(buffer, offset, 4, "u32"); return buffer.readUInt32BE(offset); }
function u16(buffer, offset) { ensureRange(buffer, offset, 2, "u16"); return buffer.readUInt16BE(offset); }
function hex(value, width = 8) { return `0x${value.toString(16).padStart(width, "0")}`; }

export function parseRel(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 0x4c) throw new Error("Not a complete Nintendo REL header.");
  const moduleId = u32(buffer, 0x00);
  const sectionCount = u32(buffer, 0x0c);
  const sectionTableOffset = u32(buffer, 0x10);
  const version = u32(buffer, 0x1c);
  const relocationTableOffset = u32(buffer, 0x24);
  const importTableOffset = u32(buffer, 0x28);
  const importTableSize = u32(buffer, 0x2c);
  if (sectionCount === 0 || sectionCount > 128) throw new Error(`Implausible REL section count: ${sectionCount}.`);
  ensureRange(buffer, sectionTableOffset, sectionCount * 8, "section table");
  ensureRange(buffer, importTableOffset, importTableSize, "import table");

  const sections = Array.from({ length: sectionCount }, (_, index) => {
    const rawOffset = u32(buffer, sectionTableOffset + index * 8);
    const fileOffset = rawOffset & 0xfffffffc;
    const size = u32(buffer, sectionTableOffset + index * 8 + 4);
    if (fileOffset && size) ensureRange(buffer, fileOffset, size, `section ${index}`);
    return { index, fileOffset, size, executable: Boolean(rawOffset & 1), bss: fileOffset === 0 && size > 0 };
  });

  const imports = [];
  for (let offset = importTableOffset; offset < importTableOffset + importTableSize; offset += 8) {
    const importedModuleId = u32(buffer, offset);
    const streamOffset = u32(buffer, offset + 4);
    ensureRange(buffer, streamOffset, 8, `relocation stream for module ${importedModuleId}`);
    const relocations = [];
    let sourceSection = null;
    let sourceOffset = 0;
    let ended = false;
    for (let cursor = streamOffset, records = 0; cursor + 8 <= buffer.length && records < 1_000_000; cursor += 8, records++) {
      const skip = u16(buffer, cursor);
      const type = buffer[cursor + 2];
      const targetSection = buffer[cursor + 3];
      const addend = u32(buffer, cursor + 4);
      if (type === 202) {
        sourceSection = targetSection;
        sourceOffset = 0;
      } else {
        sourceOffset += skip;
      }
      if (type === 203) { ended = true; break; }
      if (type === 201 || type === 202) continue;
      const source = sourceSection === null ? null : sections[sourceSection];
      relocations.push({
        type,
        typeName: RELOCATION_TYPES[type] ?? `R_PPC_${type}`,
        sourceSection,
        sourceOffset,
        sourceFileOffset: source?.fileOffset ? source.fileOffset + sourceOffset : null,
        targetSection,
        addend,
      });
    }
    if (!ended) throw new Error(`Unterminated relocation stream for module ${importedModuleId}.`);
    imports.push({ moduleId: importedModuleId, streamOffset, relocations });
  }

  return {
    moduleId, version, sectionTableOffset, relocationTableOffset, importTableOffset, importTableSize,
    bssSize: u32(buffer, 0x20), alignment: u32(buffer, 0x40), bssAlignment: u32(buffer, 0x44),
    sections, imports,
  };
}

export function extractAsciiStrings(buffer, sections, minimumLength = 4) {
  const strings = [];
  for (const section of sections) {
    if (!section.fileOffset || !section.size) continue;
    const end = section.fileOffset + section.size;
    let cursor = section.fileOffset;
    while (cursor < end) {
      const start = cursor;
      while (cursor < end && buffer[cursor] >= 0x20 && buffer[cursor] <= 0x7e) cursor++;
      if (cursor - start >= minimumLength && (cursor === end || buffer[cursor] === 0)) {
        strings.push({
          value: buffer.toString("ascii", start, cursor), section: section.index,
          sectionOffset: start - section.fileOffset, fileOffset: start,
        });
      }
      cursor = Math.max(cursor + 1, start + 1);
    }
  }
  return strings;
}

function sourceBytes(buffer, fileOffset) {
  if (fileOffset === null || fileOffset < 0 || fileOffset >= buffer.length) return null;
  const start = Math.max(0, fileOffset - 8);
  const end = Math.min(buffer.length, fileOffset + 12);
  return { start, hex: buffer.subarray(start, end).toString("hex") };
}

export function analyzeRel(buffer, fileName = "module.rel") {
  const parsed = parseRel(buffer);
  const strings = extractAsciiStrings(buffer, parsed.sections);
  const selfRelocations = parsed.imports.find((entry) => entry.moduleId === parsed.moduleId)?.relocations ?? [];
  const references = new Map();
  for (const relocation of selfRelocations) {
    const key = `${relocation.targetSection}:${relocation.addend}`;
    if (!references.has(key)) references.set(key, []);
    references.get(key).push({
      type: relocation.typeName,
      section: relocation.sourceSection,
      sectionOffset: relocation.sourceOffset,
      fileOffset: relocation.sourceFileOffset,
      bytes: sourceBytes(buffer, relocation.sourceFileOffset),
    });
  }
  const anchors = strings.flatMap((entry) => {
    const rule = ANCHOR_RULES.find(([, pattern]) => pattern.test(entry.value));
    if (!rule) return [];
    return [{
      category: rule[0], name: entry.value, section: entry.section,
      sectionOffset: entry.sectionOffset, fileOffset: entry.fileOffset,
      references: references.get(`${entry.section}:${entry.sectionOffset}`) ?? [],
    }];
  });
  const categories = Object.fromEntries(ANCHOR_RULES.map(([name]) => [name, anchors.filter((anchor) => anchor.category === name).length]));
  return {
    file: fileName,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    moduleId: parsed.moduleId,
    version: parsed.version,
    bssBytes: parsed.bssSize,
    alignment: parsed.alignment,
    sections: parsed.sections,
    imports: parsed.imports.map((entry) => ({ moduleId: entry.moduleId, relocationCount: entry.relocations.length })),
    asciiStringCount: strings.length,
    anchorCount: anchors.length,
    categories,
    anchors,
  };
}

async function main() {
  const projectRoot = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const hostFiles = join(projectRoot, ".runtime", "host", "SC7E52", "DATA", "files");
  const moduleNames = ["wii_t5_revf_rel.rel", "wii_t5mp_revf_rel.rel", "wii_t5zombie_revf_rel.rel"];
  const modules = [];
  for (const moduleName of moduleNames) {
    const modulePath = join(hostFiles, moduleName);
    modules.push(analyzeRel(await readFile(modulePath), basename(modulePath)));
  }
  const categoryTotals = Object.fromEntries(ANCHOR_RULES.map(([category]) => [category, modules.reduce((sum, module) => sum + module.categories[category], 0)]));
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    hostDiscId: "SC7E52",
    safety: "analysis-only-no-bytes-modified",
    moduleCount: modules.length,
    anchorCount: modules.reduce((sum, module) => sum + module.anchorCount, 0),
    relocationReferenceCount: modules.reduce((sum, module) => sum + module.anchors.reduce((count, anchor) => count + anchor.references.length, 0), 0),
    categories: categoryTotals,
    modules,
  };
  const outputPath = join(projectRoot, "build", "host-runtime-map.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

  const unifiedPath = join(projectRoot, "build", "unified.json");
  const unified = JSON.parse(await readFile(unifiedPath, "utf8"));
  unified.stage = "native-hook-mapping";
  unified.nativePatch = {
    status: "anchors-mapped-patches-not-applied",
    moduleCount: output.moduleCount,
    anchorCount: output.anchorCount,
    relocationReferenceCount: output.relocationReferenceCount,
    categories: output.categories,
    moduleHashesLocked: true,
  };
  await writeFile(unifiedPath, `${JSON.stringify(unified, null, 2)}\n`, "utf8");
  console.log(`Mapped ${output.anchorCount} native anchors across ${output.moduleCount} Wii REL modules.`);
  console.log(`Recorded ${output.relocationReferenceCount} direct relocation references; no executable bytes were modified.`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();
