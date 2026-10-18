import { parseRvzPrefix, sourceByDiscId } from './model.mjs';
import { inspectZip } from './zip.mjs';
import { groupDiscFiles } from './runtime/disk-source.mjs';
import { DISC_PROBES, DISC_RECIPE, READ_WINDOWS, bytesToBase64, discByCode, readWiiHeader, sha256Hex } from './disc-identity.mjs';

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

const findFile = (files, path) => {
  const want = path.toLowerCase();
  for (const [key, file] of files) if (String(key).replace(/\\/g, '/').toLowerCase() === want) return file;
  return null;
};

async function windowHash(file, limit) {
  const length = Math.min(file.size, limit);
  const bytes = new Uint8Array(await file.slice(0, length).arrayBuffer());
  if (bytes.length !== length) throw Error('Disc read ended early.');
  return { bytes, sha256: await sha256Hex(bytes) };
}

async function chooseProbe(discCode, files) {
  const spec = DISC_PROBES[discCode];
  const paths = spec.paths
    ? spec.paths.filter(candidate => findFile(files, candidate))
    : [...files.keys()].map(key => String(key).replace(/\\/g, '/')).filter(path => spec.pattern.test(path)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  for (const path of paths) {
    if (!spec.magic) return path;
    const file = findFile(files, path);
    const head = new Uint8Array(await file.slice(0, spec.magic.length).arrayBuffer());
    if (String.fromCharCode(...head) === spec.magic) return path;
  }
  return null;
}

// Read check for one extracted Dolphin folder (sys/ + files/). Images stay
// encrypted or undecoded, so they are identified and then refused.
export async function witnessFromFolder(files) {
  const boot = findFile(files, 'sys/boot.bin');
  const bi2 = findFile(files, 'sys/bi2.bin');
  const fst = findFile(files, 'sys/fst.bin');
  const dol = findFile(files, 'sys/main.dol');
  if (!boot || !bi2 || !fst || !dol) throw Error('Pick the extracted disc folder (sys and files), not a single file from it.');
  if (boot.size < 0x440) throw Error('Disc header is truncated.');
  const header = new Uint8Array(await boot.slice(0, 0x440).arrayBuffer());
  const identity = readWiiHeader(header);
  const path = await chooseProbe(identity.discCode, files);
  const probe = path ? findFile(files, path) : null;
  if (!probe) throw Error(`${identity.title} is missing its content file.`);
  const bi2Read = await windowHash(bi2, READ_WINDOWS.bi2);
  const fstRead = await windowHash(fst, READ_WINDOWS.fst);
  const dolRead = await windowHash(dol, READ_WINDOWS.dol);
  const probeRead = await windowHash(probe, READ_WINDOWS.probe);
  return {
    recipe: DISC_RECIPE,
    container: 'folder',
    discCode: identity.discCode,
    header: bytesToBase64(header),
    regions: [
      { id: 'bi2', bytes: bi2.size, sha256: bi2Read.sha256 },
      { id: 'fst', bytes: fst.size, sha256: fstRead.sha256, head: bytesToBase64(fstRead.bytes.subarray(0, 12)) },
      { id: 'dol', bytes: dol.size, sha256: dolRead.sha256, head: bytesToBase64(dolRead.bytes.subarray(0, 256)) },
      { id: 'probe', path, bytes: probe.size, sha256: probeRead.sha256, head: bytesToBase64(probeRead.bytes.subarray(0, 16)) },
    ],
  };
}

export async function readCheckSelection(fileList) {
  const { discs, images } = await groupDiscFiles(fileList);
  const results = [];
  for (const disc of discs) {
    const known = discByCode(disc.discId);
    if (!known) { results.push({ discCode: disc.discId, title: null, status: 'unsupported', error: 'This disc is not one of the five required games.' }); continue; }
    try {
      results.push({ discCode: known.discCode, title: known.title, titleId: known.titleId, status: 'read', container: 'folder', witness: await witnessFromFolder(disc.files) });
    } catch (error) { results.push({ discCode: known.discCode, title: known.title, titleId: known.titleId, status: 'unreadable', error: error.message }); }
  }
  for (const image of images) {
    const known = discByCode(image.discId);
    results.push({ discCode: image.discId, title: known?.title ?? image.title ?? null, titleId: known?.titleId ?? null, status: 'needs-extraction', container: image.format, error: image.reason || 'Extract this disc before it can be verified.' });
  }
  return results;
}
