import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("Kino browser subset returns from the original Zombies constructor", async (context) => {
  let trace;
  let wasm;
  try {
    [trace, wasm] = await Promise.all([
      readFile(new URL("../build/kino-subset-trace.json", import.meta.url), "utf8").then(JSON.parse),
      readFile(new URL("../.runtime/kino-subset-wasm/kino-subset.wasm", import.meta.url)),
    ]);
  } catch (error) {
    if (error?.code === "ENOENT") return context.skip("Local user-supplied runtime has not been built.");
    throw error;
  }
  assert.equal(wasm.subarray(0, 4).toString("hex"), "0061736d");
  assert.equal(trace.engine, "DolRecomp translated PowerPC C compiled to WebAssembly");
  assert.equal(trace.emulation, false);
  assert.equal(trace.status, "entry-returned");
  assert.equal(trace.dispatches, 748);
  assert.equal(trace.exception, 0);
  assert.equal(trace.relocationsApplied, 115904);
  assert.equal(trace.selectedRegions, 17);
  assert.ok(trace.wasmBytes < 4 * 1024 * 1024);
});
