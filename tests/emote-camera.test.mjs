import test from 'node:test';
import assert from 'node:assert/strict';
import {emoteCameraPose} from '../web/game/emote-camera.mjs';

test('emote camera backs away from the full operator and looks at the body',()=>{
  const pose=emoteCameraPose([10,20,0],[1,0,0]);
  assert.ok(pose.position[0]<-100);
  assert.ok(pose.position[2]>60);
  assert.ok(pose.forward[0]>0);
  assert.deepEqual(pose.target,[10,20,41]);
});

test('emote camera stays in front of a nearby wall',()=>{
  const pose=emoteCameraPose([0,0,0],[1,0,0],()=>({fraction:.25,startSolid:false}));
  assert.ok(pose.distance<40);
  assert.ok(pose.distance>15);
});

test('emote camera keeps a valid look vector if a trace begins inside collision',()=>{
  const pose=emoteCameraPose([0,0,0],[1,0,0],()=>({startSolid:true,fraction:0}));
  assert.ok(pose.distance>1);
  assert.ok(Math.hypot(...pose.forward)>.99);
});
