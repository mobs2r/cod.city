import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import {createWeaponRig} from '../web/game/weapon-rig.mjs';
const surface=boneIndex=>({boneIndex,triangleCount:1,positions:[0,0,0,1,0,0,0,1,0],normals:[0,0,1,0,0,1,0,0,1],uvs:[0,0,1,0,0,1]});
test('original hide tags hide only linked rigid surfaces without discarding their data',()=>{
  const bundle={numRootBones:1,parents:[1],bindPose:[[0,0,0,1,0,0,0,2],[0,0,0,1,0,0,0,2]],surfaces:[surface(0),surface(1)]},material=new THREE.MeshBasicMaterial();
  const rig=createWeaponRig(THREE,bundle,material,null,{hiddenBoneIndices:[1]});
  assert.equal(rig.meshes.length,2);assert.equal(rig.meshes[0].visible,true);assert.equal(rig.meshes[1].visible,false);assert.equal(bundle.surfaces.length,2);
  rig.dispose();material.dispose();assert.throws(()=>createWeaponRig(THREE,bundle,material,null,{hiddenBoneIndices:[99]}));
});
