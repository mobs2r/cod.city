import test from "node:test";
import assert from "node:assert/strict";
import { MODES, SOURCES, formatBytes, parseRvzPrefix, summarizeManifest } from "../web/model.mjs";

test("catalog contains the five verified Wii disc IDs", () => {
  assert.deepEqual(SOURCES.map((source) => source.discId), ["RCDE52", "RVYE52", "RJAE52", "SC7E52", "SM8E52"]);
});

test("player-facing modes belong to one unified product", () => {
  assert.deepEqual(MODES.map((mode) => mode.id), ["multiplayer", "zombies", "survival", "coop"]);
  assert.equal(MODES.some((mode) => "source" in mode || "discId" in mode), false);
  assert.deepEqual(MODES.filter((mode) => ["zombies", "survival", "coop"].includes(mode.id)).map((mode) => mode.maxPlayers), [8, 8, 8]);
});

test("RVZ embedded disc header parser reads ID and title", () => {
  const prefix = new Uint8Array(256);
  prefix.set(new TextEncoder().encode("RVZ"), 0);
  prefix.set(new TextEncoder().encode("SC7E52"), 0x58);
  prefix.set(new TextEncoder().encode("CoD test header\0"), 0x78);
  const parsed = parseRvzPrefix(prefix);
  assert.equal(parsed.discId, "SC7E52");
  assert.equal(parsed.title, "CoD test header");
  assert.equal(parsed.source.slug, "bo");
});

test("manifest summary requires five discs and two updates", () => {
  const archives = SOURCES.map((source) => ({ kind: "disc", status: "verified-header", discId: source.discId, payloadBytes: 10 }));
  archives.push({ kind: "update", status: "associated-by-package-name", payloadBytes: 2 });
  assert.equal(summarizeManifest({ archives }).ready, false);
  archives.push({ kind: "update", status: "associated-by-package-name", payloadBytes: 2 });
  const summary = summarizeManifest({ archives });
  assert.equal(summary.ready, true);
  assert.equal(summary.bytes, 54);
});

test("byte formatting is stable", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024 ** 3), "1.00 GB");
  assert.equal(formatBytes(-1), "—");
});
