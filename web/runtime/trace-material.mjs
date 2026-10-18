// The retail trace_t stores a material name the bullet code never read.
// Black Ops layout used by CM_BoxTrace: normal at +0, fraction at +16,
// surfaceFlags at +20, contents at +24, then a material name pointer at +28
// (either the C string itself or a material record whose first field is that
// name). Surface flags stay flags; they are not a material id.

const MIN = 0x80000000, MAX = 0x94000000;

function cstring(memory, address) {
  if (!Number.isInteger(address) || address < MIN || address >= MAX) return '';
  let bytes;
  try { bytes = memory.view(address, 64); } catch { return ''; }
  const end = bytes.indexOf(0);
  if (end < 3 || end > 48) return '';
  let text = '';
  for (let i = 0; i < end; i++) {
    const c = bytes[i];
    if (c < 0x20 || c > 0x7e) return '';
    text += String.fromCharCode(c);
  }
  return /^[A-Za-z0-9_./$ -]+$/.test(text) ? text : '';
}

export function readTraceMaterial(memory, result) {
  try {
    const ptr = result.getUint32(28) >>> 0;
    const direct = cstring(memory, ptr);
    if (direct) return direct;
    if (ptr < MIN || ptr >= MAX) return '';
    const head = memory.view(ptr, 4);
    const inner = new DataView(head.buffer, head.byteOffset, 4).getUint32(0) >>> 0;
    return cstring(memory, inner);
  } catch { return ''; }
}
