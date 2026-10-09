import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import { parseT5WiiZone } from "./analyze-t5-zones.mjs";
import { extractPrintableStrings, findZlibOffset } from "./extract-host-weapon-registry.mjs";

export const WEAPON_VARIANT_DEF_SIZE = 228;

const POINTER_OFFSETS = [8, 12, 16, 20, 24, 64, 72, 140, 144, 148];
const INTEGER_TIME_OFFSETS = [36, 40, 44, 48, 52, 56, 60];
const FLOAT_OFFSETS = [80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 124, 128];
const FLAG_OFFSETS = [132, 133, 134, 135, 136];

function hex(value) {
  return `0x${value.toString(16).padStart(8, "0")}`;
}

function isSerializedPointer(value) {
  return value === 0 || value === 0xffffffff || value >= 0x80000000;
}

export function parseT5WeaponVariantDef(buffer, bodyOffset, internalName = null) {
  if (!Buffer.isBuffer(buffer) || bodyOffset < 0 || bodyOffset + WEAPON_VARIANT_DEF_SIZE > buffer.length) return null;
  const u32 = (offset) => buffer.readUInt32BE(bodyOffset + offset);
  const i32 = (offset) => buffer.readInt32BE(bodyOffset + offset);
  const f32 = (offset) => buffer.readFloatBE(bodyOffset + offset);

  if (u32(0) !== 0xffffffff || !POINTER_OFFSETS.every((offset) => isSerializedPointer(u32(offset)))) return null;
  if (i32(4) < 0 || i32(4) >= 1000 || i32(32) < 0 || i32(32) > 10_000) return null;
  if (!INTEGER_TIME_OFFSETS.every((offset) => i32(offset) >= 0 && i32(offset) <= 600_000)) return null;
  if (!FLOAT_OFFSETS.every((offset) => Number.isFinite(f32(offset)) && Math.abs(f32(offset)) < 1_000_000)) return null;
  if (!FLAG_OFFSETS.every((offset) => buffer[bodyOffset + offset] <= 1) || i32(152) < 0 || i32(152) > 3) return null;

  return {
    internalName,
    bodyOffset,
    internalNameOffset: bodyOffset + WEAPON_VARIANT_DEF_SIZE,
    bodySha256: createHash("sha256").update(buffer.subarray(bodyOffset, bodyOffset + WEAPON_VARIANT_DEF_SIZE)).digest("hex"),
    pointers: {
      weaponDef: hex(u32(8)), displayName: hex(u32(12)), animations: hex(u32(16)),
      alternateWeapon: hex(u32(20)), hideTags: hex(u32(24)), ammoName: hex(u32(64)),
      clipName: hex(u32(72)), overlayMaterial: hex(u32(140)), dpadIcon: hex(u32(148)),
    },
    variantCount: i32(4),
    alternateWeaponIndex: u32(28),
    clipSize: i32(32),
    timingMs: {
      reload: i32(36), reloadEmpty: i32(40), reloadQuick: i32(44), reloadQuickEmpty: i32(48),
      adsIn: i32(52), adsOut: i32(56), alternateRaise: i32(60),
    },
    ammoIndex: i32(68),
    clipIndex: i32(76),
    aimAssistRangeAds: f32(80),
    adsZoomFov: [f32(100), f32(104), f32(108)],
    flags: {
      silenced: Boolean(buffer[bodyOffset + 132]), dualMag: Boolean(buffer[bodyOffset + 133]),
      fullMetalJacket: Boolean(buffer[bodyOffset + 134]), hollowPoint: Boolean(buffer[bodyOffset + 135]),
      rapidFire: Boolean(buffer[bodyOffset + 136]),
    },
    dpadIconRatio: i32(152),
  };
}

