const MEM1_BASE = 0x80000000;
const MEM1_UNCACHED = 0xc0000000;
const MEM2_BASE = 0x90000000;
const MEM2_UNCACHED = 0xd0000000;

function data(value) {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function align(value, amount) {
  const boundary = amount || 4;
  return Math.ceil(value / boundary) * boundary;
}

function ensure(bytes, offset, length, label) {
  if (!Number.isInteger(offset) || offset < 0 || offset + length > bytes.length) throw new Error(`${label} is outside the executable image.`);
}

export class WiiAddressSpace {
  constructor({ mem1Bytes = 24 * 1024 * 1024, mem2Bytes = 64 * 1024 * 1024, mem1Offset = 0, mem2Offset = mem1Bytes, memory } = {}) {
    this.mem1Bytes = mem1Bytes;
    this.mem2Bytes = mem2Bytes;
    this.mem1Offset = mem1Offset;
    this.mem2Offset = mem2Offset;
    const requiredBytes = Math.max(mem1Offset + mem1Bytes, mem2Offset + mem2Bytes);
    const pages = Math.ceil(requiredBytes / 65536);
    this.memory = memory ?? new WebAssembly.Memory({ initial: pages, maximum: pages });
    if (this.memory.buffer.byteLength < requiredBytes) throw new Error("WebAssembly memory is smaller than Wii MEM1 + MEM2.");
  }

  get bytes() {
    return new Uint8Array(this.memory.buffer);
  }

  offset(address, length = 1) {
    const value = address >>> 0;
    let offset = -1;
    if (value < this.mem1Bytes) offset = this.mem1Offset + value;
    else if (value >= MEM1_BASE && value < MEM1_BASE + this.mem1Bytes) offset = this.mem1Offset + value - MEM1_BASE;
    else if (value >= MEM1_UNCACHED && value < MEM1_UNCACHED + this.mem1Bytes) offset = this.mem1Offset + value - MEM1_UNCACHED;
    else if (value >= MEM2_BASE && value < MEM2_BASE + this.mem2Bytes) offset = this.mem2Offset + value - MEM2_BASE;
    else if (value >= MEM2_UNCACHED && value < MEM2_UNCACHED + this.mem2Bytes) offset = this.mem2Offset + value - MEM2_UNCACHED;
    if (offset < 0 || offset + length > this.bytes.length) throw new Error(`Guest address 0x${value.toString(16)} is outside Wii RAM.`);
    return offset;
  }

  copy(address, source) {
    const bytes = data(source);
    this.bytes.set(bytes, this.offset(address, bytes.length));
  }

  clear(address, length) {
    this.bytes.fill(0, this.offset(address, length), this.offset(address, length) + length);
  }

  view(address, length) {
    const offset = this.offset(address, length);
    return this.bytes.subarray(offset, offset + length);
  }
}

export function parseDolImage(value) {
  const bytes = data(value);
  if (bytes.length < 0x100) throw new Error("DOL header is truncated.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sections = [];
  for (let index = 0; index < 18; index++) {
    const text = index < 7;
    const slot = text ? index : index - 7;
    const fileOffset = view.getUint32(text ? slot * 4 : 0x1c + slot * 4, false);
    const address = view.getUint32(text ? 0x48 + slot * 4 : 0x64 + slot * 4, false);
    const size = view.getUint32(text ? 0x90 + slot * 4 : 0xac + slot * 4, false);
    if (!size) continue;
    ensure(bytes, fileOffset, size, `DOL section ${index}`);
    sections.push({ index, kind: text ? "text" : "data", fileOffset, address, size });
  }
  return {
    sections,
    bssAddress: view.getUint32(0xd8, false),
    bssSize: view.getUint32(0xdc, false),
    entryPoint: view.getUint32(0xe0, false),
  };
}

export function loadDolImage(space, value) {
  const bytes = data(value);
  const dol = parseDolImage(bytes);
  for (const section of dol.sections) space.copy(section.address, bytes.subarray(section.fileOffset, section.fileOffset + section.size));
  if (dol.bssSize) space.clear(dol.bssAddress, dol.bssSize);
  return dol;
}

export function parseRelImage(value, baseAddress = 0x80800000) {
  const bytes = data(value);
  if (bytes.length < 0x4c) throw new Error("REL header is truncated.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const moduleId = view.getUint32(0, false);
  const sectionCount = view.getUint32(0x0c, false);
  const sectionTableOffset = view.getUint32(0x10, false);
  const version = view.getUint32(0x1c, false);
  const bssSize = view.getUint32(0x20, false);
  const relocationTableOffset = view.getUint32(0x24, false);
  const importTableOffset = view.getUint32(0x28, false);
  const importTableSize = view.getUint32(0x2c, false);
  const bssAlignment = view.getUint32(0x44, false) || 4;
  const fixSize = version >= 3 ? view.getUint32(0x48, false) : bytes.length;
  if (!sectionCount || sectionCount > 128) throw new Error("REL section count is invalid.");
  ensure(bytes, sectionTableOffset, sectionCount * 8, "REL section table");
  ensure(bytes, importTableOffset, importTableSize, "REL import table");
  if (!fixSize || fixSize > bytes.length) throw new Error("REL fix size is invalid.");
  let bssCursor = align((baseAddress >>> 0) + fixSize, bssAlignment);
  const sections = Array.from({ length: sectionCount }, (_, index) => {
    const rawOffset = view.getUint32(sectionTableOffset + index * 8, false);
    const fileOffset = rawOffset & 0xfffffffe;
    const size = view.getUint32(sectionTableOffset + index * 8 + 4, false);
    const executable = Boolean(rawOffset & 1);
    const bss = Boolean(size && !fileOffset && !executable);
    const address = bss ? bssCursor : ((baseAddress >>> 0) + fileOffset) >>> 0;
    if (bss) bssCursor = align(bssCursor + size, bssAlignment);
    else if (size) ensure(bytes, fileOffset, size, `REL section ${index}`);
    return { index, fileOffset, size, address, executable, bss };
  });
  const prologSection = bytes[0x30];
  const prologOffset = view.getUint32(0x34, false);
  return {
    moduleId, version, baseAddress: baseAddress >>> 0, bssSize, relocationTableOffset,
    importTableOffset, importTableSize, fixSize, sections,
    entryPoint: prologSection ? (sections[prologSection].address + prologOffset) >>> 0 : 0,
  };
}

function patchRelocation(view, fileOffset, patchAddress, type, target) {
  const current = () => view.getUint32(fileOffset, false);
  if (type === 0) return;
  if (type === 1) view.setUint32(fileOffset, target, false);
  else if (type === 2) view.setUint32(fileOffset, (current() & 0xfc000003) | (target & 0x03fffffc), false);
  else if (type === 3 || type === 4) view.setUint16(fileOffset, target & 0xffff, false);
  else if (type === 5) view.setUint16(fileOffset, target >>> 16, false);
  else if (type === 6) view.setUint16(fileOffset, (target + 0x8000) >>> 16, false);
  else if (type >= 7 && type <= 9) view.setUint32(fileOffset, (current() & 0xffff0003) | (target & 0xfffc), false);
  else if (type === 10) view.setUint32(fileOffset, (current() & 0xfc000003) | (((target - patchAddress) >>> 0) & 0x03fffffc), false);
  else if (type === 11) view.setUint32(fileOffset, (current() & 0xffff0003) | (((target - patchAddress) >>> 0) & 0xfffc), false);
  else throw new Error(`Unsupported REL relocation type ${type}.`);
}

export function loadRelImage(space, value, baseAddress = 0x80800000) {
  const input = data(value);
  const bytes = new Uint8Array(input);
  const rel = parseRelImage(bytes, baseAddress);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let relocationCount = 0;
  for (let entry = rel.importTableOffset; entry < rel.importTableOffset + rel.importTableSize; entry += 8) {
    const importedModule = view.getUint32(entry, false);
    let cursor = view.getUint32(entry + 4, false);
    let sourceSection = 0;
    let sourceOffset = 0;
    let ended = false;
    while (cursor + 8 <= bytes.length) {
      const delta = view.getUint16(cursor, false);
      const type = bytes[cursor + 2];
      const targetSection = bytes[cursor + 3];
      const addend = view.getUint32(cursor + 4, false);
      cursor += 8;
      if (type === 202) { sourceSection = targetSection; sourceOffset = 0; continue; }
      if (type === 203) { ended = true; break; }
      sourceOffset += delta;
      if (type === 201) continue;
      const source = rel.sections[sourceSection];
      if (!source || source.bss || !source.fileOffset || sourceOffset >= source.size) throw new Error("REL relocation patch is outside its source section.");
      let target;
      if (importedModule === 0) target = addend >>> 0;
      else if (importedModule === rel.moduleId) {
        const destination = rel.sections[targetSection];
        if (!destination) throw new Error("REL relocation targets an invalid section.");
        target = (destination.address + addend) >>> 0;
      } else throw new Error(`REL imports unavailable module ${importedModule}.`);
      const patchAddress = (source.address + sourceOffset) >>> 0;
      patchRelocation(view, source.fileOffset + sourceOffset, patchAddress, type, target);
      relocationCount++;
    }
    if (!ended) throw new Error(`REL relocation stream for module ${importedModule} is unterminated.`);
  }
  for (const section of rel.sections) {
    if (!section.size) continue;
    if (section.bss) space.clear(section.address, section.size);
    else space.copy(section.address, bytes.subarray(section.fileOffset, section.fileOffset + section.size));
  }
  return { ...rel, relocationCount };
}
