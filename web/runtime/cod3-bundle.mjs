// Observed CoD 3 Wii KAPF directory, little-endian. Payload decoding is NOT
// implemented: listing a bundle is not proof of usable world/animation data.
export function readCod3BundleDirectory(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 48) throw new Error('Truncated CoD 3 bundle.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = new TextDecoder('latin1');
  const u32 = at => view.getUint32(at, true), u16 = at => view.getUint16(at, true);
  const range = (offset, size) => { if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > bytes.length) throw new Error('CoD 3 directory range is outside the bundle.'); };
  if (text.decode(bytes.subarray(0, 4)) !== 'KAPF') throw new Error('Not a CoD 3 KAPF bundle.');
  const start = u32(8), count = u32(12), version = view.getFloat32(4, true);
  if (start !== 48 || count < 1 || count > 64 || !Number.isFinite(version) || version < 1 || version > 3) throw new Error('Unsupported CoD 3 directory layout.');
  range(start, count * 24);
  const string = (at, limit = 256) => {
    range(at, 1); let end = at;
    while (end < bytes.length && end - at < limit && bytes[end]) end++;
    if (end === bytes.length || end - at === limit) throw new Error('Unterminated CoD 3 directory name.');
    return text.decode(bytes.subarray(at, end));
  };
  const sections = [];
  for (let index = 0; index < count; index++) {
    const at = start + index * 24, name = string(at, 12) || 'BUILD';
    const chunkCount = u16(at + 12), fileCount = u16(at + 14), chunkTable = u32(at + 16), fileTable = u32(at + 20);
    range(chunkTable, chunkCount * 32); range(fileTable, fileCount * 20);
    const chunks = Array.from({ length: chunkCount }, (_, i) => {
      const c = chunkTable + i * 32, offset = u32(c), storedBytes = u32(c + 4), decodedBytes = u32(c + 8), flags = u32(c + 12);
      range(offset, storedBytes);
      return { offset, storedBytes, decodedBytes, flags };
    });
    const files = Array.from({ length: fileCount }, (_, i) => {
      const f = fileTable + i * 20, name = string(u32(f));
      if (!name || /[\x00-\x1f]/.test(name)) throw new Error('Invalid CoD 3 asset name.');
      // Keep unknown addressing words intact instead of guessing an offset.
      return { name, bytes: u32(f + 8), addressWords: [u32(f + 12), u32(f + 16)] };
    });
    sections.push({ name, chunks, files });
  }
  return { format: 'KAPF', version, bytes: bytes.length, sections, payloadsDecoded: false, gameplayReady: false };
}
