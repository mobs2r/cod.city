import { parseRvzPrefix, sourceByDiscId } from './model.mjs';
import { inspectZip } from './zip.mjs';

// Recognition is intentionally not called proof of purchase/ownership. No
// fetch, upload, persistent ROM bytes, full-disc copy or filename-based unlock.
export function recognizeDiscHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 184) throw new Error('Disc header is truncated.');
  const rvz = parseRvzPrefix(bytes);
  if (rvz) {
    if (bytes[3] !== 1 || !rvz.source) throw new Error('Unrecognised RVZ disc.');
    return { source: rvz.source.discId, title: rvz.source.title, container: 'rvz', status: 'recognized-header' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0x18) !== 0x5d1c9ea3) throw new Error('Choose a supported RVZ or ISO disc, or its ZIP archive.');
  const source = sourceByDiscId(new TextDecoder('ascii').decode(bytes.subarray(0, 6)));
  if (!source) throw new Error('This disc is not in the supported content library.');
  return { source: source.discId, title: source.title, container: 'iso', status: 'recognized-header' };
}

export async function inspectLocalDisc(file) {
  if (!file || typeof file.slice !== 'function' || !Number.isFinite(file.size) || file.size < 184) throw new Error('Choose a non-empty disc file.');
  const bytes = new Uint8Array(await file.slice(0, 256).arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const result = await inspectZip(file);
    if (result.kind !== 'disc' || result.status !== 'verified-header' || !sourceByDiscId(result.discId)) throw new Error('This archive needs a supported disc as its first entry (RVZ), not an update or directory.');
    return { source: result.discId, title: sourceByDiscId(result.discId).title, container: 'zip', status: 'recognized-header' };
  }
  return recognizeDiscHeader(bytes);
}
