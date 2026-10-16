import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditorAssetFetch } from '../web/editor-assets.mjs';
import { loadCustomizationCatalog } from '../web/customization-preview.mjs';
test('editor coalesces asset downloads and uses only the preview proxy for public models', async () => {
  let calls=0;
  const asset=createEditorAssetFetch({preview:()=>true,fetchImpl:async(url)=>{calls++;assert.equal(url,'/api/backpack-preview/file?route=%2Fapi%2Fcustomization%2Ffiles%2Fmodel');return new Response('model');}});
  const [a,b]=await Promise.all([asset('/api/customization/files/model'),asset('/api/customization/files/model')]);
  assert.equal(await a.text(),'model');assert.equal(await b.text(),'model');assert.equal(calls,1);
  assert.equal(await (await asset('/api/customization/files/model')).text(),'model');assert.equal(calls,1);
});
test('failed loads are retryable and the cache evicts oversized assets', async()=>{
  let calls=0,fail=true;
  const asset=createEditorAssetFetch({maxBytes:2,fetchImpl:async()=>{calls++;return new Response('large',{status:fail?503:200});}});
  await assert.rejects(asset('/one'));fail=false;await asset('/one');await asset('/two');await asset('/one');assert.equal(calls,4);
});
test('hosted editor falls back to validated preview catalog; local catalog stays preferred', async()=>{
  const paths=[],catalog={schema:1,images:[],weapons:[],players:[],finishes:[]};
  const result=await loadCustomizationCatalog(async route=>{paths.push(route);return route==='/api/customization/catalog'?{ok:false}:{ok:true,json:async()=>structuredClone(catalog)};});
  assert.equal(result.previewFeed,true);assert.deepEqual(paths,['/api/customization/catalog','/api/backpack-preview/catalog']);
  assert.equal((await loadCustomizationCatalog(async()=>({ok:true,json:async()=>structuredClone(catalog)}))).previewFeed,false);
});
