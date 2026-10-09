import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineMW3Images } from '../web/runtime/wii-ui-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { decodeReferencePNG } from '../tools/signin-icons.mjs';
import { validateWeaponBundle,loadCustomizationCatalog,validateSkinBindings,finishAvailable,configureMaskedFinish,configureOriginalSampler } from '../web/customization-preview.mjs';
import * as THREE from '../web/vendor/three/three.module.js';
import { normalizeCustomization,emblemSVG } from '../web/customization.mjs';
import { validatePlayerBundle } from '../web/player-preview.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
test('playercard transforms migrate old data, reject URLs, preserve tint/flip/opacity and hide layers',()=>{
  const v=normalizeCustomization({playercard:{name:'<x>Boss',clan:'!ILLLL',background:'https://bad'},emblem:{layers:[null,{shape:'star',asset:'https://bad',opacity:4,stretchX:99,flipX:true},{asset:'real-icon',opacity:.3,tint:true,color:'#112233',hidden:true}]}});
  assert.equal(v.playercard.name,'xBoss');assert.equal(v.playercard.clan,'ILLL');assert.equal(v.playercard.background,'');assert.equal(v.emblem.layers.length,2);assert.equal(v.emblem.layers[0].opacity,1);assert.equal(v.emblem.layers[0].stretchX,3);
  const assets=[{id:'real-icon',kind:'emblem',route:'/api/customization/files/real-icon'}];v.emblem.layers[1].hidden=false;
  const svg=emblemSVG(v,assets,'test');assert.match(svg,/scale\(-3 1\)/);assert.match(svg,/opacity="0.3"/);assert.match(svg,/test-tint-1/);assert.match(svg,/href="\/api\/customization\/files\/real-icon"/);assert.doesNotMatch(emblemSVG(v,[{...assets[0],route:'https://bad'}]),/<image/);
});
test('transparent downloaded legacy logos have real alpha and unchanged source hashes',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../web/assets/signin/downloads.json',import.meta.url)));
  for(const e of manifest.entries){const b=await readFile(new URL('../web/assets/signin/'+e.id+'.png',import.meta.url));assert.equal(hash(b),e.sha256);const d=decodeReferencePNG(b);assert.equal(d.channels,4);assert.ok(e.transparentPixels>0);}
});
test('prebuilt original M1911 rig and every card/icon/camo match recorded bytes, not placeholders',async t=>{
  let c;try{c=JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json',import.meta.url)));}catch(e){if(e.code==='ENOENT'){t.skip('Local asset bundle absent');return;}throw e;}
  assert.ok(c.weapons.length>=41);assert.ok(c.players.length>=10);assert.ok(c.images.length>=113);
  for(const p of c.players){const path=p.route.split('/').at(-1),bytes=await readFile(new URL('../.runtime/customization/'+path+'.json',import.meta.url));assert.equal(hash(bytes),p.sha256);const rig=validatePlayerBundle(JSON.parse(bytes));assert.equal(rig.name,p.id);assert.ok(rig.bones.length>50);assert.equal(normalizeCustomization({model:p.id}).model,p.id);for(const t of p.textures)assert.equal(hash(await readFile(new URL('../.runtime/customization/'+t.route.split('/').at(-1)+'.png',import.meta.url))),t.sha256);const bad=structuredClone(rig);bad.surfaces[0].skinIndex[0]=999;assert.throws(()=>validatePlayerBundle(bad),/mesh/);}
  assert.equal(c.finishes.find(f=>f.id==='pack-a-punch').provenance.image,'camo_packapunch_c');assert.equal(c.finishes.find(f=>f.id==='waw-pack-a-punch').available,false);
  assert.ok(c.finishes.filter(f=>f.available&&f.id!=='standard').length>=34);
  for(const e of c.images){const b=await readFile(new URL('../.runtime/customization/'+e.id+'.png',import.meta.url));assert.equal(hash(b),e.sha256);const d=decodeReferencePNG(b);assert.equal(hash(d.pixels),e.rgbaSha256);}
  const b=await readFile(new URL('../.runtime/customization/m1911.json',import.meta.url));assert.equal(hash(b),c.weapons[0].sha256);const rig=validateWeaponBundle(JSON.parse(b));assert.equal(rig.bindPose.length,10);assert.equal(rig.surfaces.reduce((n,s)=>n+s.triangleCount,0),3059);assert.throws(()=>validateWeaponBundle({...rig,parents:[99]}),/rig/);
  const bad=structuredClone(rig);bad.surfaces[0].boneIndex=999;assert.throws(()=>validateWeaponBundle(bad),/surface/);
});
test('MW3 card art comes from actual Wii UI GX pixels',async t=>{
  let original;try{original=await readFile(new URL('../.runtime/host/SM8E52/DATA/files/ui_mp.ff',import.meta.url));}catch(e){if(e.code==='ENOENT'){t.skip('Local Wii source absent');return;}throw e;}
  const bytes=inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset)),images=findInlineMW3Images(bytes),title=images.find(i=>i.name==='cardtitle_camo_default');assert.ok(title);assert.deepEqual([title.width,title.height],[240,48]);
  const d=decodeReferencePNG(await readFile(new URL('../.runtime/customization/sm8e52-cardtitle_camo_default.png',import.meta.url)));
  assert.deepEqual([...d.pixels],[...decodeGXTexture(bytes.subarray(title.dataOffset,title.dataOffset+title.dataBytes),title.width,title.height,title.format)]);
});
test('catalog loader rejects failures and malformed catalog without fabricating assets',async()=>{
  await assert.rejects(loadCustomizationCatalog(async()=>({ok:false})),/unavailable/);
  await assert.rejects(loadCustomizationCatalog(async()=>({ok:true,json:async()=>({schema:1,images:[]})})),/Invalid/);
});
test('shared finishes work without masks; source masks remain validated and missing artwork stays unavailable',()=>{
  const mask={surfaceIndex:1,textureIndex:0,maskRoute:'/api/customization/files/real-mask',maskSha256:'a'.repeat(64),semantic:14,uvSet:0,maskChannel:'r'};
  const gun={textures:[{}],skinBindings:[mask]},finish={id:'pack-a-punch',available:true,route:'/api/customization/files/real-pap',sha256:'b'.repeat(64)};
  assert.equal(validateSkinBindings(gun,2).length,1);assert.equal(finishAvailable(gun,finish),true);assert.equal(finishAvailable({skinBindings:[]},finish),true);assert.equal(finishAvailable(gun,{...finish,available:false}),false);assert.equal(finishAvailable(null,finish),false);
  for(const mutate of [b=>b.surfaceIndex=2,b=>b.textureIndex=1,b=>b.semantic=3,b=>b.uvSet=1,b=>b.maskRoute='https://bad']){const b=structuredClone(mask);mutate(b);assert.throws(()=>validateSkinBindings({...gun,skinBindings:[b]},2));}
  assert.throws(()=>validateSkinBindings({...gun,skinBindings:[mask,mask]},2));
  const material={},paint={},originalMask={},shader={uniforms:{},fragmentShader:'#include <map_fragment>'};configureMaskedFinish(material,paint,originalMask);material.onBeforeCompile(shader);
  assert.strictEqual(shader.uniforms.cityPaintMask.value,originalMask);assert.strictEqual(shader.uniforms.cityFinish.value,paint);assert.match(shader.fragmentShader,/paintAmount/);assert.match(shader.fragmentShader,/#include <map_fragment>/);
  const fallback={},unmasked={uniforms:{},fragmentShader:'#include <map_fragment>'};configureMaskedFinish(fallback,paint);fallback.onBeforeCompile(unmasked);assert.match(unmasked.fragmentShader,/paintAmount=1.0/);assert.doesNotMatch(unmasked.fragmentShader,/texture2D\(cityPaintMask/);assert.match(unmasked.fragmentShader,/paintColor\*atlasDetail/);assert.match(unmasked.fragmentShader,/paintAmount\*0.94/);
});
test('original 0x14 material sampler repeats negative/out-of-range UVs instead of smearing atlas edges',()=>{
  const texture=configureOriginalSampler(THREE,{},20);assert.equal(texture.wrapS,THREE.RepeatWrapping);assert.equal(texture.wrapT,THREE.RepeatWrapping);assert.equal(texture.anisotropy,4);assert.equal(texture.minFilter,THREE.LinearMipmapLinearFilter);
  configureOriginalSampler(THREE,texture,0x60|2);assert.equal(texture.wrapS,THREE.ClampToEdgeWrapping);assert.equal(texture.wrapT,THREE.ClampToEdgeWrapping);assert.equal(texture.minFilter,THREE.LinearFilter);
  assert.throws(()=>configureOriginalSampler(THREE,{},-1));assert.throws(()=>configureOriginalSampler(THREE,{},256));
});
