// Nintendo GameCube/Wii DSP-ADPCM decoding (the GX audio DSP format the Wii
// Black Ops sound banks use): 8-byte frames of one predictor/scale byte and 14
// signed 4-bit samples, two-tap prediction with 16 coefficients (11 fractional
// bits). Decodes one channel to Int16 PCM.
export function decodeDspAdpcm(bytes, sampleCount, coefs, { hist1 = 0, hist2 = 0 } = {}) {
  if (!(bytes instanceof Uint8Array) || !Number.isInteger(sampleCount) || sampleCount < 0 || coefs?.length !== 16) throw new Error('Invalid DSP-ADPCM input.');
  const out = new Int16Array(sampleCount);
  let h1 = hist1, h2 = hist2, s = 0;
  for (let frame = 0; s < sampleCount && frame * 8 < bytes.length; frame++) {
    const base = frame * 8, ps = bytes[base], scale = 1 << (ps & 15), index = (ps >> 4) & 7, c1 = coefs[index * 2], c2 = coefs[index * 2 + 1];
    for (let i = 0; i < 14 && s < sampleCount; i++) {
      const byte = bytes[base + 1 + (i >> 1)];
      let n = i & 1 ? byte & 15 : byte >> 4; if (n >= 8) n -= 16;
      let v = ((n * scale) << 11) + 1024 + c1 * h1 + c2 * h2 >> 11;
      v = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
      out[s++] = v; h2 = h1; h1 = v;
    }
  }
  return out;
}
export const dspAdpcmBytes = samples => Math.ceil(samples / 14) * 8;
