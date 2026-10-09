const decoder = new TextDecoder("ascii");

function bytesOf(value) {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function u32(view, offset, label) {
  if (offset < 0 || offset + 4 > view.byteLength) throw new Error(`${label} is outside the zone.`);
  return view.getUint32(offset, false);
}

export function parseFastfileEnvelope(value) {
  const bytes = bytesOf(value);
  if (bytes.length < 14) throw new Error("Fastfile envelope is truncated.");
  if (decoder.decode(bytes.subarray(0, 8)) !== "IWffu100") throw new Error("Not a Wii T5 fastfile.");
  let offset = -1;
  for (let index = 8; index < Math.min(128, bytes.length - 1); index++) {
    const cmf = bytes[index];
    const flag = bytes[index + 1];
    if ((cmf & 15) === 8 && (cmf >> 4) <= 7 && ((cmf * 256 + flag) % 31) === 0) { offset = index; break; }
  }
  if (offset < 0) throw new Error("Wii fastfile has no supported zlib stream.");
  return { magic: "IWffu100", version: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, false), zlibOffset: offset };
}

export function parseT5WiiZone(value) {
  const bytes = bytesOf(value);
  if (bytes.length < 56) throw new Error("Zone is too small for a Wii T5 header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scriptStringCount = u32(view, 40, "script string count");
  const assetCount = u32(view, 48, "asset count");
  if (scriptStringCount > 100000 || assetCount > 100000) throw new Error("Implausible Wii T5 asset-list counts.");
  let cursor = 56 + scriptStringCount * 4;
  const scriptStrings = [];
  if (cursor > bytes.length) throw new Error("Script-string pointer table is truncated.");
  for (let index = 0; index < scriptStringCount; index++) {
    const pointer = u32(view, 56 + index * 4, `script string ${index}`);
    if (pointer === 0) { scriptStrings.push(null); continue; }
    if (pointer !== 0xffffffff) throw new Error(`Unsupported script-string pointer 0x${pointer.toString(16)}.`);
    const start = cursor;
    while (cursor < bytes.length && bytes[cursor] !== 0) cursor++;
    if (cursor >= bytes.length) throw new Error("Unterminated script string.");
    scriptStrings.push(decoder.decode(bytes.subarray(start, cursor)));
    cursor++;
  }
  if (cursor + assetCount * 8 > bytes.length) throw new Error("Asset directory is truncated.");
  const typeCounts = {};
  for (let index = 0; index < assetCount; index++) {
    const type = u32(view, cursor + index * 8, `asset type ${index}`);
    typeCounts[type] = (typeCounts[type] ?? 0) + 1;
  }
  return {
    memorySize: u32(view, 0, "memory size"),
    externalSize: u32(view, 4, "external size"),
    blockSizes: Array.from({ length: 8 }, (_, index) => u32(view, 8 + index * 4, `block ${index}`)),
    scriptStringCount,
    scriptStrings,
    assetCount,
    assetArrayOffset: cursor,
    typeCounts,
  };
}

export async function sha256Hex(value) {
  const bytes = bytesOf(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function loadSliceManifest(fetcher = fetch) {
  const response = await fetcher("/api/slice");
  if (!response.ok) throw new Error(`Slice manifest failed: HTTP ${response.status}`);
  return response.json();
}

export async function loadFastfile(entry, fetcher = fetch) {
  if (typeof DecompressionStream !== "function") throw new Error("This browser does not expose DecompressionStream.");
  const response = await fetcher(entry.route);
  if (!response.ok) throw new Error(`${entry.id} failed: HTTP ${response.status}`);
  const compressed = new Uint8Array(await response.arrayBuffer());
  if (await sha256Hex(compressed) !== entry.sha256) throw new Error(`${entry.id} compressed hash mismatch.`);
  const envelope = parseFastfileEnvelope(compressed);
  if (!Number.isSafeInteger(entry.zlibBytes) || entry.zlibBytes < 6 || envelope.zlibOffset + entry.zlibBytes > compressed.length) throw new Error(`${entry.id} has no valid compressed stream length. Rebuild the slice manifest.`);
  const end = envelope.zlibOffset + entry.zlibBytes;
  const stream = new Blob([compressed.subarray(envelope.zlibOffset, end)]).stream().pipeThrough(new DecompressionStream("deflate"));
  const decompressed = new Uint8Array(await new Response(stream).arrayBuffer());
  if (await sha256Hex(decompressed) !== entry.decompressedSha256) throw new Error(`${entry.id} decompressed hash mismatch.`);
  if (entry.decompressedBytes != null && decompressed.length !== entry.decompressedBytes) throw new Error(`${entry.id} decompressed size mismatch.`);
  return { envelope, bytes: decompressed, zone: parseT5WiiZone(decompressed) };
}

export async function loadKinoAssetDirectory(fetcher = fetch) {
  const manifest = await loadSliceManifest(fetcher);
  const kino = manifest.content.kino.find((entry) => entry.id === "kino-zone");
  if (!kino) throw new Error("Kino zone is absent from the slice manifest.");
  return { manifest, kino: await loadFastfile(kino, fetcher) };
}
