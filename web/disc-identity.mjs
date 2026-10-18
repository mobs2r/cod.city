// Stable disc identity for the five Wii discs cod.city already recognises.
// REQUIRED_TITLES (cod3, cod4, waw, black-ops, mw3) are those games. CoD4 on
// Wii is Modern Warfare: Reflex (RJAE52), the same mapping as prestige-track.
//
// The internal id is a hash of bytes the browser actually read, not of the
// filename. Retail copies of one revision are bit-identical, so this is a
// revision fingerprint, not a factory serial. See docs/omerta-disc-api.md.

export const DISC_RECIPE = 'codcity-disc-id/v1';
export const READ_WINDOWS = Object.freeze({ bi2: 8192, fst: 4096, dol: 65536, probe: 65536 });

export const REQUIRED_DISCS = Object.freeze([
  Object.freeze({ discCode: 'RCDE52', titleId: 'cod3', title: 'CoD 3', slug: 'cod3' }),
  Object.freeze({ discCode: 'RJAE52', titleId: 'cod4', title: 'CoD: Modern Warfare — Reflex', slug: 'mwr' }),
  Object.freeze({ discCode: 'RVYE52', titleId: 'waw', title: 'CoD: World at War', slug: 'waw' }),
  Object.freeze({ discCode: 'SC7E52', titleId: 'black-ops', title: 'CoD: Black Ops', slug: 'bo' }),
  Object.freeze({ discCode: 'SM8E52', titleId: 'mw3', title: 'CoD: Modern Warfare 3', slug: 'mw3' }),
]);

const BY_CODE = new Map(REQUIRED_DISCS.map(disc => [disc.discCode, disc]));
export const discByCode = code => BY_CODE.get(code) ?? null;

// Content probes already named by the loaders. CoD3 has no single fastfile;
// the canonical file is the lexicographically first files/<name>.cod whose
// first four bytes are KAPF (web/runtime/cod3-bundle.mjs).
export const DISC_PROBES = Object.freeze({
  RCDE52: Object.freeze({ paths: null, pattern: /^files\/[A-Za-z0-9_-]{1,64}\.cod$/, magic: 'KAPF', min: 48 }),
  RJAE52: Object.freeze({ paths: Object.freeze(['files/english/common_mp.ff', 'files/common_mp.ff']), magic: null, min: 4096 }),
  RVYE52: Object.freeze({ paths: Object.freeze(['files/common.ff', 'files/mak.ff']), magic: null, min: 4096 }),
  SC7E52: Object.freeze({ paths: Object.freeze(['files/common_mp.ff']), magic: 'IWffu100', min: 4096 }),
  SM8E52: Object.freeze({ paths: Object.freeze(['files/common_survival.ff', 'files/mp_underground.ff', 'files/common_mp.ff']), magic: null, min: 4096 }),
});

const HEX = /^[0-9a-f]{64}$/;
const REGION_IDS = ['bi2', 'fst', 'dol', 'probe'];

export function bytesToBase64(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function base64ToBytes(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw Error('Disc witness is malformed.');
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) out[index] = binary.charCodeAt(index);
  return out;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function readWiiHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 0x440) throw Error('Disc header is truncated.');
  const discCode = String.fromCharCode(...bytes.subarray(0, 6));
  const disc = discByCode(discCode);
  const magic = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0x18);
  if (magic !== 0x5d1c9ea3 || !disc) throw Error('This is not one of the five required Wii discs.');
  return { discCode, titleId: disc.titleId, title: disc.title, version: bytes[7] };
}

function plausibleDol(head, fileSize) {
  if (head.length !== 256 || fileSize < 0x100 || fileSize > 32 * 1024 * 1024) return false;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let texts = 0;
  for (let index = 0; index < 7; index++) {
    const offset = view.getUint32(index * 4);
    const address = view.getUint32(0x48 + index * 4);
    const size = view.getUint32(0x90 + index * 4);
    if (offset === 0 && size === 0 && address === 0) continue;
    if (offset < 0x100 || size < 1 || offset + size > fileSize) return false;
    if (address < 0x80000000 || address > 0x817fffff) return false;
    texts += 1;
  }
  return texts >= 1;
}

