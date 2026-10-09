// WaW Wii resolved XAnimParts are 92 bytes, not the T5 108-byte record.
// Measured from Makin's DB-resident intro clips; no pose or playback claim.
export const T4_XANIM_BYTES = 92;
export function readNativeT4Animation(memory, address, stringForId) {
  const raw = memory.view(address, T4_XANIM_BYTES), v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const numFrames = v.getUint16(14), framerate = v.getFloat32(44), frequency = v.getFloat32(48);
  const boneCounts = [...raw.slice(18, 30)], numBones = boneCounts[11], notifyCount = raw[30];
  if (!Number.isFinite(framerate) || framerate <= 0 || framerate > 1000 || !Number.isFinite(frequency)
    || (numFrames ? Math.abs(frequency - framerate / numFrames) > .001 : frequency !== 0)) throw Error('Invalid WaW animation timing.');
  if (!numBones || boneCounts.some(n => n > numBones) || boneCounts.slice(0,7).reduce((a,b)=>a+b,0) !== numBones
    || boneCounts.slice(7,11).reduce((a,b)=>a+b,0) !== numBones) throw Error('Invalid WaW animation bone counts.');
  const read = (pointer, size) => {
    if (!pointer && size) throw Error('Missing WaW animation array.');
    const bytes = memory.view(pointer, size);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  };
  const bones = read(v.getUint32(52), numBones * 2), boneIds = Array.from({length:numBones}, (_,i)=>bones.getUint16(i*2));
  const boneNames = boneIds.map(stringForId);
  if (boneNames.some(n => typeof n !== 'string' || !n.length) || new Set(boneNames).size !== numBones) throw Error('Invalid WaW animation bone names.');
  const notifies = [];
  if (notifyCount) {
    const notes = read(v.getUint32(84), notifyCount * 8);
    for (let i=0;i<notifyCount;i++) {
      const name = stringForId(notes.getUint16(i*8)), time = notes.getFloat32(i*8+4);
      if (typeof name !== 'string' || !name.length || !Number.isFinite(time) || time < 0 || time > 1) throw Error(`Invalid WaW animation notify ${notes.getUint16(i*8)} (${name}) at ${time}.`);
      notifies.push({name,time,seconds:time*numFrames/framerate});
    }
  }
  return {numFrames, framerate, frequency, duration:numFrames/framerate, numBones, boneCounts, boneIds, boneNames, notifies};
}
