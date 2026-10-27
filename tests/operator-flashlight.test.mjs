import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import {createFlashlightBattery, mountOperatorFlashlight} from '../web/game/operator-flashlight.mjs';
import {DEFAULT_BINDINGS,STANDARD_PAD,FPSInput} from '../web/game/fps-input.mjs';

test('F leaves E for interact; pad D-up toggles the light',()=>{
  assert.equal(DEFAULT_BINDINGS.use,'KeyE');
  assert.equal(DEFAULT_BINDINGS.flashlight,'KeyF');
  assert.equal(DEFAULT_BINDINGS.throwLethal,'KeyC');
  assert.deepEqual(DEFAULT_BINDINGS.crouch,['ControlLeft','ControlRight']);
  assert.equal(DEFAULT_BINDINGS.crouch.includes('KeyC'),false);
  assert.equal(STANDARD_PAD.flashlight,12);
  const input=new FPSInput();input.active=true;input.keys.add('KeyF');
  const first=input.sample(1/60);assert.equal(first.pressed.flashlight,true);assert.equal(first.use,false);
  assert.equal(input.sample(1/60).pressed.flashlight,false);
});

test('battery drains only when lit and active, switches off at zero',()=>{
  const light=createFlashlightBattery({seconds:.2});
  assert.equal(light.toggle(),true);
  assert.equal(light.step(.1,{paused:true}).remaining,.2);
  assert.equal(light.step(.1,{dead:true}).remaining,.2);
  light.step(.1);light.step(.1);
  assert.equal(light.state.remaining,0);
  assert.equal(light.state.on,false);
  assert.equal(light.toggle(),false);
  light.refill();assert.equal(light.toggle(),true);
});

test('flashlight drives baked-world shader without adding a realtime spotlight',()=>{
  const scene=new THREE.Scene(),calls=[];
  scene.userData.codDynamicLighting={setFlashlight:(...args)=>calls.push(args)};
  const light=mountOperatorFlashlight({THREE,scene,canvas:null});
  assert.equal(scene.children.some(child=>child.isSpotLight),false);
  light.toggle();light.step({position:[1,2,3],viewForward:[1,0,0]},1/60);
  assert.deepEqual(calls.at(-1),[[9,2,61],[1,0,0],true]);
  light.dispose();assert.equal(calls.at(-1)[2],false);
  assert.equal(scene.children.length,0);
});