function plausibleFst(head, fileSize) {
  if (head.length !== 12 || fileSize < 12 || fileSize > 8 * 1024 * 1024) return false;
  if (head[0] !== 0) return false;
  const count = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(8);
  return count >= 2 && count <= 200000 && count * 12 <= fileSize;
}

function region(witness, id) {
  const found = Array.isArray(witness?.regions) ? witness.regions.filter(item => item?.id === id) : [];
  if (found.length !== 1) throw Error('Disc read is missing a required region.');
  return found[0];
}

function hexOf(value) {
  if (typeof value !== 'string' || !HEX.test(value)) throw Error('Disc read hash is malformed.');
  return value;
}

function sizeOf(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw Error('Disc read size is not plausible.');
  return value;
}

// Recompute the internal id from the witness. Header, DOL, FST and probe
// prefix bytes are hashed here. The larger window hashes are included only
// after a format check: the server does not have the rest of the file.
export async function deriveDiscIdentity(witness) {
  if (!witness || witness.recipe !== DISC_RECIPE || witness.container !== 'folder') throw Error('This disc image cannot be verified. Use an extracted disc folder.');
  const header = base64ToBytes(witness.header);
  if (header.length !== 0x440) throw Error('Disc header is truncated.');
  const identity = readWiiHeader(header);
  if (witness.discCode !== identity.discCode) throw Error('Disc header does not match the claimed game.');
  const probeSpec = DISC_PROBES[identity.discCode];
  const bi2 = region(witness, 'bi2');
  const fst = region(witness, 'fst');
  const dol = region(witness, 'dol');
  const probe = region(witness, 'probe');
  if (witness.regions.length !== REGION_IDS.length) throw Error('Disc read has unexpected regions.');
  const bi2Bytes = sizeOf(bi2.bytes, 0x200, 65536);
  const fstBytes = sizeOf(fst.bytes, 12, 8 * 1024 * 1024);
  const dolBytes = sizeOf(dol.bytes, 0x100, 32 * 1024 * 1024);
  const probeBytes = sizeOf(probe.bytes, probeSpec.min, 2 * 1024 * 1024 * 1024);
  const fstHead = base64ToBytes(fst.head);
  const dolHead = base64ToBytes(dol.head);
  const probeHead = base64ToBytes(probe.head);
  if (!plausibleFst(fstHead, fstBytes) || !plausibleDol(dolHead, dolBytes)) throw Error('Disc system files are not a Wii DOL and FST.');
  if (probeHead.length !== 16) throw Error('Disc content probe is truncated.');
  const path = String(probe.path || '').replace(/\\/g, '/');
  const allowed = probeSpec.paths ? probeSpec.paths.includes(path) : probeSpec.pattern.test(path);
  if (!allowed) throw Error('Disc content probe is not a file this title uses.');
  if (probeSpec.magic) {
    const magic = String.fromCharCode(...probeHead.subarray(0, probeSpec.magic.length));
    if (magic !== probeSpec.magic) throw Error('Disc content probe does not match this title.');
  } else if (probeHead.every(byte => byte === 0)) throw Error('Disc content probe is empty.');
  const headerHash = await sha256Hex(header);
  const fstHash = await sha256Hex(fstHead);
  const dolHash = await sha256Hex(dolHead);
  const probeHash = await sha256Hex(probeHead);
  const lines = [
    DISC_RECIPE,
    identity.discCode,
    headerHash,
    `bi2\t${bi2Bytes}\t${hexOf(bi2.sha256)}`,
    `fst\t${fstBytes}\t${hexOf(fst.sha256)}\t${fstHash}`,
    `dol\t${dolBytes}\t${hexOf(dol.sha256)}\t${dolHash}`,
    `probe\t${path}\t${probeBytes}\t${hexOf(probe.sha256)}\t${probeHash}`,
  ];
  return {
    recipe: DISC_RECIPE,
    container: 'folder',
    discCode: identity.discCode,
    titleId: identity.titleId,
    title: identity.title,
    internalId: await sha256Hex(new TextEncoder().encode(lines.join('\n'))),
  };
}
