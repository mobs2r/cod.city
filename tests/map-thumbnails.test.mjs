import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mapPreview, mapThumbnailUrl, mapPickerMarkup, MAP_PREVIEWS } from '../web/map-previews.mjs';
import { decodeMapThumbnail, createMapThumbnails } from '../runtime/map-thumbnails.mjs';

test('map art uses original Nuketown for the labelled remix and never invents missing images',()=>{
  assert.equal(mapPreview('SC7E52:zm_nuketown').image,'loadscreen_mp_nuked');
  assert.equal(mapPreview('SC7E52:mp_mountain').image,'loadscreen_mp_mountain');
  for(const bad of ['__proto__','constructor','https://example.com','../../secret','SC7E52:missing']) assert.equal(mapThumbnailUrl(bad),null);
  const html=mapPickerMarkup([{id:'SC7E52:zm_nuketown',name:'Nuketown Remix'},{id:'x',name:'<img onerror=bad>'}],'SC7E52:zm_nuketown');
  assert.match(html,/aria-pressed="true"/);assert.match(html,/\/api\/map-thumbnail\/SC7E52%3Azm_nuketown/);
  assert.match(html,/&lt;img onerror=bad&gt;/);assert.doesNotMatch(html,/<img onerror/);
});
test('thumbnail requests coalesce and failed reads retry without accepting arbitrary routes',async()=>{
  let reads=0;const service=createMapThumbnails({readSource:async()=>{reads++;if(reads===1)throw Error('temporary');return Buffer.from('source');},decode:()=>Buffer.from('png')});
  await assert.rejects(service.image('SC7E52:mp_nuked'),/temporary/);
  await Promise.all([service.image('SC7E52:mp_nuked'),service.image('SC7E52:mp_nuked')]);assert.equal(reads,2);
  await assert.rejects(service.image('../secret'),/Unknown/);assert.equal(reads,2);
});
test('original map art decodes to bounded PNGs for every prepared map',async context=>{
  const base=process.env.CODCITY_TEST_ASSETS;
  if(!base)return context.skip('Set CODCITY_TEST_ASSETS to the prepared local runtime.');
  for(const descriptor of Object.values(MAP_PREVIEWS)){
    const bytes=await readFile(`${base}/host/${descriptor.disc}/DATA/files/${descriptor.file}`), png=decodeMapThumbnail(bytes,descriptor);
    assert.equal(png.subarray(1,4).toString(),'PNG');assert.ok(png.readUInt32BE(16)<=320);assert.ok(png.readUInt32BE(20)<=240);
  }
});
