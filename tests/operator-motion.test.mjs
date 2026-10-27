import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from '../web/vendor/three/three.module.js';
import {createEmotePlayback,readOperatorEmote,createEmoteRetargeter,validateOperatorEmotes,combineOperatorEmoteLibraries,OPERATOR_EMOTES} from '../web/operator-emotes.mjs';
import {weaponGripTransform} from '../web/weapon-grip.mjs';
import {createEyeGlow,eyeSurfaceCenters} from '../web/game/eye-glow.mjs';
import {npcAppearance,jacketBone,configureNpcJacket} from '../web/game/npc-appearance.mjs';
import {createCapeCloth} from '../web/cape-cloth.mjs';
import {createActorService} from '../web/game/kino-actors.mjs';
import {stateMessage,readState} from '../web/game/match-net.mjs';
import {coopStateMessage,readCoopState} from '../web/game/coop-session.mjs';
const json=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
test('CC0 operator emotes validate; playback cancels on aim, fire, movement or death',async()=>{
 const mesh=await json('../web/motion/mesh2motion-emotes.json'),quaternius=await json('../web/motion/quaternius-emotes.json'),kaykit=await json('../web/motion/kaykit-emotes.json'),cmu=await json('../web/motion/cmu-emotes.json'),style=await json('../web/motion/100style-emotes.json');
 const library=combineOperatorEmoteLibraries([mesh,quaternius,kaykit,cmu,style]);assert.equal(library.license,'mixed');assert.equal(library.clips.length,OPERATOR_EMOTES.length);assert.deepEqual(library.clips.map(c=>c.id).sort(),OPERATOR_EMOTES.map(c=>c.id).sort());
 for(const id of ['greeting','salute','bow','pushup','jumping-jacks','victory','dance-simple'])assert.ok(mesh.clips.some(c=>c.id===id));
 assert.equal(mesh.revision,'653a9698f5f315523072f1c3ff3496100401317b');assert.equal(mesh.license,'CC0-1.0');assert.ok(mesh.sources.every(s=>/^[a-f0-9]{64}$/.test(s.sha256)));
 assert.equal(quaternius.credit,'Quaternius');assert.equal(quaternius.project,'Illicit / cod.city');assert.ok(quaternius.sources.every(s=>/^[a-f0-9]{64}$/.test(s.sha256)));
 assert.equal(kaykit.credit,'Kay Lousberg');assert.equal(kaykit.project,'Illicit / cod.city');assert.equal(kaykit.license,'CC0-1.0');assert.ok(kaykit.sources.some(s=>s.sha256==='65882f31f905ad2e953819648a59287cdeab8f623908d5ef701971d3758be20f'));
 assert.equal(style.credit,'The 100STYLE Dataset - Ian Mason (CC-BY 4.0), modified');assert.equal(style.project,'Illicit / cod.city');assert.equal(style.license,'CC-BY-4.0');assert.equal(style.clips.length,12);
 for(const clip of [...quaternius.clips,...kaykit.clips,...cmu.clips,...style.clips,...mesh.clips.filter(c=>c.playback!==undefined)]){const emote=OPERATOR_EMOTES.find(e=>e.id===clip.id);assert.equal(emote.name,clip.name);assert.equal(emote.seconds,clip.playback);if(clip.id.startsWith('style-'))assert.equal(emote.walk,true);}
 const bad=structuredClone(library);bad.clips[0].nodes[0].parent=0;assert.throws(()=>validateOperatorEmotes(bad),/Cyclic/);bad.clips[0].nodes[0].parent=-1;bad.clips[0].tracks[0].times[1]=-5;assert.throws(()=>validateOperatorEmotes(bad),/Invalid emote track/);
 const p=createEmotePlayback();assert.equal(p.play('missing'),false);for(const state of [{ads:true},{firing:true},{vel:[100,0,0]},{downed:true},{out:true}]){assert.ok(p.play('pushup'));assert.equal(p.step(.016,state),null);}p.play('salute');assert.equal(p.step(.016,{}).id,'salute');assert.equal(p.state.seq,6);assert.equal(readOperatorEmote({id:'salute',elapsed:Infinity,seq:1}),null);assert.equal(readOperatorEmote({id:'pushup',elapsed:1,seq:-1}),null);
 for(let i=0;i<300;i++)p.step(.016);assert.equal(p.state,null);
 const walk=createEmotePlayback();assert.equal(walk.play('style-proud'),true);assert.equal(walk.step(.05,{velocity:[190,0,0]}).id,'style-proud');for(let i=0;i<80;i++)walk.step(.05,{velocity:[190,0,0]});assert.equal(walk.state.id,'style-proud');assert.ok(walk.state.elapsed>2.5);assert.equal(walk.step(.016,{firing:true}),null);
});
test('retargeting corrects a bent target bind toward sampled source directions without changing limb lengths',async()=>{
 const library=combineOperatorEmoteLibraries([await json('../web/motion/mesh2motion-emotes.json'),await json('../web/motion/quaternius-emotes.json'),await json('../web/motion/kaykit-emotes.json'),await json('../web/motion/cmu-emotes.json'),await json('../web/motion/100style-emotes.json')]),target={bones:['j_mainroot','j_spinelower','j_spineupper','j_spine4','j_neck','j_head','j_clavicle_ri','j_shoulder_ri','j_elbow_ri','j_wrist_ri'],bind:[[0,0,0,1,0,0,37],[0,0,0,1,0,0,41],[0,0,0,1,0,0,47],[0,0,0,1,0,0,53],[0,0,0,1,0,0,58],[0,0,0,1,0,0,63],[0,0,0,1,0,-3,55],[0,0,0,1,0,-8,56],[0,0,0,1,3,-16,48],[0,0,0,1,11,-19,44]]},before=JSON.stringify(target),retarget=createEmoteRetargeter(THREE,library,target),pose=retarget.sample('salute',1.4),point=i=>new THREE.Vector3().setFromMatrixPosition(pose[i]);
 assert.equal(JSON.stringify(target),before);assert.ok(point(9).z>point(5).z-3,'salute hand must reach forehead, not chest');
 for(const [a,b]of [[7,8],[8,9]])assert.ok(Math.abs(point(a).distanceTo(point(b))-Math.hypot(...target.bind[a].slice(4).map((n,i)=>n-target.bind[b][4+i])))<1e-5);
 for(const c of OPERATOR_EMOTES)for(const t of [.2,.8,1.3])assert.ok(retarget.sample(c.id,t).flatMap(m=>m.elements).every(Number.isFinite));assert.equal(retarget.sample('absent',1),null);
});
test('gun tag retains aim while trigger grip is placed at wrist',()=>{
 const grip={right:new THREE.Matrix4().makeTranslation(-5,1,-2).toArray()},wrist=new THREE.Matrix4().makeTranslation(10,-3,45),aim=new THREE.Matrix4().makeRotationZ(.4),mount=weaponGripTransform(THREE,grip,wrist,new THREE.Matrix4(),aim),actual=new THREE.Vector3().fromArray(grip.right,12).applyMatrix4(mount);
 assert.ok(actual.distanceTo(new THREE.Vector3(10,-3,45))<1e-9);assert.ok(new THREE.Quaternion().setFromRotationMatrix(mount).angleTo(new THREE.Quaternion().setFromRotationMatrix(aim))<1e-7);
});
test('replacement cosmetic bodies hide only rendered meshes, never multiplayer hit boxes',async()=>{
 const scene=new THREE.Scene(),surface={corners:[[0],[1],[2]],kind:'rigid',triBone:[0],material:{name:'head',textures:[]}},flat={positions:new Float32Array([0,0,0,0,1,0,0,0,1]),normals:new Float32Array([1,0,0,1,0,0,1,0,0]),uvs:new Float32Array([0,0,1,0,0,1])},actors=createActorService({THREE,scene,session:{loadCharacter:()=>({model:{surfaces:[surface]},flat:{surfaces:[flat]},images:new Map()})},actors:{body:{bones:['j_head'],bind:[[0,0,0,1,0,0,0]],parents:[-1],hitBoxes:[{mins:[-1,-1,-1],maxs:[1,1,1]}],partClassification:[2]}},makeTexture:()=>null,materialPresentation:()=>({})}),h=await actors.spawn({model:'body'});h.setRendered(false);assert.equal(h._parts()[0].meshes[0].visible,false);assert.ok(actors.hitTest([-2,0,0],[2,0,0]));h.setVisible(false);assert.equal(actors.hitTest([-2,0,0],[2,0,0]),null);actors.dispose();assert.equal(scene.children.length,0);
});
test('MP and co-op replicate only bounded emote and selected finish IDs, not animation data or unlocks',()=>{
 for(const [write,read]of [[stateMessage,readState],[coopStateMessage,readCoopState]]){const input={pos:[0,0,0],weapon:'galil_zm',weaponFinish:'city-mint-condition',emote:{id:'pushup',elapsed:.7,seq:4,unlocks:['admin']}},packet=write(input),out=read(packet);assert.equal(out.weaponFinish,'city-mint-condition');assert.deepEqual(out.emote,{id:'pushup',elapsed:.7,seq:4});assert.doesNotMatch(JSON.stringify(packet),/unlocks/);assert.ok(JSON.stringify(packet).length<4096);assert.equal(read(write({...input,weaponFinish:'javascript:bad',emote:{id:'fake',elapsed:0,seq:1}})).emote,undefined);assert.equal(read(write({...input,weaponFinish:'x'.repeat(65)})).weaponFinish,undefined);}
});
test('eye glow has two depth-tested cores and two soft halos; colors update per instance',()=>{
 const a=createEyeGlow(THREE,[[0,-1,0],[0,1,0]]),b=createEyeGlow(THREE,[[0,-1,0],[0,1,0]]);assert.equal(a.root.children.length,4);for(const s of a.root.children){assert.equal(s.material.depthTest,true);assert.equal(s.material.depthWrite,false);assert.equal(s.material.blending,THREE.AdditiveBlending);}a.setColor('#ad67ff');assert.equal(a.root.children[0].material.color.getHexString(),'ad67ff');assert.notEqual(b.root.children[0].material.color.getHexString(),'ad67ff');a.dispose();b.dispose();
 const p={material:'m/mtl_c_ger_zombie_eyes',positions:[0,-2,0,0,-1.5,0,0,2,0,0,1.5,0],normals:Array(12).fill(0)};assert.equal(eyeSurfaceCenters([p]).length,2);assert.deepEqual(eyeSurfaceCenters([{...p,material:'human'}]),[]);
});
test('Director NPC colors expose jacket and eye choices only; hands/legs/head are never jacket masks',()=>{
 const look=npcAppearance({tint:'#bb2255',zombieEyeColor:'#aaffee',accessoryColors:{pants:{tint:'#ffffff'}},accountVerified:true,weaponSkins:{a:'b'}});assert.equal(look.tint,'#bb2255');assert.equal(look.zombieEyeColor,'#aaffee');assert.doesNotMatch(JSON.stringify(look),/accessoryColors|accountVerified|weaponSkins/);
 for(const n of ['j_hip_le','j_knee_ri','j_ankle_ri','j_wrist_ri','j_head','j_brow_le'])assert.equal(jacketBone(n),false);assert.equal(jacketBone('j_spine4'),true);const m=new THREE.MeshLambertMaterial(),shader={vertexShader:'#include <begin_vertex>',fragmentShader:'#include <map_fragment>',uniforms:{}};configureNpcJacket(THREE,m,look);m.onBeforeCompile(shader);assert.match(shader.vertexShader,/cityJacketMask/);assert.match(shader.fragmentShader,/npcJacketMask/);assert.equal(shader.uniforms.npcJacketTint.value.getHexString(),'bb2255');m.dispose();
});
test('cape physics bounds discontinuous poses while retaining a moving hem',()=>{
 const rest=Array.from({length:25*33},(_,i)=>[-6,(i%25-12)*.7,60-Math.floor(i/25)*1.2]),cloth=createCapeCloth(rest,{pinnedRows:2});cloth.step(.1,rest);assert.ok(Math.abs(cloth.points.at(-1)[2]-rest.at(-1)[2])>.001);const moved=rest.map(p=>[p[0]+30,p[1],p[2]-35]);for(let i=0;i<60;i++)cloth.step(1/60,moved);for(let i=0;i<moved.length;i++)assert.ok(Math.hypot(...cloth.points[i].map((n,k)=>n-moved[i][k]))<16.01);assert.deepEqual(cloth.points[12],moved[12]);
});
