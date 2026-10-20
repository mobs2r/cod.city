import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import {createViewmodelGrip} from '../web/game/viewmodel-grip.mjs';

test('missing retail viewhands gain a stable glove-colored grip in hip and ADS',()=>{
  const grip=createViewmodelGrip(THREE),donor=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial()),view=new THREE.Group();
  grip.setAim(0,[donor],view,[10,-3.4,-3.9]);
  assert.equal(grip.root.visible,true);
  assert.equal(donor.visible,false);
  grip.setAim(1,[donor],view,[10,-3.4,-3.9]);
  assert.equal(grip.root.visible,true);
  assert.equal(donor.visible,false);
  let pieces=0;grip.root.traverse(node=>{if(node.isMesh)pieces++;});assert.ok(pieces>10);
  grip.dispose();donor.geometry.dispose();donor.material.dispose();
});
