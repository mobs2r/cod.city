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
// Multichannel entries (the music stings) carry one DSP header per channel.
// Their data layout is detected, not assumed: each channel's first frame must
// start with that channel's initial predictor/scale byte (header +62, the
// standard DSP field order shifted by this layout's leading data size).
import { decodeDspAdpcm, dspAdpcmBytes } from './wii-dsp-adpcm.mjs';

export const SOUND_BANK_TYPE = 9, DSP_HEADER_BYTES = 160;
export const soundPakName = path => 'sound/' + path.replace(/\\/g, '/');

export function readDspHeader(view, offset = 0) {
  const dataBytes = view.getUint32(offset), flags = view.getUint32(offset + 4), samples = view.getUint32(offset + 8), rate = view.getUint32(offset + 12), format = view.getUint32(offset + 16);
  const coefs = Array.from({ length: 16 }, (_, k) => view.getInt16(offset + 28 + k * 2));
  if (format !== 2 || !samples || rate < 4000 || rate > 96000 || dspAdpcmBytes(samples) > dataBytes + 8) throw new Error('Unsupported Wii sound header.');
  return { dataBytes, flags, samples, rate, coefs };
}
// One sound.pak / voice.pak entry: header(s) then the ADPCM data. Returns
// channel 0 as `pcm` and every channel in `channels`.
export function decodeSoundEntry(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), h = readDspHeader(view);
  // Retail streamed stereo WDS has ONE 160-byte file header: shared length/
  // rate followed by two 60-byte DSP channel contexts, not two file headers.
  // Each channel occupies alternating 32 KiB stream blocks; the final channel
  // is only padded to 32 bytes. Check that exact size before selecting it.
  if((h.flags===6||h.flags===7)&&view.getUint32(76)===2&&view.getUint32(80)===view.getUint32(20)){
    const need=dspAdpcmBytes(h.samples),stride=0x8000,part=Math.ceil(need/32)*32,blocks=Math.ceil(part/stride);
    const expected=DSP_HEADER_BYTES+(blocks*2-1)*stride+(part-(blocks-1)*stride);
    if(bytes.length!==expected||h.dataBytes!==part*2)throw Error('Invalid shared stereo Wii stream length.');
    const channels=[0,1].map(c=>{
      const data=new Uint8Array(need);
      for(let k=0;k<blocks;k++){const at=DSP_HEADER_BYTES+(k*2+c)*stride;data.set(bytes.subarray(at,at+Math.min(stride,need-k*stride)),k*stride);}
      if(data[0]!==view.getUint16(62+c*60)||Array.from({length:Math.ceil(need/8)},(_,k)=>data[k*8]).some(n=>(n&0x80)!==0))throw Error('Invalid shared stereo Wii DSP frames.');
      return decodeDspAdpcm(data,h.samples,Array.from({length:16},(_,k)=>view.getInt16(28+c*60+k*2)));
    });
    return {rate:h.rate,pcm:channels[0],channels,layout:'shared-header-interleaved-32768'};
  }
  if (bytes.length - h.dataBytes === DSP_HEADER_BYTES) {
    const pcm = decodeDspAdpcm(bytes.subarray(DSP_HEADER_BYTES, DSP_HEADER_BYTES + dspAdpcmBytes(h.samples)), h.samples, h.coefs);
    return { rate: h.rate, pcm, channels: [pcm] };
  }
  const layout = multichannelLayout(bytes);
  const channels = layout.headers.map((header, c) => decodeDspAdpcm(layout.channelBytes(c), header.samples, header.coefs));
  return { rate: h.rate, pcm: channels[0], channels, layout: layout.name };
}

const PS_OFFSET = 62, BLOCK_SIZES = [0x10000, 0x8000, 0x4000, 0x2000, 0x1000, 0x800, 0x400, 0x200, 0x100];
// Consecutive per-channel headers with the same length and rate, then the one
// data layout (contiguous channels, or fixed-size interleaved blocks) whose
// channel starts all carry their header's initial predictor/scale byte.
export function multichannelLayout(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), headers = [];
  for (let o = 0; o + DSP_HEADER_BYTES <= bytes.length && headers.length < 8; o += DSP_HEADER_BYTES) {
    let h; try { h = readDspHeader(view, o); } catch { break; }
    if (headers.length && (h.samples !== headers[0].samples || h.rate !== headers[0].rate)) break;
    headers.push({ ...h, ps: bytes[o + PS_OFFSET] });
  }
  const n = headers.length, start = n * DSP_HEADER_BYTES, need = dspAdpcmBytes(headers[0]?.samples ?? 0);
  if (n < 2) throw new Error('Unsupported Wii sound entry layout.');
  const candidates = [];
  for (const stride of new Set([headers[0].dataBytes, Math.ceil(need / 32) * 32, need]))
    if (stride >= need && start + (n - 1) * stride + need <= bytes.length) candidates.push({ name: `contiguous-${stride}`, at: c => start + c * stride, channelBytes: c => bytes.subarray(start + c * stride, start + c * stride + need) });
  for (const block of BLOCK_SIZES) {
    const blocks = Math.ceil(need / block);
    if (blocks < 2 || start + ((blocks - 1) * n + n - 1) * block + (need - (blocks - 1) * block) > bytes.length) continue;
    candidates.push({ name: `interleaved-${block}`, at: c => start + c * block, channelBytes: c => {
      const out = new Uint8Array(need);
      for (let k = 0; k < blocks; k++) { const from = start + (k * n + c) * block; out.set(bytes.subarray(from, from + Math.min(block, need - k * block)), k * block); }
      return out;
    } });
  }
  const matches = candidates.filter(l => headers.every((h, c) => bytes[l.at(c)] === h.ps && (h.ps & 0x80) === 0));
  if (matches.length !== 1) throw new Error(matches.length ? 'Ambiguous multichannel Wii sound layout.' : 'Unsupported multichannel Wii sound layout.');
  return { ...matches[0], headers };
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
