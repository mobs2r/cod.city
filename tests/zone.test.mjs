import test from "node:test";
import assert from "node:assert/strict";
import { parseT5WiiZone, T5_ASSET_TYPES } from "../tools/analyze-t5-zones.mjs";

function syntheticZone() {
  const buffer = Buffer.alloc(128);
  buffer.writeUInt32BE(80, 0);
  buffer.writeUInt32BE(0, 4);
  buffer.writeUInt32BE(16, 8);
  buffer.writeUInt32BE(2, 40);
  buffer.writeUInt32BE(0xffffffff, 44);
  buffer.writeUInt32BE(2, 48);
  buffer.writeUInt32BE(0xffffffff, 52);
  buffer.writeUInt32BE(0, 56);
  buffer.writeUInt32BE(0xffffffff, 60);
  buffer.write("tag_test\0", 64, "ascii");
  const assetOffset = 73;
  buffer.writeUInt32BE(24, assetOffset);
  buffer.writeUInt32BE(0xffffffff, assetOffset + 4);
  buffer.writeUInt32BE(37, assetOffset + 8);
  buffer.writeUInt32BE(0xffffffff, assetOffset + 12);
  return buffer;
}

test("Wii T5 zone parser reads big-endian asset directories without adding alignment", () => {
  const parsed = parseT5WiiZone(syntheticZone(), "synthetic.zone");
  assert.equal(parsed.endianness, "big");
  assert.equal(parsed.blockCount, 8);
  assert.equal(parsed.assetArrayOffset, 73);
  assert.equal(parsed.assetTypeCounts.WEAPON, 1);
  assert.equal(parsed.assetTypeCounts.RAWFILE, 1);
  assert.equal(parsed.weaponAssetEntries[0].directoryOffset, 73);
  assert.deepEqual(parsed.scriptStrings, [null, "tag_test"]);
  assert.equal(parsed.assets[1].type, 37);
});

test("Wii asset types include the retail camo-set insertion, not the PC enum", () => {
  assert.equal(T5_ASSET_TYPES[27], "CAMOSETTABLE");
  assert.equal(T5_ASSET_TYPES[37], "RAWFILE");
  assert.equal(T5_ASSET_TYPES[39], "PACK_INDEX");
  assert.equal(T5_ASSET_TYPES[42], "GLASSES");
  assert.equal(T5_ASSET_TYPES.length, 43);
});
