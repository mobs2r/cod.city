import test from "node:test";
import assert from "node:assert/strict";
import { WEAPON_VARIANT_DEF_SIZE, findT5WeaponVariantDefs, parseT5WeaponVariantDef } from "../tools/analyze-host-weapon-structs.mjs";

function syntheticWeaponVariant() {
  const buffer = Buffer.alloc(WEAPON_VARIANT_DEF_SIZE + 32);
  buffer.writeUInt32BE(0xffffffff, 0);
  buffer.writeUInt32BE(0xffffffff, 8);
  buffer.writeUInt32BE(0xffffffff, 12);
  buffer.writeUInt32BE(0xffffffff, 16);
  buffer.writeUInt32BE(0x80001234, 20);
  buffer.writeUInt32BE(0xffffffff, 24);
  buffer.writeInt32BE(20, 32);
  buffer.writeInt32BE(3000, 36);
  buffer.writeInt32BE(2000, 40);
  buffer.writeInt32BE(245, 52);
  buffer.writeInt32BE(250, 56);
  buffer.writeUInt32BE(0x80001234, 64);
  buffer.writeUInt32BE(0x80001234, 72);
  buffer.writeFloatBE(3200, 80);
  buffer.writeFloatBE(65, 100);
  buffer.writeFloatBE(65, 104);
  buffer.writeFloatBE(65, 108);
  buffer.write("ray_gun_zm\0", WEAPON_VARIANT_DEF_SIZE, "ascii");
  return buffer;
}

test("Wii WeaponVariantDef parser decodes a 228-byte big-endian header", () => {
  const parsed = parseT5WeaponVariantDef(syntheticWeaponVariant(), 0, "ray_gun_zm");
  assert.equal(parsed.internalNameOffset, 228);
  assert.equal(parsed.clipSize, 20);
  assert.equal(parsed.timingMs.reload, 3000);
  assert.equal(parsed.timingMs.adsIn, 245);
  assert.deepEqual(parsed.adsZoomFov, [65, 65, 65]);
  assert.equal(findT5WeaponVariantDefs(syntheticWeaponVariant())[0].internalName, "ray_gun_zm");
});
