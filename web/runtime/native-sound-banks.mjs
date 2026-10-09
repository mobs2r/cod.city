// Black Ops Wii sound banks (asset type 9: "zmb_theater.all", ".english", ...)
// read from the loaded zones:
//   bank (80 bytes):    +0 name, +4 alias count, +8 alias list
//   alias list (20):    +0 name, +4 name hash, +8 variants, +12 variant count
//   variant (28):       +0 name, +4 hash, +16 SoundFile*, +20 params, +24 flags
//   SoundFile:          +0 file*, +4 u8 type (1 loaded in the zone, 2 streamed)
//   file (loaded or the streamed path record): +0 path ("evt\...\x.wds"),
//     +4 DSP header (the same 160-byte layout a sound.pak entry starts with),
//     +164 data pointer (loaded only)
//   DSP header:         +0 data bytes, +4 flags, +8 samples, +12 rate, +16 format 2,
//                       +20 nibbles, +28 sixteen s16 ADPCM coefficients
// Streamed files live in sound.pak / voice.pak under hash("sound/" + path, "/").
import { decodeDspAdpcm, dspAdpcmBytes } from './wii-dsp-adpcm.mjs';

export const SOUND_BANK_TYPE = 9, DSP_HEADER_BYTES = 160;
export const soundPakName = path => 'sound/' + path.replace(/\\/g, '/');

export function readDspHeader(view, offset = 0) {
  const dataBytes = view.getUint32(offset), flags = view.getUint32(offset + 4), samples = view.getUint32(offset + 8), rate = view.getUint32(offset + 12), format = view.getUint32(offset + 16);
  const coefs = Array.from({ length: 16 }, (_, k) => view.getInt16(offset + 28 + k * 2));
  if (format !== 2 || !samples || rate < 4000 || rate > 96000 || dspAdpcmBytes(samples) > dataBytes + 8) throw new Error('Unsupported Wii sound header.');
  return { dataBytes, flags, samples, rate, coefs };
}
// One sound.pak / voice.pak entry: header then the ADPCM data.
export function decodeSoundEntry(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), h = readDspHeader(view);
  const header = bytes.length - h.dataBytes;
  if (header !== DSP_HEADER_BYTES) throw new Error('Multichannel Wii sound entries are not supported yet.');
  return { rate: h.rate, pcm: decodeDspAdpcm(bytes.subarray(header, header + dspAdpcmBytes(h.samples)), h.samples, h.coefs) };
}

export function readSoundBanks(memory, banks) {
  const dv = (a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const u32 = a => dv(a, 4).getUint32(0), u8 = a => memory.view(a, 1)[0];
  const str = a => { if (!a) return ''; const b = memory.view(a, 192), e = b.indexOf(0); return e < 0 ? '' : new TextDecoder('latin1').decode(b.subarray(0, e)); };
  const aliases = new Map();
  for (const { name: bank, address } of banks) {
    const count = u32(address + 4), list = u32(address + 8);
    if (count > 20000) throw new Error(`Invalid sound bank ${bank}.`);
    for (let i = 0; i < count; i++) {
      const e = list + i * 20, alias = str(u32(e)), head = u32(e + 8), n = u32(e + 12), variants = [];
      for (let k = 0; k < n && k < 64; k++) {
        const sf = u32(head + k * 28 + 16); if (!sf) continue;
        const type = u8(sf + 4), file = u32(sf); if (!file) continue;
        const path = str(u32(file));
        if (type === 1) { try { variants.push({ type: 'loaded', path, header: readDspHeader(dv(file + 4, DSP_HEADER_BYTES)), data: u32(file + 164) }); } catch { /* unsupported layout */ } }
        else if (type === 2 && path) variants.push({ type: 'streamed', path, pakName: soundPakName(path) });
      }
      if (variants.length && !aliases.has(alias)) aliases.set(alias, { bank, variants });
    }
  }
  return aliases;
}
// A loaded variant's PCM straight from zone memory.
export function decodeLoadedSound(memory, variant) {
  const h = variant.header;
  return { rate: h.rate, pcm: decodeDspAdpcm(memory.view(variant.data, dspAdpcmBytes(h.samples)).slice(), h.samples, h.coefs) };
}
