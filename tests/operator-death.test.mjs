import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperatorDeath,groundBelow,stepOperatorDeath,deathDissolve,DEATH_DISSOLVE_START,DEATH_DISSOLVE_DURATION} from '../web/game/operator-death.mjs';

const floorAt = z => ({start,end}) => ({startSolid:false,fraction:(start[2]-z)/(start[2]-end[2])});

test('grounded deaths retain the authored death animation',()=>{
  const death=createOperatorDeath({position:[10,20,1],velocity:[0,0,0],grounded:true,stance:'crouch'},floorAt(0));
  assert.equal(death.mode,'animation');
  assert.equal(death.stance,'crouch');
  stepOperatorDeath(death,.5,floorAt(0));
  assert.deepEqual(death.pos,[10,20,1]);
});

test('airborne deaths fall with their momentum and settle at collision height',()=>{
  const death=createOperatorDeath({position:[0,0,145],velocity:[80,0,70],grounded:false},floorAt(0));
  assert.equal(death.mode,'ragdoll');
  for(let i=0;i<120&&death.impactAge===null;i++)stepOperatorDeath(death,1/60,floorAt(0));
  assert.equal(death.pos[2],0);
  assert.ok(death.pos[0]>0);
  assert.equal(death.impactAge,0);
  stepOperatorDeath(death,.1,floorAt(0));
  assert.ok(death.impactAge>0);
  assert.equal(death.pos[2],0);
});

test('network bodies infer support from geometry, but not through a long drop',()=>{
  assert.equal(groundBelow([0,0,10],floorAt(0)),0);
  assert.equal(createOperatorDeath({pos:[0,0,10],vel:[0,0,0]},floorAt(0)).mode,'animation');
  assert.equal(createOperatorDeath({pos:[0,0,70],vel:[0,0,0]},floorAt(0)).mode,'ragdoll');
  assert.equal(createOperatorDeath({pos:[0,0,10],vel:[0,0,100],grounded:false},floorAt(0)).mode,'ragdoll');
});

test('corpses remain readable before dissolving into mint dust',()=>{
  assert.equal(deathDissolve(DEATH_DISSOLVE_START-.1),0);
  assert.ok(deathDissolve(DEATH_DISSOLVE_START+DEATH_DISSOLVE_DURATION/2)>.45);
  assert.equal(deathDissolve(DEATH_DISSOLVE_START+DEATH_DISSOLVE_DURATION),1);
});
