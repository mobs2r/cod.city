// WiiBrew MotionPlus protocol: 14-bit rates and interleaved Nunchuk passthrough.
// https://www.wiibrew.org/wiki/Wii_MotionPlus
export function parseMotionPlus(b) {
  if (b.length < 6 || !(b[5] & 2) || b.every(v => v === 255)) return null;
  return { raw: [b[0] | (b[3] & 252) << 6, b[2] | (b[5] & 252) << 6, b[1] | (b[4] & 252) << 6], slow: [!!(b[3] & 2), !!(b[3] & 1), !!(b[4] & 2)], extension: !!(b[4] & 1) };
}
export function parsePassthroughNunchuk(b) {
  if (b.length < 6 || b[5] & 2 || !(b[4] & 1) || b.every(v => v === 255)) return null;
  const clamp = n => Math.max(-1, Math.min(1, n));
  return { stick: [clamp((b[0] - 128) / 100), clamp((b[1] - 128) / 100)], c: !(b[5] & 8), z: !(b[5] & 4), accel: [b[2] << 2 | (b[5] & 16) >> 3, b[3] << 2 | (b[5] & 32) >> 4, (b[4] & 254) << 2 | (b[5] & 192) >> 5] };
}
export function createGyroCalibration() {
  let samples = [], zero = null;
  return {
    reset() { samples = []; zero = null; },
    sample(report) {
      if (!zero) {
        if (!report.slow.every(Boolean) || samples.length && report.raw.some((v, i) => Math.abs(v - samples[0][i]) > 35)) samples = [];
        if (report.slow.every(Boolean)) samples.push(report.raw);
        if (samples.length >= 120) zero = [0, 1, 2].map(i => samples.reduce((n, s) => n + s[i], 0) / samples.length);
      }
      return { calibrated: !!zero, progress: Math.min(1, samples.length / 120), rates: zero ? report.raw.map((v, i) => { const degrees = (v - zero[i]) / 13.768 * (report.slow[i] ? 1 : 2000 / 440); return Math.abs(degrees) < .6 ? 0 : degrees * Math.PI / 180; }) : [0, 0, 0] };
    },
  };
}
