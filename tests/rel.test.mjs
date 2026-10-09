import test from "node:test";
import assert from "node:assert/strict";
import { extractAsciiStrings, parseRel } from "../tools/analyze-host-runtime.mjs";

function syntheticRel() {
  const buffer = Buffer.alloc(0xb0);
  buffer.writeUInt32BE(7, 0x00);
  buffer.writeUInt32BE(2, 0x0c);
  buffer.writeUInt32BE(0x4c, 0x10);
  buffer.writeUInt32BE(3, 0x1c);
  buffer.writeUInt32BE(0x68, 0x24);
  buffer.writeUInt32BE(0x60, 0x28);
  buffer.writeUInt32BE(8, 0x2c);
  buffer.writeUInt32BE(0x1000, 0x40);
  buffer.writeUInt32BE(0x20, 0x44);
  buffer.writeUInt32BE(0, 0x4c);
  buffer.writeUInt32BE(0, 0x50);
  buffer.writeUInt32BE(0x91, 0x54);
  buffer.writeUInt32BE(0x10, 0x58);
  buffer.writeUInt32BE(7, 0x60);
  buffer.writeUInt32BE(0x68, 0x64);
  buffer.writeUInt16BE(0, 0x68); buffer[0x6a] = 202; buffer[0x6b] = 1;
  buffer.writeUInt16BE(4, 0x70); buffer[0x72] = 4; buffer[0x73] = 1; buffer.writeUInt32BE(0, 0x74);
  buffer.writeUInt16BE(0, 0x78); buffer[0x7a] = 203;
  buffer.write("test\0", 0x90, "ascii");
  return buffer;
}

test("Nintendo REL parser reads sections and relocation streams", () => {
  const parsed = parseRel(syntheticRel());
  assert.equal(parsed.moduleId, 7);
  assert.equal(parsed.version, 3);
  assert.equal(parsed.sections[1].fileOffset, 0x90);
  assert.equal(parsed.sections[1].executable, true);
  assert.equal(parsed.imports[0].relocations[0].sourceFileOffset, 0x94);
  assert.equal(parsed.imports[0].relocations[0].targetSection, 1);
});

test("REL string scanner preserves section-relative locations", () => {
  const buffer = syntheticRel();
  const parsed = parseRel(buffer);
  assert.deepEqual(extractAsciiStrings(buffer, parsed.sections), [{ value: "test", section: 1, sectionOffset: 0, fileOffset: 0x90 }]);
});
