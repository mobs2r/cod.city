import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNativeWorldLods, T4_WORLD_LOD, T5_WORLD_LOD } from '../web/runtime/native-world.mjs';
import { hiddenWorldLodSurfaces } from '../web/game/kino-renderer.mjs';

function fixture(L = T5_WORLD_LOD) {
  const bytes = new Uint8Array(4096), v = new DataView(bytes.buffer), w = 128;
  v.setUint32(w+L.staticCount,5); v.setUint32(w+L.count,1); v.setUint32(w+L.chains,1200); v.setUint32(w+L.infoCount,2); v.setUint32(w+L.infos,1300); v.setUint32(w+L.indexCount,3); v.setUint32(w+L.indices,1400); v.setUint32(w+L.sorted,1500);
  v.setUint32(1216,0); v.setUint16(1220,2);
  v.setFloat32(1300,0); v.setUint32(1304,0); v.setUint16(1308,2);
  v.setFloat32(1300+L.infoStride,2200); v.setUint32(1304+L.infoStride,2); v.setUint16(1308+L.infoStride,1);
  [2,0,1].forEach((n,i)=>v.setUint32(1400+i*4,n));
  [4,3,1,0,2].forEach((n,i)=>v.setUint16(1500+i*2,n));
  return {v,w,memory:{view:(p,n)=>{if(!p || p+n>bytes.length)throw Error('Bad fixture range');return bytes.subarray(p,p+n);}}};
}
test('Wii world LOD uses 16-byte info stride and sorted surface indirection',()=>{
  const f=fixture(), chains=readNativeWorldLods(f.memory,f.w,5);
  assert.deepEqual(chains,[{origin:[0,0,0],levels:[{distance:0,surfaceIds:[1,4]},{distance:2200,surfaceIds:[3]}]}]);
  assert.deepEqual([...hiddenWorldLodSurfaces(chains)],[3]);
});
test('WaW Wii world LOD uses its own header and 12-byte info records',()=>{
  const f=fixture(T4_WORLD_LOD), chains=readNativeWorldLods(f.memory,f.w,5,T4_WORLD_LOD);
  assert.deepEqual(chains,[{origin:[0,0,0],levels:[{distance:0,surfaceIds:[1,4]},{distance:2200,surfaceIds:[3]}]}]);
  assert.deepEqual([...hiddenWorldLodSurfaces(chains)],[3]);
  f.v.setUint16(1320,4);
  assert.throws(()=>readNativeWorldLods(f.memory,f.w,5,T4_WORLD_LOD),/LOD level/);
});
test('LOD filtering preserves shared high-detail surfaces and maps without chains',()=>{
  assert.deepEqual([...hiddenWorldLodSurfaces([{levels:[{surfaceIds:[1,2]},{surfaceIds:[2,3]}]}])],[3]);
  assert.equal(hiddenWorldLodSurfaces().size,0);
  const f=fixture();f.v.setUint32(f.w+884,0);assert.deepEqual(readNativeWorldLods(f.memory,f.w,5),[]);
});
test('brush LOD references beyond the static sorted range remain direct',()=>{
  const f=fixture(); f.v.setUint32(f.w+692,2);
  f.v.setUint32(1408,4);
  assert.deepEqual(readNativeWorldLods(f.memory,f.w,5)[0].levels.map(l=>l.surfaceIds),[[2,4],[4]]);
});
test('LOD reader rejects invalid counts, chain ranges and sorted indices',()=>{
  for(const corrupt of [f=>f.v.setUint32(f.w+884,5000),f=>f.v.setUint16(1220,3),f=>f.v.setFloat32(1316,NaN),f=>f.v.setUint32(1320,3),f=>f.v.setUint32(1400,5),f=>f.v.setUint16(1504,5)]){
    const f=fixture();corrupt(f);assert.throws(()=>readNativeWorldLods(f.memory,f.w,5));
  }
});
