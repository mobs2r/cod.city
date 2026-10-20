import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from '../web/vendor/three/three.module.js';
import {splitPlayerParts,firstPersonParts} from '../web/player-parts.mjs';
import {retargetPlayerHead,fitHoodedHead} from '../web/player-heads.mjs';
import {humanEyeCoordinates,configureHumanEyes} from '../web/player-eyes.mjs';
import {normalizeCustomization} from '../web/customization.mjs';
import {operatorAppearance,visualPerks,OPERATOR_BODY} from '../web/game/operator-state.mjs';
import {coopStateMessage,readCoopState} from '../web/game/coop-session.mjs';
import {projectPreviewHead} from '../runtime/preview-heads.mjs';
import {zombieEyeMaterial,configureZombieEyes,ZOMBIE_EYE_COLOR} from '../web/game/zombie-eyes.mjs';
import {resolveWeaponCosmetic} from '../web/weapon-cosmetics.mjs';
import {createProceduralFinishTexture,proceduralFinish} from '../web/procedural-finishes.mjs';
import {lockerWeaponThumbnail} from '../web/locker-menu.mjs';
function surface(bone,z,material='sc/mtl_mp_usa_cia_camo'){
 return {material,textureIndex:0,positions:[0,0,z,1,0,z,0,1,z+1],normals:[1,0,0,1,0,0,1,0,0],uvs:[0,0,1,0,0,1],skinIndex:[bone,0,0,0,bone,0,0,0,bone,0,0,0],skinWeight:[1,0,0,0,1,0,0,0,1,0,0,0]};
}
test('lips and eyebrows remain skin; independent clothing regions never recolor the face',()=>{
 const bundle={bones:['j_spine4','j_brow_le','j_lip_top_ri','j_ankle_ri','j_knee_le'],surfaces:[surface(1,64),surface(2,62),surface(0,50),surface(3,3),surface(4,18)]};
 const parts=splitPlayerParts(bundle);assert.deepEqual(parts.map(s=>s.part),['skin','skin','gear','boots','uniform']);
 const source=parts.filter(p=>p.part==='skin').flatMap(p=>p.positions);assert.deepEqual(source,bundle.surfaces.slice(0,2).flatMap(p=>p.positions));
});
test('head cosmetics retain donor proportions and original source; all vertices follow only head bone',()=>{
 const donor={bones:['j_head','j_jaw'],bind:[[0,0,0,1,0,0,60],[0,0,0,1,0,0,57]]},target={bones:['j_head'],bind:[[0,0,0,1,0,0,62]]},part=surface(1,60),before=JSON.stringify(part);
 const out=retargetPlayerHead(THREE,[part],donor,target)[0];assert.deepEqual(out.positions,[0,0,62,1,0,62,0,1,63]);assert.deepEqual(out.skinIndex,Array(12).fill(0));assert.equal(JSON.stringify(part),before);
});
test('local body excludes head, hood, arms and chest without altering remote third-person geometry',()=>{
 const bundle={bones:['j_head','j_knee_ri','j_ankle_ri','j_spine4']},parts=[{...surface(0,64),part:'skin'},{...surface(3,61),part:'hood'},{...surface(3,50),part:'uniform'},{...surface(1,22),part:'pants'},{...surface(2,5),part:'boots'}],before=JSON.stringify(parts);
 assert.deepEqual(firstPersonParts(parts,bundle).map(p=>p.part),['pants','boots']);assert.equal(JSON.stringify(parts),before);
});
test('separate pants/boots, head and hood settings survive normalization without title/account grants',()=>{
 const a=normalizeCustomization({model:'c_rus_spet_mp_body_standard',hood:false,accessoryColors:{pants:{tint:'#123456'},boots:{tint:'#abcdef'}}});
 assert.equal(a.head,'c_rus_spet_mp_body_standard');assert.equal(a.hood,true);assert.equal(a.accessoryColors.pants.tint,'#123456');assert.equal(a.accessoryColors.boots.tint,'#abcdef');
 assert.equal(operatorAppearance({...a,cape:{style:'invalid'}}).model,OPERATOR_BODY);assert.equal(operatorAppearance({cape:{style:'invalid'}}).cape.style,'none');
});
test('co-op belt payload carries only known completed perks and bounded cosmetic state; no gameplay grants',()=>{
 const state=coopStateMessage({pos:[0,0,0],appearance:{model:'other',head:'<script>',accountVerified:true,weaponSkins:{a:'secret'}},perks:['specialty_armorvest','specialty_armorvest','specialty_quickrevive','arbitrary',{},null]});
 assert.deepEqual(state.perks,['specialty_armorvest','specialty_quickrevive']);assert.equal(state.appearance.model,OPERATOR_BODY);assert.ok(JSON.stringify(state).length<4096);assert.doesNotMatch(JSON.stringify(state),/script|secret|accountVerified/);
 assert.deepEqual(readCoopState(state).perks,state.perks);assert.deepEqual(visualPerks(['specialty_armorvest']),['specialty_armorvest']);assert.deepEqual(visualPerks([]),[]);
});
function headFixture(){
 const bytes=Buffer.alloc(4+9*4+9*4+6*4);bytes.set([255,200,120,255]);new Float32Array(bytes.buffer,bytes.byteOffset+4,9).set([0,0,60,1,0,60,0,1,61]);
 return {bytes,meta:{schema:1,name:'c_ger_zombie_head1',skeleton:{bones:['j_head'],bind:[[0,0,0,1,0,0,60]]},images:[{id:1,width:1,height:1,rgba:{offset:0,bytes:4}}],surfaces:[{kind:'rigid',corners:[[0],[1],[2]],triBone:[0],positions:{offset:4,bytes:36},normals:{offset:40,bytes:36},uvs:{offset:76,bytes:24},material:{name:'head',textures:[{nameHash:2695565377,imageId:1}]}}]}};
}
test('head-only preview projection exports verified model/images, not Director buffers or runtime paths',()=>{
 const {meta,bytes}=headFixture(),result=projectPreviewHead(meta,bytes);assert.equal(result.entry.headOnly,true);assert.equal(result.files.size,2);
 for(const [route,value]of result.files){assert.match(route,/^\/api\/customization\/files\//);assert.equal(createHash('sha256').update(value.body).digest('hex'),value.sha256);}
 const model=JSON.parse(result.files.get(result.entry.route).body);assert.equal(model.surfaces[0].positions.length,9);assert.deepEqual(model.surfaces[0].skinWeight,[1,0,0,0,1,0,0,0,1,0,0,0]);
 assert.throws(()=>projectPreviewHead({...meta,name:'arbitrary'},bytes),/Invalid preview head/);meta.surfaces[0].positions.bytes=99999;assert.throws(()=>projectPreviewHead(meta,bytes),/Invalid head buffer/);
});
test('zombie/hound eyes replace lore colors with self-lit mint, without touching human eyes',()=>{
 for(const name of ['m/mtl_c_ger_zombie_eyes','m/mtl_nazi_hellhound_eyes'])assert.equal(zombieEyeMaterial(name),true);
 assert.equal(zombieEyeMaterial('human_eyes'),false);const material=new THREE.MeshLambertMaterial(),shader={fragmentShader:'#include <map_fragment>'};configureZombieEyes(THREE,material);material.onBeforeCompile(shader);
 assert.equal(material.emissive.getHexString(),new THREE.Color(ZOMBIE_EYE_COLOR).getHexString());assert.ok(material.emissiveIntensity>0);assert.match(shader.fragmentShader,/cityZombieEyeColor/);
 material.userData.setZombieEyeColor('#af65ff');assert.equal(material.emissive.getHexString(),'af65ff');assert.equal(shader.uniforms.cityZombieEyeColor.value.getHexString(),'af65ff');material.userData.setZombieEyeColor('bad');assert.equal(material.emissive.getHexString(),new THREE.Color(ZOMBIE_EYE_COLOR).getHexString());material.dispose();
});

test('hood and no helmet override legacy saves; eye colors are bounded and travel in cosmetic state',()=>{
 const a=normalizeCustomization({hood:false,accessories:{helmet:true},zombieEyeColor:'#FA51AB'});assert.equal(a.hood,true);assert.equal(a.accessories.helmet,false);assert.equal(a.zombieEyeColor,'#fa51ab');assert.equal(normalizeCustomization({zombieEyeColor:'red;'}).zombieEyeColor,ZOMBIE_EYE_COLOR);
 const state=coopStateMessage({pos:[0,0,0],appearance:a});assert.equal(readCoopState(state).appearance.zombieEyeColor,'#fa51ab');
});

test('fitting keeps donor proportions and immutable source while giving the hood clearance',()=>{
 const part={...surface(0,60),part:'skin',positions:[-8,-8,58,8,8,76,0,0,66]},reference=[{...part,positions:[-5,-4,59,4,4,71,0,0,64]}],before=JSON.stringify(part),fitted=fitHoodedHead([part],reference)[0];
 const scale=(fitted.positions[3]-fitted.positions[0])/16;assert.ok(scale<1);assert.ok(Math.abs((fitted.positions[4]-fitted.positions[1])/16-scale)<1e-8);assert.equal(JSON.stringify(part),before);
 for(let k=0;k<3;k++){const a=fitted.positions.filter((_,i)=>i%3===k),b=reference[0].positions.filter((_,i)=>i%3===k);assert.ok(Math.min(...a)>Math.min(...b));assert.ok(Math.max(...a)<Math.max(...b));}
});

test('human eyes reuse original triangles, with iris/pupil/catchlight shader and no face tint',()=>{
 const s=surface(0,66),uv=humanEyeCoordinates(s,{bones:['j_head']});assert.equal(uv.length,s.positions.length/3*2);assert.ok([...uv].every(Number.isFinite));
 const m=configureHumanEyes(new THREE.MeshStandardMaterial()),shader={vertexShader:'#include <begin_vertex>',fragmentShader:'#include <map_fragment>'};m.onBeforeCompile(shader);assert.match(shader.vertexShader,/operatorEyeUv/);assert.match(shader.fragmentShader,/iris/);assert.match(shader.fragmentShader,/glint/);m.dispose();
});

test('native Spetsnaz face survives removal of both integrated beret islands',async context=>{
 const native=process.env.CODCITY_NATIVE_ASSETS;if(!native)return context.skip('Prepared native player models required');
 const bundle=JSON.parse(await readFile(native+'/player-c_rus_spet_mp_body_standard.json')),parts=splitPlayerParts(bundle),skin=parts.filter(p=>p.part==='skin');
 assert.equal(parts.filter(p=>p.part==='helmet').reduce((n,p)=>n+p.positions.length/9,0),638);assert.ok(skin.some(p=>p.positions.length/9===538));
 assert.equal(parts.filter(p=>p.part==='eyes').reduce((n,p)=>n+p.positions.length/9,0),10);
});
test('legacy locker finish aliases resolve on gun rigs; current procedural art has 256px mipmapped detail',()=>{
 const catalog={weapons:[{id:'galil_zm'}],finishes:[{id:'solid_camo_winter_yukon',available:true},{id:'digital-pattern',available:true}]};
 for(const [legacy,expected]of [['yukon','solid_camo_winter_yukon'],['digital','digital-pattern'],['whiteout','whiteout'],['red','red']])assert.equal(resolveWeaponCosmetic(catalog,'galil',{weaponSkins:{galil:legacy}}).finish.id,expected);
 const texture=createProceduralFinishTexture(THREE,proceduralFinish('city-fade'));assert.equal(texture.image.width,256);assert.equal(texture.generateMipmaps,true);assert.equal(texture.anisotropy,8);texture.dispose();
});
test('actual Omerta weapon: slots get real gun thumbnails including finishes with no image route',()=>{
 for(const slot of ['weapon:galil','weapon.galil']){const html=lockerWeaponThumbnail({slot,finish:'whiteout',name:'Galil | Whiteout'});assert.match(html,/data-weapon="galil"/);assert.match(html,/data-finish="whiteout"/);}
 assert.equal(lockerWeaponThumbnail({slot:'cape'}),'');assert.equal(lockerWeaponThumbnail({slot:'weapon:<script>'}),'');
});
test('all playable adapters mount local body presentation; co-op belt is cosmetic-only',async()=>{
 for(const file of ['kino-adapter','asylum-adapter','mp-adapter','campaign-adapter','dedicated-adapter']){const source=await readFile(new URL('../web/game/'+file+'.mjs',import.meta.url),'utf8');assert.match(source,/operator-bodies\.mjs/);assert.match(source,/operatorBod(?:y|ies)\?\.step/);}
 const source=await readFile(new URL('../web/game/operator-bodies.mjs',import.meta.url),'utf8');assert.doesNotMatch(source,/\.give\(|\.spend\(|account\/equip|sessionStorage/);assert.match(source,/readEmoteWheel/);assert.match(source,/loadPlayerWeapon/);assert.match(source,/FIRST_PERSON_LEG_SETBACK = 18/);assert.match(source,/local-ragdoll/);assert.match(source,/createOperatorDeath/);assert.match(source,/!local\|\|!dead/);
});
