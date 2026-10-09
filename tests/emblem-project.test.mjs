import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCustomization,EMBLEM_SHAPES,MAX_EMBLEM_LAYERS,emblemSVG} from '../web/customization.mjs';
import {exportEmblemProject,importEmblemProject,exportEmblemImage,EMBLEM_PROJECT_LIMIT} from '../web/emblem-project.mjs';
test('layered projects preserve order, names, locks, transforms and playercard',()=>{
 const source=normalizeCustomization({playercard:{name:'2iLL',clan:'iLL'},emblem:{background:'#123456',layers:EMBLEM_SHAPES.map((shape,i)=>({shape,name:'Layer '+i,locked:i%2===0,color:'#ab12ef',opacity:.4,x:31,y:72,size:44,rotation:123,stretchX:2,stretchY:.3,flipX:true,hidden:i===0}))}});
 const roundtrip=importEmblemProject(exportEmblemProject(source));
 assert.deepEqual(roundtrip.emblem,source.emblem);assert.deepEqual(roundtrip.playercard,source.playercard);
 assert.equal(roundtrip.emblem.layers.length,Math.min(EMBLEM_SHAPES.length,MAX_EMBLEM_LAYERS));
});
test('legacy projects import while malformed and oversized projects are rejected',()=>{
 assert.equal(importEmblemProject('{"schema":1,"emblem":{"layers":[{"shape":"star"}]}}').emblem.layers[0].shape,'star');
 for(const text of ['null','{}','oops','{"schema":2,"emblem":{"layers":[]}}',JSON.stringify({schema:1,emblem:{layers:Array(MAX_EMBLEM_LAYERS+1).fill({})}}),' '.repeat(EMBLEM_PROJECT_LIMIT+1)])assert.throws(()=>importEmblemProject(text));
});
test('project contents cannot inject arbitrary markup into exported SVG',async()=>{
 const value={emblem:{layers:[{shape:'<script>',name:'<script>alert(1)</script>',color:'url(https://bad)',asset:'../escape'}]}};
 const blob=await exportEmblemImage(value,[],{type:'svg'}),svg=await blob.text();
 assert.equal(blob.type,'image/svg+xml');assert.match(svg,/width="512"/);assert.doesNotMatch(svg,/<script|https:|escape/);assert.match(emblemSVG(value),/<circle/);
});
