import { parseRvzPrefix } from "./model.mjs";

const decoder = new TextDecoder("utf-8");

function u16(view, offset) {
  return view.getUint16(offset, true);
}

function u32(view, offset) {
  return view.getUint32(offset, true);
}

async function firstEntry(file) {
  const head = new Uint8Array(await file.slice(0, 128 * 1024).arrayBuffer());
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head.length < 30 || u32(view, 0) !== 0x04034b50) {
    throw new Error("Not a supported ZIP archive");
  }
  const flags = u16(view, 6);
  if (flags & 1) throw new Error('Encrypted ZIP archives are not supported.');
  const method = u16(view, 8);
  const nameLength = u16(view, 26);
  const extraLength = u16(view, 28);
  const dataOffset = 30 + nameLength + extraLength;
  if (dataOffset > head.length) throw new Error("ZIP header is larger than the inspection window");
  const name = decoder.decode(head.slice(30, 30 + nameLength));
  return { flags, method, name, dataOffset, buffered: head };
}

async function payloadPrefix(file, entry, count = 256) {
  if (entry.method === 0) {
    return new Uint8Array(await file.slice(entry.dataOffset, entry.dataOffset + count).arrayBuffer());
  }
  if (entry.method !== 8 || typeof DecompressionStream === "undefined") {
    throw new Error(`ZIP compression method ${entry.method} is not supported by this browser`);
  }

  const stream = file.slice(entry.dataOffset).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < count) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const result = new Uint8Array(Math.min(total, count));
  let offset = 0;
  for (const chunk of chunks) {
    const remaining = result.length - offset;
    if (remaining <= 0) break;
    result.set(chunk.subarray(0, remaining), offset);
    offset += Math.min(chunk.length, remaining);
  }
  return result;
}

export async function inspectZip(file) {
  const entry = await firstEntry(file);
  const lowerName = entry.name.toLowerCase();
  if (lowerName.endsWith(".rvz")) {
    const prefix = await payloadPrefix(file, entry);
    const rvz = parseRvzPrefix(prefix);
    if (!rvz || prefix[3] !== 1) throw new Error("RVZ payload header could not be read");
    return {
      fileName: file.name,
      entryName: entry.name,
      bytes: file.size,
      kind: "disc",
      container: "rvz",
      discId: rvz.discId,
      headerTitle: rvz.title,
      slug: rvz.source?.slug ?? null,
      title: rvz.source?.title ?? rvz.title,
      roles: rvz.source?.roles ?? [],
      status: rvz.source ? "verified-header" : "unrecognized-disc",
    };
  }
  if (lowerName.endsWith(".wad")) {
    const slug = /black ops/i.test(file.name) ? "bo" : /modern warfare 3/i.test(file.name) ? "mw3" : null;
    return {
      fileName: file.name,
      entryName: entry.name,
      bytes: file.size,
      kind: "update",
      container: "wad",
      slug,
      title: slug === "bo" ? "Black Ops update" : slug === "mw3" ? "Modern Warfare 3 update" : "Unrecognized Wii update",
      roles: ["update"],
      status: slug ? "associated-by-package-name" : "unrecognized-update",
    };
  }
  throw new Error(`Unsupported ZIP payload: ${entry.name}`);
}
