import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

export const T5_ASSET_TYPES = [
  "XMODELPIECES", "PHYSPRESET", "PHYSCONSTRAINTS", "DESTRUCTIBLEDEF", "XANIMPARTS", "XMODEL",
  "MATERIAL", "TECHNIQUE_SET", "IMAGE", "SOUND", "SOUND_PATCH", "CLIPMAP", "CLIPMAP_PVS",
  "COMWORLD", "GAMEWORLD_SP", "GAMEWORLD_MP", "MAP_ENTS", "GFXWORLD", "LIGHT_DEF", "UI_MAP",
  "FONT", "MENULIST", "MENU", "LOCALIZE_ENTRY", "WEAPON", "WEAPONDEF", "WEAPON_VARIANT",
  // Wii's retail asset-name table inserts camo-set tables here. Do not use the PC enum.
  "CAMOSETTABLE", "SNDDRIVER_GLOBALS", "FX", "IMPACT_FX", "AITYPE", "MPTYPE", "MPBODY", "MPHEAD", "CHARACTER",
  "XMODELALIAS", "RAWFILE", "STRINGTABLE", "PACK_INDEX", "XGLOBALS", "DDL", "GLASSES",
];

function u32(buffer, offset, label) {
  if (!Buffer.isBuffer(buffer) || offset < 0 || offset + 4 > buffer.length) throw new Error(`${label} is outside the zone.`);
  return buffer.readUInt32BE(offset);
}

function readCString(buffer, offset) {
  const end = buffer.indexOf(0, offset);
  if (end < 0) throw new Error(`Unterminated script string at 0x${offset.toString(16)}.`);
  return { value: buffer.toString("ascii", offset, end), next: end + 1 };
}

export function parseT5WiiZone(buffer, file = "zone") {
  if (!Buffer.isBuffer(buffer) || buffer.length < 56) throw new Error("Zone is too small for a Wii T5 header.");
  const memorySize = u32(buffer, 0, "memory size");
  const externalSize = u32(buffer, 4, "external size");
  const blockSizes = Array.from({ length: 8 }, (_, index) => u32(buffer, 8 + index * 4, `block ${index}`));
  const listOffset = 40;
  const scriptStringCount = u32(buffer, listOffset, "script string count");
  const scriptStringsPointer = u32(buffer, listOffset + 4, "script string pointer");
  const assetCount = u32(buffer, listOffset + 8, "asset count");
  const assetsPointer = u32(buffer, listOffset + 12, "asset pointer");
  if (scriptStringCount > 100_000 || assetCount > 100_000) throw new Error("Implausible Wii T5 asset-list counts.");
  if (![0, 0xffffffff].includes(scriptStringsPointer) || ![0, 0xffffffff].includes(assetsPointer)) {
    throw new Error("Unsupported Wii T5 zone pointer encoding in the asset-list header.");
  }

  const pointerTableOffset = listOffset + 16;
  const pointerTableBytes = scriptStringCount * 4;
  if (pointerTableOffset + pointerTableBytes > buffer.length) throw new Error("Script-string pointer table is truncated.");
  let cursor = pointerTableOffset + pointerTableBytes;
  const scriptStrings = [];
  for (let index = 0; index < scriptStringCount; index++) {
    const pointer = u32(buffer, pointerTableOffset + index * 4, `script string pointer ${index}`);
    if (pointer === 0) {
      scriptStrings.push(null);
    } else if (pointer === 0xffffffff) {
      const string = readCString(buffer, cursor);
      scriptStrings.push(string.value);
      cursor = string.next;
    } else {
      throw new Error(`Unsupported script-string pointer 0x${pointer.toString(16)} at index ${index}.`);
    }
  }

  const assetArrayOffset = cursor;
  const assetArrayBytes = assetCount * 8;
  if (assetArrayOffset + assetArrayBytes > buffer.length) throw new Error("Asset directory is truncated.");
  const assets = [];
  const counts = {};
  for (let index = 0; index < assetCount; index++) {
    const offset = assetArrayOffset + index * 8;
    const type = u32(buffer, offset, `asset type ${index}`);
    const pointer = u32(buffer, offset + 4, `asset pointer ${index}`);
    if (type >= T5_ASSET_TYPES.length) throw new Error(`Unknown T5 asset type ${type} at directory index ${index}.`);
    const typeName = T5_ASSET_TYPES[type];
    counts[typeName] = (counts[typeName] ?? 0) + 1;
    assets.push({ index, type, typeName, pointer, directoryOffset: offset });
  }

  return {
    file, endianness: "big", platform: "wii", blockCount: 8,
    memorySize, externalSize, blockSizes, listOffset,
    scriptStringCount, scriptStringsPointer, pointerTableOffset,
    assetCount, assetsPointer, assetArrayOffset, assetDataOffset: assetArrayOffset + assetArrayBytes,
    assetTypeCounts: counts,
    assets,
    weaponAssetEntries: assets.filter((asset) => asset.typeName === "WEAPON"),
    scriptStrings,
  };
}

function findZlibOffset(buffer) {
  for (let index = 8; index < Math.min(128, buffer.length - 1); index++) {
    const cmf = buffer[index];
    const flag = buffer[index + 1];
    if ((cmf & 0x0f) === 8 && (cmf >> 4) <= 7 && ((cmf * 256 + flag) % 31) === 0) return index;
  }
  return -1;
}

