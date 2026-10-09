import test from 'node:test';
import assert from 'node:assert/strict';
import {preserveSharedCosmetics} from '../tools/shared-cosmetic-catalog.mjs';
test('rebuilding one donor preserves the merged cosmetics, provenance and universal compatibility',()=>{
  const current={schema:1,weapons:[{id:'actual-gun'}],images:[{id:'new',sha256:'new'}],finishes:[{id:'standard',available:true},{id:'new-finish',available:true}],sources:[{source:'bo',file:'a',sha256:'same'}]},prior={images:[{id:'new',sha256:'old'},{id:'other-donor'}],finishes:[{id:'standard',available:true},{id:'other-finish',available:true},{id:'missing-art',available:false}],sources:[{source:'bo',file:'a',sha256:'same'},{source:'waw',file:'b',sha256:'other'}],sharedCamos:{identity:'shared'}};
  const result=preserveSharedCosmetics(current,prior);assert.strictEqual(result,current);assert.equal(result.images.length,2);assert.equal(result.images[0].sha256,'new');assert.equal(result.sources.length,2);assert.equal(result.finishes.length,4);assert.equal(result.finishes[2].compatibility.fallback,'browser-cosmetic-bridge');assert.equal(result.finishes[3].available,false);assert.deepEqual(result.weapons,[{id:'actual-gun'}]);
  preserveSharedCosmetics(result,prior);assert.equal(result.images.length,2);assert.equal(result.finishes.length,4);assert.equal(result.sources.length,2);
});
