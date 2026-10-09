// Whole-state framing: sectors can be larger than an actors-only frame.
// Byte-sized JSON chunks stay below the relay's 4 KiB message limit.
export function validDirectorSnapshotPart(p) {
  return !!p && Number.isSafeInteger(p.seq) && p.seq >= 0 && Number.isInteger(p.parts) && p.parts >= 1 && p.parts <= 16 && Number.isInteger(p.part) && p.part >= 0 && p.part < p.parts && typeof p.chunk === 'string' && new TextEncoder().encode(p.chunk).length <= 2800;
}
export function directorSnapshotParts(snapshot, seq) {
  const json = JSON.stringify(snapshot), chunks = [], encoder = new TextEncoder(); let current = '', size = 0;
  for (const char of json) {
    const bytes = encoder.encode(char).length;
    // Escaping quotes, control characters and backslashes increases frame size.
    const cost = Math.max(bytes, JSON.stringify(char).length - 2);
    if (size + cost > 2700) { chunks.push(current); current = ''; size = 0; }
    current += char; size += cost;
  }
  chunks.push(current);
  if (chunks.length > 16) throw Error('Director state exceeds the bounded snapshot size');
  return chunks.map((chunk, part) => ({ seq, part, parts: chunks.length, chunk }));
}
export function createDirectorSnapshotAssembler() {
  let seq = -1, newest = -1, chunks = [];
  return p => {
    if (!validDirectorSnapshotPart(p) || p.seq <= newest || p.seq < seq) return null;
    if (seq !== p.seq) { seq = p.seq; chunks = Array(p.parts).fill(null); }
    if (chunks.length !== p.parts) return null;
    chunks[p.part] = p.chunk;
    if (chunks.some(c => c === null)) return null;
    newest = seq;
    try { const value = JSON.parse(chunks.join('')); return value && Array.isArray(value.actors) && value.campaign?.sectors && value.campaign?.survivors ? value : null; } catch { return null; }
  };
}