async function listFastfiles(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await listFastfiles(path));
    else if (entry.name.toLowerCase().endsWith(".ff")) output.push(path);
  }
  return output;
}

async function main() {
  const projectRoot = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const inputs = [
    { mode: "multiplayer", path: join(projectRoot, ".runtime", "analysis", "SC7E52", "zones", "common_mp.ff.zone") },
    { mode: "zombies", path: join(projectRoot, ".runtime", "analysis", "SC7E52", "zones", "common_zombie.ff.zone") },
  ];
  const zones = [];
  for (const input of inputs) {
    const parsed = parseT5WiiZone(await readFile(input.path), input.path.slice(projectRoot.length + 1));
    zones.push({
      mode: input.mode,
      file: parsed.file,
      endianness: parsed.endianness,
      blockCount: parsed.blockCount,
      memorySize: parsed.memorySize,
      externalSize: parsed.externalSize,
      blockSizes: parsed.blockSizes,
      scriptStringCount: parsed.scriptStringCount,
      assetCount: parsed.assetCount,
      assetArrayOffset: parsed.assetArrayOffset,
      assetDataOffset: parsed.assetDataOffset,
      assetTypeCounts: parsed.assetTypeCounts,
      weaponAssetCount: parsed.weaponAssetEntries.length,
      weaponDirectoryEntries: parsed.weaponAssetEntries,
    });
  }
  const hostFilesRoot = join(projectRoot, ".runtime", "host", "SC7E52", "DATA", "files");
  const fastfiles = [];
  for (const path of (await listFastfiles(hostFilesRoot)).sort()) {
    const compressed = await readFile(path);
    const zlibOffset = findZlibOffset(compressed);
    if (zlibOffset < 0) throw new Error(`No zlib stream found in ${path}.`);
    const parsed = parseT5WiiZone(inflateSync(compressed.subarray(zlibOffset)), relative(projectRoot, path));
    fastfiles.push({
      file: parsed.file,
      assetCount: parsed.assetCount,
      scriptStringCount: parsed.scriptStringCount,
      weaponAssetCount: parsed.weaponAssetEntries.length,
      firstWeaponDirectoryIndex: parsed.weaponAssetEntries[0]?.index ?? null,
      lastWeaponDirectoryIndex: parsed.weaponAssetEntries.at(-1)?.index ?? null,
      assetTypeCounts: parsed.assetTypeCounts,
    });
  }
  const multiplayerRegistry = fastfiles.find((entry) => entry.file.replaceAll("\\", "/").endsWith("/code_post_gfx_mp.ff"));
  const zombieCommon = fastfiles.find((entry) => entry.file.replaceAll("\\", "/").endsWith("/common_zombie.ff"));
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    format: "T5 Wii big-endian zone",
    status: "asset-directory-parsed-asset-bodies-pending",
    zones,
    hostFastfiles: fastfiles,
    totals: {
      assets: zones.reduce((sum, zone) => sum + zone.assetCount, 0),
      weaponAssetEntries: zones.reduce((sum, zone) => sum + zone.weaponAssetCount, 0),
      scriptStrings: zones.reduce((sum, zone) => sum + zone.scriptStringCount, 0),
      hostFastfilesParsed: fastfiles.length,
      hostFastfilesWithWeapons: fastfiles.filter((entry) => entry.weaponAssetCount > 0).length,
      hostWeaponDirectoryEntries: fastfiles.reduce((sum, entry) => sum + entry.weaponAssetCount, 0),
      multiplayerRegistryWeaponEntries: multiplayerRegistry?.weaponAssetCount ?? 0,
      zombieCommonWeaponEntries: zombieCommon?.weaponAssetCount ?? 0,
    },
  };
  const outputPath = join(projectRoot, "build", "t5-zone-layout.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

  const unifiedPath = join(projectRoot, "build", "unified.json");
  const unified = JSON.parse(await readFile(unifiedPath, "utf8"));
  unified.armory.status = output.status;
  unified.armory.hostWeaponAssetEntries = output.totals.weaponAssetEntries;
  unified.armory.hostAssetDirectoryEntries = output.totals.assets;
  unified.armory.hostFastfilesParsed = output.totals.hostFastfilesParsed;
  unified.armory.hostFastfilesWithWeapons = output.totals.hostFastfilesWithWeapons;
  unified.armory.hostWeaponDirectoryEntries = output.totals.hostWeaponDirectoryEntries;
  unified.armory.multiplayerRegistryWeaponEntries = output.totals.multiplayerRegistryWeaponEntries;
  unified.armory.zombieCommonWeaponEntries = output.totals.zombieCommonWeaponEntries;
  unified.armory.t5ZoneLayout = "big-endian-8-block";
  await writeFile(unifiedPath, `${JSON.stringify(unified, null, 2)}\n`, "utf8");
  console.log(`Parsed all ${output.totals.hostFastfilesParsed} host fastfile directories; ${output.totals.hostFastfilesWithWeapons} contain weapon assets.`);
  console.log(`Core MP registry: ${output.totals.multiplayerRegistryWeaponEntries} weapon entries; common Zombies: ${output.totals.zombieCommonWeaponEntries}.`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();
