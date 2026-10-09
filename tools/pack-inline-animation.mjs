// Repack an inline (zone-resident) XAnimParts into the retail stream layout
// so the translated binder/sampler can evaluate it exactly like a streamed
// clip. The arrays come from the original DB loader's resolved XAnimParts
// (pointers at +68..+96, deltaPart at +104); the header is the zone record's
// own 108 bytes. The binder verifies every array pointer and the consumed
// length against readWiiAnimationStreamLayout, so a wrong pack fails closed.
import { WII_XANIM_BYTES, readWiiAnimationStreamLayout } from '../web/runtime/wii-animation.mjs';

const ARRAYS = [['bones', 68, 2], ['dataByte', 72, 1], ['dataShort', 76, 2], ['dataInt', 80, 4], ['randomByte', 88, 1], ['randomShort', 84, 2], ['randomInt', 92, 4], ['indices', 96, 0]];

export function packInlineAnimation(memory, assetAddress, zoneHeader, animation) {
  const u32 = a => { const b = memory.view(a, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
  const u16 = a => { const b = memory.view(a, 2); return (b[0] << 8) | b[1]; };
  const counts = { bones: animation.numBones, ...animation.counts }, indexBytes = animation.numFrames < 256 ? 1 : 2;
  const chunks = [Uint8Array.from(zoneHeader.subarray(0, WII_XANIM_BYTES))];
  let length = WII_XANIM_BYTES;
  const push = bytes => { chunks.push(bytes); length += bytes.length; const pad = Math.ceil(length / 4) * 4 - length; if (pad) { chunks.push(new Uint8Array(pad)); length += pad; } };
  for (const [name, field, width] of ARRAYS) {
    const count = counts[name], bytes = count * (width || indexBytes);
    // Stream "bones" are indices into the zone bone-name list: identity for inline clips.
    if (name === 'bones') { const b = new Uint8Array(bytes); for (let i = 0; i < count; i++) { b[i * 2] = i >> 8; b[i * 2 + 1] = i & 255; } push(b); continue; }
    push(bytes ? memory.view(u32(assetAddress + field), bytes).slice() : new Uint8Array(0));
  }
  if (animation.flagsWord & 4) {
    const delta = u32(assetAddress + 104), transAddress = u32(delta), quatAddress = u32(delta + 4);
    const head = new Uint8Array(8); if (transAddress) head.fill(255, 0, 4); if (quatAddress) head.fill(255, 4, 8); push(head);
    if (transAddress) {
      const size = u16(transAddress);
      if (size === 0) push(memory.view(transAddress, 16).slice());
      else {
        const count = size + 1, small = memory.view(transAddress + 2, 1)[0] !== 0, header = memory.view(transAddress, 32 + count * indexBytes).slice();
        header.fill(0, 28, 32); // frames pointer is rebound by the retail binder
        push(header); push(memory.view(u32(transAddress + 28), count * 3 * (small ? 1 : 2)).slice());
      }
    }
    if (quatAddress) {
      const size = u16(quatAddress);
      if (size === 0) push(memory.view(quatAddress, 8).slice());
      else {
        const count = size + 1, header = memory.view(quatAddress, 8 + count * indexBytes).slice();
        header.fill(0, 4, 8);
        push(header); push(memory.view(u32(quatAddress + 4), count * 4).slice());
      }
    }
  }
  // PAK entries are 32-byte padded with at least the writer's pad block.
  const total = Math.ceil(length / 32) * 32 + (length % 32 ? 0 : 32), out = new Uint8Array(total);
  let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; }
  const layout = readWiiAnimationStreamLayout(out);
  if (layout.consumedBytes !== length) throw new Error(`Repacked ${animation.name} layout length ${layout.consumedBytes} differs from ${length}.`);
  return { payload: out, layout };
}
