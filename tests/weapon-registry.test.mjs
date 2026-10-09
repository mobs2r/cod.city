import test from "node:test";
import assert from "node:assert/strict";
import { extractPrintableStrings, findLongestNumberedRun } from "../tools/extract-host-weapon-registry.mjs";

test("numbered registry extraction ignores noise and keeps the longest contiguous run", () => {
  const data = Buffer.from([
    0, ...Buffer.from("1 decoy\0"), ...Buffer.from("3 broken\0"),
    ...Buffer.from("1 defaultweapon\0"), ...Buffer.from("2 m1911_zm\0"),
    ...Buffer.from("3 ray_gun_zm\0"), ...Buffer.from("4 thundergun_zm\0"),
    ...Buffer.from("99 unrelated\0"),
  ]);
  const run = findLongestNumberedRun(extractPrintableStrings(data));
  assert.deepEqual(run.map(({ slot, name }) => ({ slot, name })), [
    { slot: 1, name: "defaultweapon" },
    { slot: 2, name: "m1911_zm" },
    { slot: 3, name: "ray_gun_zm" },
    { slot: 4, name: "thundergun_zm" },
  ]);
  assert.ok(run.every((entry, index) => index === 0 || entry.offset > run[index - 1].offset));
});
