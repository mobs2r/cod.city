import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatchPresentation,favoriteWeapon,normalizeLineupPlayer,normalizeNameStyle,presentationChunks,validPresentationChunk} from '../web/game/match-presentation.mjs';
test('favorite weapon is longest carried with deterministic ties',()=>{
 assert.equal(favoriteWeapon(new Map([['m14_zm',1],['m1911_zm',3]])),'m1911_zm');
 assert.equal(favoriteWeapon(new Map()),null);
 const p=createMatchPresentation({name:'Tester'});p.tick(.1,'m14_zm');p.tick(.1,'m1911_zm');p.tick(.1,'m1911_zm');p.tick(NaN,'m14_zm');assert.equal(p.players()[0].favoriteWeapon,'m1911_zm');p.dispose();
});
test('presentation preserves cosmetics but excludes account authority and CSS injection',()=>{
 const p=normalizeLineupPlayer({id:'a',admin:true,xp:999,name:'Test',nameStyle:{font:'Arial";url(x)',color:'red'},appearance:{gloves:'c_usa_cia_mp_body_standard',accessories:{helmet:false},tint:'#abcdef'}});
 assert.equal(p.admin,undefined);assert.equal(p.xp,undefined);assert.equal(p.appearance.accessories.helmet,false);assert.equal(p.appearance.tint,'#abcdef');assert.equal(p.nameStyle.font,'Arial');
 assert.deepEqual(normalizeNameStyle({profileNameFont:'Roboto Mono',profileNameColor:'#ff1234'}),{font:'Roboto Mono',color:'#ff1234'});
});
test('chunked appearance accepts roster peers, not forged names, strangers or stale sequences',()=>{
 let receive,disposed=false;const net={you:'a',players:[{id:'a',name:'A'},{id:'b',name:'B'}],onRelay(fn){receive=fn;return()=>disposed=true;},relay(){}};
 const p=createMatchPresentation({name:'A'},net),payload={id:'forged',name:'forged',appearance:{tint:'#123456',emblem:{layers:[{shape:'star'},{shape:'shield'}]}},favoriteWeapon:'m14_zm'};
 const chunks=presentationChunks(payload,2);assert.ok(chunks.length>1);assert.ok(chunks.every(validPresentationChunk));
 for(const data of [...chunks].reverse())receive({kind:'appearance',from:'b',data});
 assert.equal(p.players()[1].name,'B');assert.equal(p.players()[1].id,'b');assert.equal(p.players()[1].appearance.tint,'#123456');
 for(const data of presentationChunks({...payload,appearance:{tint:'#ffffff'}},1))receive({kind:'appearance',from:'b',data});
 for(const data of chunks)receive({kind:'appearance',from:'stranger',data});
 assert.equal(p.players().length,2);assert.equal(p.players()[1].appearance.tint,'#123456');p.dispose();assert.equal(disposed,true);
});
test('appearance wire rejects invalid chunks and bounds message size',()=>{
 const good={seq:1,parts:1,part:0,chunk:'{}'};assert.equal(validPresentationChunk(good),true);
 for(const bad of [{seq:Infinity},{seq:-1},{parts:41},{part:1},{chunk:'x'.repeat(901)}])assert.equal(validPresentationChunk({...good,...bad}),false);
 for(const data of presentationChunks({name:'😀'.repeat(40),appearance:{emblem:{layers:Array.from({length:32},()=>({name:'😀'.repeat(32)}))}}},1))assert.ok(Buffer.byteLength(JSON.stringify({type:'relay',kind:'appearance',data}))<4096);
});
test('remote favorite uses observed held weapon time, not the last cosmetic snapshot',()=>{
 let receive;const net={you:'a',players:[{id:'b',name:'B'}],onRelay:fn=>(receive=fn,()=>{}),relay(){}};
 const p=createMatchPresentation({name:'A'},net);
 receive({kind:'state',from:'b',data:{weapon:'mp5k_zm',alive:true}});for(let i=0;i<4;i++)p.tick(.1,'m1911_zm');
 receive({kind:'state',from:'b',data:{weapon:'m14_zm',alive:true}});p.tick(.1,'m1911_zm');
 assert.equal(p.players().find(p=>p.id==='b').favoriteWeapon,'mp5k_zm');p.dispose();
});
