import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWiiPadState} from '../web/runtime/input.mjs';
test('Wii bridge neutral state and opposing directions do not drift',()=>{
  const neutral=makeWiiPadState(new Set());
  assert.equal(neutral.mask,0); assert.equal(neutral.stickX,128);assert.equal(neutral.cStickY,128);
  assert.equal(makeWiiPadState(new Set(['KeyA','KeyD'])).stickX,128);
});
test('Wii bridge maps confirm, fire and bounded mouse look',()=>{
  const s=makeWiiPadState(new Set(['Enter','KeyR','KeyW']),{x:99,y:-99,fire:true,ads:true});
  assert.equal(s.mask,1|4|32|64);assert.equal(s.stickY,255);
  assert.equal(s.cStickX,255);assert.equal(s.cStickY,255);
});
test('Wii bridge diagonal movement is normalized',()=>{
  const s=makeWiiPadState(new Set(['KeyW','KeyD']));
  assert.equal(s.stickX,218);assert.equal(s.stickY,218);
});
