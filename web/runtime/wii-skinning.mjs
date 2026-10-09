// Port of the retail Wii CPU skinning fast path, zombie REL 0x80CDE6F4,
// selected by dispatcher 0x80CDF8B0 for skin blocks with mode 4 and
// (word16 & 7) == 6 (Kino zombie bodies). Behaviour follows the original
// instruction stream; only the hardware boundaries are host objects:
//  - LCLoadBlocks/LCStoreBlocks (0x800AC290/0x800AC2C0) become copies into
//    three 4 KiB "locked cache" buffers (0x80CDD6E4 sets 0xE0000000 +0/+4K/+8K);
//  - LCQueueWait (0x800AC430) is a no-op (copies are synchronous);
//  - paired-single quantized loads: input positions float32, normals s8/64
//    (GQR7 = word16), weights u8/128 (GQR6 = 0x07040704 from 0x80CDFE14).
// Record format (16 bytes): float32 x,y,z; s8 nx,ny,nz at 12..14; byte 15 pad.
// Bone matrices: 64-byte row-major 4x4, row-vector transform, translation in
// row 3 (pairs f31..f24 = m[0..15]).

const BUFFER_BYTES = 4096;
export const SKIN_OPS = Object.freeze({ LOAD_AB: 1, LOAD_A: 2, LOAD_B: 3, RIGID_A: 4, RIGID_B: 5, BLEND: 6, ACCUM_A: 7, ACCUM_B: 8, ACCUM_AB: 9, END: 10, DMA_LOAD: 11, DMA_STORE: 12, SWITCH: 13, BLEND2: 14, SYNC: 15 });

// Symbolic execution of the same program: which input records and bones feed
// each output vertex, with their weights. Used to build GPU linear-blend
// skinning data; numerically identical to runWiiSkinProgram except for the
// final s8 normal quantization (checked by tests against the direct run).
// weightScale: 128 for Black Ops (GQR6 u8 scale 7); World at War's weights
// are u8 scale 8 (each vertex's raw weights sum to 255), so 256.
export function traceWiiSkinProgram({ program, outputCount, inputCount, weights, weightScale = 128 }) {
  const prV = new DataView(program.buffer, program.byteOffset, program.byteLength);
  const slots = [0, 1, 2].map(() => new Array(256).fill(null)), out = Array.from({ length: outputCount }, () => []);
  let pc = 0, src = 0, dst = 0, loadSlot = 0, procSlot = 0, cur = 0, wp = 0, wrOut = false, wr = 0, A = 0, B = 0, steps = 0;
  const u16 = () => { const v = prV.getUint16(pc); pc += 2; return v; };
  const take = () => { const rec = slots[procSlot][cur]; if (!rec || rec.input === undefined) throw new Error('Skin trace read an unloaded record.'); cur++; return rec.input; };
  const write = influences => { if (wrOut) out[wr] = influences; else slots[procSlot][wr] = { influences }; wr++; };
  for (;;) {
    if (++steps > 100000) throw new Error('Skin trace did not terminate.');
    const op = u16();
    if (op === 10) break;
    if (op > 15 || op === 0 || op === 1) { const p = u16(); A = p >> 8; B = p & 0xff; continue; }
    if (op === 2) { A = u16() & 0xff; continue; } if (op === 3) { B = u16() & 0xff; continue; }
    if (op === 4 || op === 5) { const n = u16(), bone = op === 4 ? A : B; for (let i = 0; i < n; i++) write([{ bone, weight: 1, input: take() }]); continue; }
    if (op === 6 || op === 14) { const n = u16(); for (let i = 0; i < n; i++) { const w0 = weights[wp] / weightScale, w1 = weights[wp + 1] / weightScale, input = take(); write([{ bone: A, weight: w0, input }, { bone: B, weight: w1, input }]); wp += 2; } continue; }
    if (op >= 7 && op <= 9) {
      const n = u16();
      for (let i = 0; i < n; i++) {
        const w0 = weights[wp] / weightScale, w1 = weights[wp + 1] / weightScale, index = (weights[wp + 2] << 8) | weights[wp + 3], input = take();
        const add = op === 7 ? [{ bone: A, weight: w1, input }] : op === 8 ? [{ bone: B, weight: w1, input }] : [{ bone: A, weight: w0, input }, { bone: B, weight: w1, input }];
        out[index] = [...out[index], ...add]; wrOut = true; wr = index; wp += 4;
      }
      continue;
    }
    if (op === 11) { const blocks = u16(); for (let k = 0; k < 256; k++) slots[loadSlot][k] = k < blocks * 2 ? { input: src / 16 + k } : null; src += blocks * 32; loadSlot = (loadSlot + 1) % 3; continue; }
    if (op === 12) { const blocks = u16(); for (let k = 0; k < blocks * 2; k++) { const i = dst / 16 + k; if (i < outputCount) { const e = slots[procSlot][k]; out[i] = e?.influences ? [...e.influences] : e?.input !== undefined ? [{ raw: true, bone: -1, weight: 1, input: e.input }] : []; } } dst += blocks * 32; continue; }
    if (op === 13) { procSlot = (procSlot + 1) % 3; cur = 0; wrOut = false; wr = 0; continue; }
    if (op === 15) { u16(); continue; }
    throw new Error(`Unknown skin opcode ${op}.`);
  }
  // A raw (stored but never transformed) record is DMA padding; the caller
  // must confirm no triangle references it before using the trace.
  if (out.some(list => !list.length || list.some(e => e.input >= inputCount) || list.some(e => e.raw) && list.length > 1)) throw new Error('Skin trace left an output vertex without valid influences.');
  return out;
}

