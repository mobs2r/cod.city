// Shared Wii T5 GfxBrushModel layout used by native-world(.mp). Read only the
// resident bounds, not textures, model streams or graphics display lists.
export function readDedicatedBrushBounds(memory, worldAddress) {
  const view = (address, size) => { const b = memory.view(address, size); return new DataView(b.buffer, b.byteOffset, b.byteLength); };
  const world = view(worldAddress, 472), count = world.getUint32(464);
  if (!count || count > 4096) throw new Error('Invalid dedicated brush-model count.');
  const records = view(world.getUint32(468), count * 56);
  return Array.from({ length: count }, (_, index) => {
    const mins = [0, 1, 2].map(i => records.getFloat32(index * 56 + 24 + i * 4));
    const maxs = [0, 1, 2].map(i => records.getFloat32(index * 56 + 36 + i * 4));
    if (![...mins, ...maxs].every(Number.isFinite) || mins.some((n, i) => n > maxs[i])) throw new Error('Invalid dedicated brush bounds.');
    return { index, mins, maxs };
  });
}

export function brushAxis([pitch, yaw, roll]) {
  const r = Math.PI / 180, sp = Math.sin(pitch * r), cp = Math.cos(pitch * r), sy = Math.sin(yaw * r), cy = Math.cos(yaw * r), sr = Math.sin(roll * r), cr = Math.cos(roll * r);
  return { forward: [cp * cy, cp * sy, -sp], right: [-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp], up: [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp] };
}
