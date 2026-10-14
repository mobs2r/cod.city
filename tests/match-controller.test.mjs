import test from 'node:test';
import assert from 'node:assert/strict';
import {launchMatch} from '../web/game/match-runtime.mjs';
test('match boundary drives fixed-step player state and releases capture on a movement failure',async t=>{
  const previous=Object.fromEntries(['requestAnimationFrame','cancelAnimationFrame','navigator'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),frames=new Map();let serial=0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{getGamepads:()=>[]}});
  globalThis.requestAnimationFrame=fn=>{frames.set(++serial,fn);return serial;};globalThis.cancelAnimationFrame=id=>frames.delete(id);
  t.after(()=>{for(const [key,value]of Object.entries(previous))if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];});
  const doc=new EventTarget(),win=new EventTarget(),canvas=new EventTarget();doc.defaultView=win;doc.hasFocus=()=>true;canvas.ownerDocument=doc;canvas.isConnected=true;
  doc.exitPointerLock=()=>{doc.pointerLockElement=null;doc.dispatchEvent(new Event('pointerlockchange'));};
  canvas.requestPointerLock=async()=>{doc.pointerLockElement=canvas;doc.dispatchEvent(new Event('pointerlockchange'));};
  const state={position:[10,20,30],velocity:[0,0,0],grounded:true,stance:'stand',sprint:false,dive:'none',eyeHeight:60},steps=[],renders=[],errors=[];let disposed=0,fail=false,input;
  const adapter={capabilities:Object.fromEntries(['originalWorldRendered','materialsBound','animatedViewmodel','playerCollision','combatLoop','originalActorsRendered'].map(k=>[k,true])),
    movement:{getState:()=>state,step:(command,dt)=>{if(fail)throw Error('Trace backend failed');steps.push({command,dt});return state;}},initialize:async()=>({}),attachInput:value=>input=value,step(){},render:frame=>renders.push(frame),dispose:()=>disposed++};
  const config={mode:'zombies',mapId:'zombie_theater',source:'SC7E52',players:1},slice={mode:config.mode,mapId:config.mapId,discId:config.source,readiness:{gameplayReady:true}};
  const match=await launchMatch(config,{slices:[slice],adapter,canvas,onRuntimeError:e=>errors.push(e.message)});
  const tick=now=>{const [id,fn]=[...frames].at(-1);frames.delete(id);fn(now);};
  const base=performance.now();
  tick(base);assert.equal(steps.length,0);assert.equal(await match.capture(),true);
  tick(base+50);assert.equal(steps.length,6);assert.ok(steps.every(s=>s.dt===1/120));assert.deepEqual(renders.at(-1).camera.position,[10,20,90]);
  const remote={connected:true,at:base,buttons:{plus:true}};input.setWiimote({state:remote});
  tick(base+100);assert.equal(input.active,false,'Plus pauses gameplay');assert.equal(doc.pointerLockElement,null);assert.equal(steps.length,6);
  remote.buttons={};tick(base+150);assert.equal(steps.length,6,'paused frames do not move');
  remote.buttons={a:true};tick(base+200);assert.equal(input.active,true,'A resumes without a mouse click');assert.equal(doc.pointerLockElement,null);
  fail=true;tick(base+225);assert.deepEqual(errors,['Trace backend failed']);assert.equal(disposed,1);assert.equal(doc.pointerLockElement,null);assert.equal(frames.size,0);match.dispose();assert.equal(disposed,1);
});