// input: Uint8Array of 16-byte records (big-endian, as stored on disc).
// weights: Uint8Array (u8 pairs; accumulate entries are [w0,w1,idxHi,idxLo]).
// program: Uint8Array of big-endian u16. matrices: Float32Array(bones * 16).
// Returns Float32Array(outputCount * 6): x,y,z,nx,ny,nz per output vertex.
export function runWiiSkinProgram({ input, weights, program, outputCount, matrices, weightScale = 128 }) {
  const inV = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const prV = new DataView(program.buffer, program.byteOffset, program.byteLength);
  const buffers = [0, 1, 2].map(() => new Uint8Array(BUFFER_BYTES)), bufV = buffers.map(b => new DataView(b.buffer));
  const out = new Uint8Array(outputCount * 16), outV = new DataView(out.buffer);
  const boneCount = matrices.length / 16;
  // r22 (read cursor, always in the processing buffer) and r21 (write cursor:
  // processing buffer, or output memory after an accumulate) are distinct.
  let pc = 0, src = 0, dst = 0, loadSlot = 0, procSlot = 0, cur = 0, wp = 0, steps = 0, wrOut = false, wr = 0;
  const writeView = () => wrOut ? outV : bufV[procSlot];
  const writeNext = v => { if (!wrOut && wr + 16 > BUFFER_BYTES || wrOut && wr + 16 > out.length) throw new Error('Skin write cursor out of range.'); writeRecord(writeView(), wr, v); wr += 16; };
  let A = 0, B = 0; // matrix offsets (floats)
  const u16 = () => { if (pc + 2 > program.length) throw new Error('Skin program ran past its end.'); const v = prV.getUint16(pc); pc += 2; return v; };
  const bone = index => { if (index >= boneCount) throw new Error(`Skin program references bone ${index} of ${boneCount}.`); return index * 16; };
  // Vertex/normal transform exactly as the ps_madds sequence orders it.
  const readRecord = (view, offset) => [view.getFloat32(offset), view.getFloat32(offset + 4), view.getFloat32(offset + 8), view.getInt8(offset + 12) / 64, view.getInt8(offset + 13) / 64, view.getInt8(offset + 14) / 64];
  const xf = (m, r) => [
    matrices[m] * r[0] + matrices[m + 4] * r[1] + matrices[m + 8] * r[2] + matrices[m + 12],
    matrices[m + 1] * r[0] + matrices[m + 5] * r[1] + matrices[m + 9] * r[2] + matrices[m + 13],
    matrices[m + 2] * r[0] + matrices[m + 6] * r[1] + matrices[m + 10] * r[2] + matrices[m + 14],
    matrices[m] * r[3] + matrices[m + 4] * r[4] + matrices[m + 8] * r[5],
    matrices[m + 1] * r[3] + matrices[m + 5] * r[4] + matrices[m + 9] * r[5],
    matrices[m + 2] * r[3] + matrices[m + 6] * r[4] + matrices[m + 10] * r[5],
  ];
  // psq_st with s8 scale 6 saturates; positions stay float32.
  const s8 = v => Math.max(-128, Math.min(127, Math.trunc(v * 64)));
  const writeRecord = (view, offset, v) => { view.setFloat32(offset, v[0]); view.setFloat32(offset + 4, v[1]); view.setFloat32(offset + 8, v[2]); view.setInt8(offset + 12, s8(v[3])); view.setInt8(offset + 13, s8(v[4])); view.setInt8(offset + 14, s8(v[5])); };
  const nextInput = () => { if (cur + 16 > BUFFER_BYTES) throw new Error('Skin program overran a locked-cache buffer.'); const r = readRecord(bufV[procSlot], cur); return r; };
  const weightPair = () => { if (wp + 2 > weights.length) throw new Error('Skin weights exhausted.'); return [weights[wp] / weightScale, weights[wp + 1] / weightScale]; };
  const accumulate = (combine) => {
    const count = u16();
    for (let i = 0; i < count; i++) {
      const [w0, w1] = weightPair(), index = (weights[wp + 2] << 8) | weights[wp + 3];
      if (index >= outputCount) throw new Error('Skin accumulate index out of range.');
      const r = nextInput(), prior = readRecord(outV, index * 16), add = combine(r, w0, w1);
      writeRecord(outV, index * 16, prior.map((n, k) => n + add[k]));
      wrOut = true; wr = index * 16; cur += 16; wp += 4;
    }
  };
  for (;;) {
    if (++steps > 100000) throw new Error('Skin program did not terminate.');
    const op = u16();
    if (op === SKIN_OPS.END) break;
    if (op > 15 || op === 0 || op === 1 || op === 10) { const pair = u16(); A = bone(pair >> 8); B = bone(pair & 0xff); continue; }
    switch (op) {
      case SKIN_OPS.LOAD_A: A = bone(u16() & 0xff); break;
      case SKIN_OPS.LOAD_B: B = bone(u16() & 0xff); break;
      case SKIN_OPS.RIGID_A: case SKIN_OPS.RIGID_B: {
        const m = op === SKIN_OPS.RIGID_A ? A : B, count = u16();
        for (let i = 0; i < count; i++) { const r = nextInput(); writeNext(xf(m, r)); cur += 16; }
        break;
      }
      case SKIN_OPS.BLEND: case SKIN_OPS.BLEND2: {
        const count = u16();
        for (let i = 0; i < count; i++) {
          const [w0, w1] = weightPair(), r = nextInput(), a = xf(A, r), b = xf(B, r);
          writeNext(a.map((n, k) => n * w0 + b[k] * w1)); cur += 16; wp += 2;
        }
        break;
      }
      case SKIN_OPS.ACCUM_A: accumulate((r, w0, w1) => xf(A, r).map(n => n * w1)); break;
      case SKIN_OPS.ACCUM_B: accumulate((r, w0, w1) => xf(B, r).map(n => n * w1)); break;
      case SKIN_OPS.ACCUM_AB: accumulate((r, w0, w1) => { const a = xf(A, r), b = xf(B, r); return a.map((n, k) => n * w0 + b[k] * w1); }); break;
      case SKIN_OPS.DMA_LOAD: {
        const blocks = u16(), bytes = blocks * 32;
        if (bytes > BUFFER_BYTES || src + bytes > input.length + 32) throw new Error('Skin DMA load out of range.');
        buffers[loadSlot].fill(0); buffers[loadSlot].set(input.subarray(src, Math.min(input.length, src + bytes)));
        src += bytes; loadSlot = (loadSlot + 1) % 3; break;
      }
      case SKIN_OPS.DMA_STORE: {
        const blocks = u16(), bytes = blocks * 32;
        if (bytes > BUFFER_BYTES) throw new Error('Skin DMA store out of range.');
        const n = Math.min(bytes, out.length - dst); if (n > 0) out.set(buffers[procSlot].subarray(0, n), dst);
        dst += bytes; break;
      }
      case SKIN_OPS.SWITCH: procSlot = (procSlot + 1) % 3; cur = 0; wrOut = false; wr = 0; break;
      case SKIN_OPS.SYNC: u16(); break;
      default: throw new Error(`Unknown skin opcode ${op}.`);
    }
  }
  const result = new Float32Array(outputCount * 6);
  for (let i = 0; i < outputCount; i++) result.set(readRecord(outV, i * 16), i * 6);
  return { vertices: result, inputConsumed: src, outputStored: dst, weightsConsumed: wp };
}