export function findT5WeaponVariantDefs(buffer) {
  const output = [];
  for (const candidate of extractPrintableStrings(buffer)) {
    if (!/^[a-z][a-z0-9_]{2,}$/.test(candidate.value) || candidate.offset < WEAPON_VARIANT_DEF_SIZE) continue;
    const parsed = parseT5WeaponVariantDef(buffer, candidate.offset - WEAPON_VARIANT_DEF_SIZE, candidate.value);
    if (parsed) output.push(parsed);
  }
  return output;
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
  const hostRoot = join(projectRoot, ".runtime", "host", "SC7E52", "DATA", "files");
  const files = [];
  const occurrences = [];

  for (const path of (await listFastfiles(hostRoot)).sort()) {
    const compressed = await readFile(path);
    const zlibOffset = findZlibOffset(compressed);
    if (zlibOffset < 0) throw new Error(`No zlib stream found in ${path}.`);
    const zone = inflateSync(compressed.subarray(zlibOffset));
    const directory = parseT5WiiZone(zone, relative(projectRoot, path));
    const decoded = findT5WeaponVariantDefs(zone).map((entry) => ({ file: relative(projectRoot, path), ...entry }));
    occurrences.push(...decoded);
    files.push({
      file: relative(projectRoot, path),
      weaponDirectoryEntries: directory.weaponAssetEntries.length,
      decodedWeaponVariantHeaders: decoded.length,
    });
  }

  const uniqueInternalNames = new Set(occurrences.map((entry) => entry.internalName));
  const expectedWonderWeapons = ["ray_gun_zm", "ray_gun_upgraded_zm", "thundergun_zm", "thundergun_upgraded_zm"];
  const preferredFiles = new Map([
    ["ray_gun_zm", "common_zombie.ff"], ["ray_gun_upgraded_zm", "common_zombie.ff"],
    ["thundergun_zm", "zombie_theater.ff"], ["thundergun_upgraded_zm", "zombie_theater.ff"],
  ]);
  const wonderWeapons = Object.fromEntries(expectedWonderWeapons.map((name) => {
    const preferred = preferredFiles.get(name);
    const matches = occurrences.filter((entry) => entry.internalName === name);
    const match = matches.find((entry) => entry.file.replaceAll("\\", "/").endsWith(`/${preferred}`)) ?? matches[0];
    if (!match) throw new Error(`Could not decode a WeaponVariantDef header for ${name}.`);
    return [name, match];
  }));
  const weaponDirectoryEntries = files.reduce((sum, file) => sum + file.weaponDirectoryEntries, 0);
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    sourceDiscId: "SC7E52",
    status: "weapon-variant-headers-decoded-nested-weapondef-pending",
    layout: {
      name: "T5 Wii WeaponVariantDef",
      endianness: "big",
      serializedBytes: WEAPON_VARIANT_DEF_SIZE,
      linkageRule: "The inline internal-name string immediately follows its serialized WeaponVariantDef header.",
    },
    totals: {
      fastfilesAnalyzed: files.length,
      weaponDirectoryEntries,
      decodedWeaponVariantHeaders: occurrences.length,
      uniqueInternalNames: uniqueInternalNames.size,
      headerCoveragePercent: Number(((occurrences.length / weaponDirectoryEntries) * 100).toFixed(2)),
    },
    wonderWeapons,
    files,
    occurrences,
  };
  const outputPath = join(projectRoot, "build", "host-weapon-structs.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

  const unifiedPath = join(projectRoot, "build", "unified.json");
  const unified = JSON.parse(await readFile(unifiedPath, "utf8"));
  unified.armory.weaponStructStatus = output.status;
  unified.armory.weaponVariantHeadersDecoded = output.totals.decodedWeaponVariantHeaders;
  unified.armory.weaponVariantUniqueNames = output.totals.uniqueInternalNames;
  unified.armory.weaponVariantHeaderCoveragePercent = output.totals.headerCoveragePercent;
  unified.armory.wonderWeaponStructsDecoded = Object.keys(wonderWeapons).length;
  await writeFile(unifiedPath, `${JSON.stringify(unified, null, 2)}\n`, "utf8");

  console.log(`Decoded ${output.totals.decodedWeaponVariantHeaders}/${weaponDirectoryEntries} Wii WeaponVariantDef headers (${output.totals.headerCoveragePercent}%).`);
  console.log(`Resolved all ${Object.keys(wonderWeapons).length} base/upgraded Ray Gun and Thunder Gun headers.`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();
