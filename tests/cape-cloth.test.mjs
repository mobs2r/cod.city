import test from 'node:test';
import assert from 'node:assert/strict';
import {createCapeCloth} from '../web/cape-cloth.mjs';
import {fitCapeGrid,fitCapePoint} from '../web/loadout-cape.mjs';
test('removed gear permits inward fitting and shoulder rows form one unbroken plane',()=>{
 assert.deepEqual(fitCapePoint([-20,0,40],[{positions:[-5,0,40]}]),[-5.8,0,40]);
 const rest=fitCapeGrid([{positions:[-5,0,59,-8,0,56,-6,0,52]}]);
 const slope=rest[25][0]-rest[0][0];for(let r=0;r<=Math.ceil(32*.12);r++){assert.ok(Math.abs(rest[r*25][0]-rest[0][0]-slope*r)<1e-8);assert.equal(new Set(rest.slice(r*25,(r+1)*25).map(p=>p[0])).size,1);}
});
test('cloth anchors stay flat, hem has inertia, and body collisions prevent forward penetration',()=>{
 const rest=fitCapeGrid([]),cloth=createCapeCloth(rest),anchors=rest.map(p=>p.slice());
 const collision=p=>{p[0]=Math.min(p[0],-5);};
 for(let i=0;i<120;i++)cloth.step(1/120,anchors,{time:i/120,collide:collision});
 assert.deepEqual(cloth.points.slice(0,200),anchors.slice(0,200));assert.notDeepEqual(cloth.points.at(-1),anchors.at(-1));
 for(const p of cloth.points){assert.ok(p.every(Number.isFinite));assert.ok(p[0]<=-5+1e-8);}
 const hem=cloth.points.at(-1).slice(),moved=anchors.map(p=>[p[0]-4,p[1],p[2]]);cloth.step(1/120,moved,{collide:collision});
 assert.deepEqual(cloth.points[0],moved[0]);assert.ok(Math.abs(cloth.points.at(-1)[0]-hem[0])<3,'hem lags moving shoulders instead of rigidly teleporting');
 cloth.step(2,moved);assert.deepEqual(cloth.points,moved,'pause/teleport resets without explosive simulation');
});
test('fixed-step cloth is repeatable across 30 and 120 fps',()=>{
 const rest=fitCapeGrid([]),a=createCapeCloth(rest),b=createCapeCloth(rest);
 // Constant-time wind removes display-clock differences in this determinism test.
 for(let i=0;i<30;i++)a.step(1/30,rest);for(let i=0;i<120;i++)b.step(1/120,rest);
 assert.deepEqual(a.points,b.points);
});
