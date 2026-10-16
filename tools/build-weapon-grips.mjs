// Small attachment measurements only; no meshes, textures or animation payloads.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import * as THREE from '../web/vendor/three/three.module.js';
import {loadViewmodelMotion,createMotionSampler} from '../web/game/viewmodel-motion.mjs';
import {loadMpPlayerMotion,createPoseMapper} from '../web/game/mp-player-anim.mjs';
const folder=process.env.CODCITY_NATIVE_ASSETS;if(!folder)throw Error('Set CODCITY_NATIVE_ASSETS to the private customization folder');
const catalog=JSON.parse(await readFile(join(folder,'catalog.json'))),grips={};
const fetcher=async route=>{const id=route.split('/').at(-1);for(const ext of ['.json','.bin'])try{return new Response(await readFile(join(folder,id+ext)));}catch{}return new Response(null,{status:404});};
const matrix=(pose,index)=>new THREE.Matrix4().compose(new THREE.Vector3(...pose.slice(index*8+4,index*8+7)),new THREE.Quaternion(...pose.slice(index*8,index*8+4)).normalize(),new THREE.Vector3(1,1,1));
const nativeBuild=process.env.CODCITY_NATIVE_BUILD??'D:/cod-city-repo/build',body=JSON.parse(await readFile(join(folder,'player-c_usa_cia_mp_body_camo.json'))),player=await loadMpPlayerMotion(async route=>new Response(await readFile(join(nativeBuild,route.split('/').at(-1))))),alert=createPoseMapper(player.boneNames,{names:body.bones,bind:body.bind})(player.sample('pb_stand_alert',0));
const palmBasis=(names,pose,side,finger)=>{const inverse=matrix(pose,names.indexOf('j_wrist_'+side)).invert(),point=name=>new THREE.Vector3().fromArray(pose,names.indexOf(name)*8+4).applyMatrix4(inverse),x=point(`j_mid_${side}_${finger}`).normalize(),thumb=point(`j_thumb_${side}_${finger}`),z=new THREE.Vector3().crossVectors(x,thumb).normalize(),y=new THREE.Vector3().crossVectors(z,x).normalize();return new THREE.Matrix4().makeBasis(x,y,z);};
for(const e of catalog.weapons){if(!e.motion||!e.handMotion)continue;
 try{const [gun,hands]=await Promise.all([loadViewmodelMotion(e.motion,fetcher),loadViewmodelMotion(e.handMotion,fetcher)]),r=hands.pack.boneNames.indexOf('j_wrist_ri'),l=hands.pack.boneNames.indexOf('j_wrist_le'),g=gun.pack.boneNames.indexOf('j_gun');if(r<0||l<0||g<0||!gun.pack.actions?.idle||!hands.pack.actions?.idle)continue;
 const tag=hands.pack.boneNames.indexOf('tag_weapon');if(tag<0)continue;
 const gp=createMotionSampler(gun.pack,gun.data).sample(gun.pack.actions.idle,0),hp=createMotionSampler(hands.pack,hands.data).sample(hands.pack.actions.idle,0),inverse=matrix(hp,tag).multiply(matrix(gp,g)).invert();grips[e.id]={modelSha256:e.sha256,right:inverse.clone().multiply(matrix(hp,r)).toArray(),left:inverse.clone().multiply(matrix(hp,l)).toArray()};
 for(const [key,side]of [['right','ri'],['left','le']]){const correction=palmBasis(hands.pack.boneNames,hp,side,0).multiply(palmBasis(body.bones,alert,side,1).invert());grips[e.id][key]=new THREE.Matrix4().fromArray(grips[e.id][key]).multiply(correction).toArray();}
 }catch(error){console.log('Grip unavailable:',e.id,error.message);}
}
await mkdir(new URL('../web/motion/',import.meta.url),{recursive:true});await writeFile(new URL('../web/motion/weapon-grips.json',import.meta.url),JSON.stringify({schema:1,source:'verified-original-idle-hand-and-gun-bone-frames',grips})+'\n');console.log('Measured weapon grips:',Object.keys(grips).length);
