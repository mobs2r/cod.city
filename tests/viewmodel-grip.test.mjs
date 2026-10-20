import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import {createViewmodelGrip,viewmodelGripAnchors} from '../web/game/viewmodel-grip.mjs';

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

test('fallback palms track the rendered weapon instead of hovering beside its sight',()=>{
  const hip=viewmodelGripAnchors({min:{x:6,y:-4,z:-12},max:{x:25,y:-2,z:1}});
  const ads=viewmodelGripAnchors({min:{x:1,y:-1,z:-11},max:{x:24,y:1,z:1}});
  assert.ok(hip.right[1]<-4&&hip.left[1]>-2);
  assert.ok(ads.right[1]<-1&&ads.left[1]>1);
  assert.ok(ads.left[0]>ads.right[0]);
  assert.ok(ads.right[2]<0&&ads.right[2]>=-6);
});
