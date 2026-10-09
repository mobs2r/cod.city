import test from 'node:test';
import assert from 'node:assert/strict';
import {readNativeT4Animation} from '../web/runtime/native-t4-animation.mjs';

function fixture() {
  const bytes = new Uint8Array(256), v = new DataView(bytes.buffer);
  v.setUint16(14, 120); v.setFloat32(44,30); v.setFloat32(48,.25);
  bytes[18] = 2; bytes[28] = 2; bytes[29] = 2; bytes[30] = 2;
  v.setUint32(52,128); v.setUint16(128,1); v.setUint16(130,2);
  v.setUint32(84,144);
  v.setUint16(144,3); v.setFloat32(148,.5); v.setUint16(152,4); v.setFloat32(156,1);
  const memory = {view(a,n) { if (a<0 || a+n>bytes.length) throw Error('Out of bounds'); return bytes.subarray(a,a+n); }};
  const strings = id => [null,'tag_origin','tag_player','rescue','end'][id];
  return {bytes,v,read:()=>readNativeT4Animation(memory,0,strings)};
}
test('WaW intro timing, camera bone and notifies use the 92-byte T4 layout', () => {
  const a = fixture().read();
  assert.equal(a.duration,4); assert.deepEqual(a.boneNames,['tag_origin','tag_player']);
  assert.deepEqual(a.notifies.map(n=>[n.name,n.seconds]),[['rescue',2],['end',4]]);
});
test('WaW animation metadata rejects corrupt timing, bones, names and notify ranges', () => {
  for (const corrupt of [f=>f.v.setFloat32(44,0),f=>f.v.setFloat32(48,1),f=>f.bytes[18]=3,
    f=>f.v.setUint32(52,0),f=>f.v.setUint16(128,999),f=>f.v.setUint16(130,1),
    f=>f.v.setUint32(84,250),f=>f.v.setFloat32(148,1.1),f=>f.v.setFloat32(148,NaN)]) {
    const f = fixture(); corrupt(f); assert.throws(f.read);
  }
});
