import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSoundEntry, multichannelLayout, DSP_HEADER_BYTES } from '../web/runtime/native-sound-banks.mjs';
import { decodeDspAdpcm, dspAdpcmBytes } from '../web/runtime/wii-dsp-adpcm.mjs';
import { createKinoAudio } from '../web/game/kino-audio.mjs';

// Synthetic DSP-ADPCM channels: valid frames (predictor/scale bit 7 clear)
// with a distinct initial byte per channel, written into the 160-byte header.
const SAMPLES = 14 * 300, RATE = 32000, COEFS = Array.from({ length: 16 }, (_, k) => (k * 97) % 2048 - 1024);
function channel(seed) {
  const out = new Uint8Array(dspAdpcmBytes(SAMPLES)); let x = seed;
  for (let i = 0; i < out.length; i++) { x = (x * 1103515245 + 12345) >>> 0; out[i] = i % 8 ? x >>> 24 : (x >>> 24) & 0x7b; }
  out[0] = 0x10 + seed; return out;
}
function header(dataBytes, ps) {
  const h = new Uint8Array(DSP_HEADER_BYTES), v = new DataView(h.buffer);
  v.setUint32(0, dataBytes); v.setUint32(8, SAMPLES); v.setUint32(12, RATE); v.setUint32(16, 2); v.setUint32(20, SAMPLES * 2);
  COEFS.forEach((c, k) => v.setInt16(28 + k * 2, c)); h[62] = ps; return h;
}
const concat = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const expected = data => decodeDspAdpcm(data, SAMPLES, COEFS);

test('mono entries decode as before, with one channel', () => {
  const a = channel(1), d = decodeSoundEntry(concat([header(a.length, a[0]), a]));
  assert.equal(d.rate, RATE); assert.deepEqual(d.pcm, expected(a)); assert.equal(d.channels.length, 1); assert.equal(d.layout, undefined);
});

test('stereo entries with contiguous channels decode each channel', () => {
  const a = channel(1), b = channel(2), d = decodeSoundEntry(concat([header(a.length, a[0]), header(b.length, b[0]), a, b]));
  assert.equal(d.layout, `contiguous-${a.length}`); assert.equal(d.channels.length, 2);
  assert.deepEqual(d.channels[0], expected(a)); assert.deepEqual(d.channels[1], expected(b)); assert.equal(d.pcm, d.channels[0]);
});

test('stereo entries with interleaved blocks decode each channel', () => {
  const a = channel(3), b = channel(4), block = 0x200, parts = [header(a.length * 2, a[0]), header(b.length * 2, b[0])];
  for (let o = 0; o < a.length; o += block) { const pad = x => { const p = new Uint8Array(block); p.set(x.subarray(o, o + block)); return p; }; parts.push(pad(a), pad(b)); }
  const d = decodeSoundEntry(concat(parts));
  assert.equal(d.layout, 'interleaved-512'); assert.deepEqual(d.channels[0], expected(a)); assert.deepEqual(d.channels[1], expected(b));
});

test('an entry whose channel starts match no layout is refused, never decoded as noise', () => {
  const a = channel(5), b = channel(6), bytes = concat([header(a.length, 0x55), header(b.length, 0x56), a, b]);
  assert.throws(() => multichannelLayout(bytes), /Unsupported multichannel/);
  assert.throws(() => decodeSoundEntry(bytes), /Unsupported multichannel/);
});

test('audio builds one buffer channel per decoded channel', async () => {
  const made = [];
  class Node { constructor() { this.gain = { value: 1 }; } connect() { return this; } stop() {} start() {} }
  class Context { constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; } createGain() { return new Node(); } createBufferSource() { return new Node(); }
    createBuffer(count, size) { const data = Array.from({ length: count }, () => new Float32Array(size)); made.push(data); return { getChannelData: c => data[c] }; } close() {} }
  const left = new Int16Array([0, 16384]), right = new Int16Array([0, -16384]);
  const audio = createKinoAudio({ AudioContextImpl: Context, session: { sounds: ['mus'], loadSound: async () => [{ rate: RATE, pcm: left, channels: [left, right] }] } });
  audio.warm(['mus']); for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(made.length, 1); assert.equal(made[0].length, 2); assert.equal(made[0][0][1], .5); assert.equal(made[0][1][1], -.5);
  audio.dispose();
});
test('retail shared-header stereo streams decode distinct channel contexts and validate exact block length',()=>{
  const samples=14*5000,need=dspAdpcmBytes(samples),part=Math.ceil(need/32)*32,block=0x8000,blocks=Math.ceil(part/block);
  const bytes=new Uint8Array(160+(blocks*2-1)*block+part-(blocks-1)*block),v=new DataView(bytes.buffer);
  v.setUint32(0,part*2);v.setUint32(4,6);v.setUint32(8,samples);v.setUint32(12,RATE);
  const channels=[1,2].map(seed=>{const out=new Uint8Array(need);for(let i=0;i<out.length;i++)out[i]=i%8?seed*23:0x10+seed;return out;});
  for(let c=0;c<2;c++){v.setUint32(16+c*60,2);v.setUint32(20+c*60,need*2-1);COEFS.forEach((n,k)=>v.setInt16(28+c*60+k*2,n));v.setUint16(62+c*60,channels[c][0]);for(let k=0;k<blocks;k++)bytes.set(channels[c].subarray(k*block,Math.min(need,(k+1)*block)),160+(k*2+c)*block);}
  const d=decodeSoundEntry(bytes);assert.equal(d.layout,'shared-header-interleaved-32768');for(let c=0;c<2;c++)assert.deepEqual(d.channels[c],decodeDspAdpcm(channels[c],samples,COEFS));
  assert.throws(()=>decodeSoundEntry(bytes.subarray(0,bytes.length-32)),/length/);
});
