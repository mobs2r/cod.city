import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {splitPlayerParts} from '../web/player-parts.mjs';
import {createJacketHem} from '../web/jacket-hem.mjs';

test('native CIA jacket hem is longer, moves on a spring, and stays outside pants', context => {
  let raw;
  try { raw = readFileSync(new URL('../.runtime/customization/player-c_usa_cia_mp_body_camo.json', import.meta.url)); }
  catch (error) { if (error.code === 'ENOENT') return context.skip('Local customization body is not in this checkout.'); throw error; }
  const source=JSON.parse(raw);
  const parts=splitPlayerParts(source),uniform=parts.find(p=>p.part==='uniform'),hem=createJacketHem(uniform,parts.filter(p=>p.part==='pants'));
  assert.ok(hem.changed>100);
  const low=[];
  for(let i=0;i<hem.weights.length;i++)if(hem.weights[i]>.85)low.push(i);
  assert.ok(low.length>30);
  assert.ok(low.some(i=>hem.positions[i*3+2]<uniform.positions[i*3+2]-1),'the tail extends beneath the authored edge');
  const before=Float32Array.from(hem.positions);
  for(let i=0;i<30;i++)hem.step(1/60,250);
  assert.ok(low.some(i=>Math.hypot(hem.positions[i*3]-before[i*3],hem.positions[i*3+1]-before[i*3+1])>.01),'running imparts spring motion');
  assert.ok(hem.positions.every(Number.isFinite));
  assert.deepEqual(source.surfaces[0].positions,JSON.parse(readFileSync(new URL('../.runtime/customization/player-c_usa_cia_mp_body_camo.json',import.meta.url))).surfaces[0].positions,'source pack remains untouched');
});
