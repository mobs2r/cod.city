import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function findZlibOffset(buffer) {
  for (let index = 8; index < Math.min(128, buffer.length - 1); index++) {
    const cmf = buffer[index];
    const flag = buffer[index + 1];
    if ((cmf & 0x0f) === 8 && (cmf >> 4) <= 7 && ((cmf * 256 + flag) % 31) === 0) return index;
  }
  return -1;
}

export function extractPrintableStrings(buffer, minimumLength = 3) {
  const strings = [];
  let start = -1;
  for (let offset = 0; offset <= buffer.length; offset++) {
    const byte = offset < buffer.length ? buffer[offset] : 0;
    if (byte >= 0x20 && byte <= 0x7e) {
      if (start < 0) start = offset;
      continue;
    }
    if (start >= 0 && offset - start >= minimumLength) {
      strings.push({ offset: start, value: buffer.toString("ascii", start, offset) });
    }
    start = -1;
  }
  return strings;
}

export function findLongestNumberedRun(strings) {
  const candidates = strings
    .map(({ offset, value }) => {
      const match = /^(\d{1,3}) ([a-z][a-z0-9_]{2,})$/.exec(value);
      return match ? { slot: Number(match[1]), name: match[2], offset } : null;
    })
    .filter(Boolean)
    .sort((left, right) => left.offset - right.offset);

  let best = [];
  let active = [];
  for (const candidate of candidates) {
    if (candidate.slot === 1) {
      active = [candidate];
    } else if (active.length && candidate.slot === active.at(-1).slot + 1) {
      active.push(candidate);
    } else {
      active = [];
    }
    if (active.length > best.length) best = [...active];
  }
  return best;
}

async function main() {
  const projectRoot = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const sourcePath = join(projectRoot, ".runtime", "host", "SC7E52", "DATA", "files", "zombie_theater.ff");
  const compressed = await readFile(sourcePath);
  const zlibOffset = findZlibOffset(compressed);
  if (zlibOffset < 0) throw new Error("No zlib stream found in zombie_theater.ff.");
  const zone = inflateSync(compressed.subarray(zlibOffset));
  const registry = findLongestNumberedRun(extractPrintableStrings(zone));
  if (registry.length < 2 || registry[0].slot !== 1 || registry.at(-1).slot !== registry.length) {
    throw new Error(`Expected a contiguous registry starting at slot 1; found ${registry.length} entries.`);
  }

  const expectedWonderWeapons = {
    rayGun: "ray_gun_zm",
    rayGunUpgraded: "ray_gun_upgraded_zm",
    thunderGun: "thundergun_zm",
    thunderGunUpgraded: "thundergun_upgraded_zm",
  };
  const wonderWeapons = Object.fromEntries(Object.entries(expectedWonderWeapons).map(([key, name]) => {
    const entry = registry.find((candidate) => candidate.name === name);
    if (!entry) throw new Error(`Expected ${name} in the numbered Zombies weapon registry.`);
    return [key, { slot: entry.slot, name: entry.name, offset: entry.offset }];
  }));

  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    source: {
      discId: "SC7E52",
      file: relative(projectRoot, sourcePath),
      compressedBytes: compressed.length,
      decompressedBytes: zone.length,
      zlibOffset,
      compressedSha256: sha256(compressed),
      decompressedSha256: sha256(zone),
    },
    status: "numbered-string-registry-extracted-asset-struct-linkage-pending",
    interpretation: "Contiguous numbered Zombies weapon-name registry embedded in the host zone. Slots are registry evidence until linked to decoded WeaponVariantDef bodies.",
    entryCount: registry.length,
    startOffset: registry[0].offset,
    endOffset: registry.at(-1).offset + `${registry.at(-1).slot} ${registry.at(-1).name}`.length,
    wonderWeapons,
    entries: registry,
  };

  const outputPath = join(projectRoot, "build", "host-weapon-registry.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

  const unifiedPath = join(projectRoot, "build", "unified.json");
  const unified = JSON.parse(await readFile(unifiedPath, "utf8"));
  unified.armory.zombieWeaponRegistryEntries = output.entryCount;
  unified.armory.wonderWeaponSlots = Object.fromEntries(
    Object.entries(wonderWeapons).map(([key, value]) => [key, value.slot]),
  );
  unified.armory.weaponRegistryStatus = output.status;
  await writeFile(unifiedPath, `${JSON.stringify(unified, null, 2)}\n`, "utf8");

  console.log(`Extracted ${output.entryCount} numbered Zombies weapon registry entries.`);
  console.log(`Ray Gun slots ${wonderWeapons.rayGun.slot}/${wonderWeapons.rayGunUpgraded.slot}; Thunder Gun slots ${wonderWeapons.thunderGun.slot}/${wonderWeapons.thunderGunUpgraded.slot}.`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();
