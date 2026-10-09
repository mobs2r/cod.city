import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatLibrary,emoteCompletion,insertEmote,localChatMessage} from '../web/game/chat-emotes.mjs';
import {mountMatchChat} from '../web/game/match-chat.mjs';
import {B1_EMOTE_ICON_URL} from '../web/game/chat-protocol.mjs';

const owned=chatLibrary([{name:'b1',code:':bad:'},{name:'banana'},{name:'B1'},{name:'<>'}]);
test('backpack suggestions use Omerta names and codes and complete partial or fully typed B1',()=>{
 assert.deepEqual(owned.map(e=>e.code),[':B1:',':banana:']);
 for(const text of [':B',':b1',':B1:','hello :B1:']){
  const c=emoteCompletion(text,text.length,owned);assert.equal(c.matches[0].name,'b1');
  assert.equal(insertEmote(text,c.start,c.end,c.matches[0]).value,text.startsWith('hello')?'hello :B1: ':':B1: ');
 }
 assert.equal(emoteCompletion('https:',6,owned),null);
 assert.equal(emoteCompletion(':B1: more',9,owned),null);
 assert.equal(emoteCompletion(':unowned',8,owned).matches.length,0);
 assert.equal(insertEmote('x'.repeat(238),238,238,owned[0]),null);
 assert.equal(insertEmote('',0,0,{name:'x',code:':../bad:'}),null);
 assert.deepEqual(localChatMessage(':B1: :fake:','all',owned).emotes.map(e=>e.name),['b1']);
});

// Small DOM fixture exercises the actual mounted chat handlers, fetch timing,
// and image creation; it does not claim visual/browser rendering coverage.
function fixture(){
 const win=new EventTarget(),nodes=[];
 const doc={defaultView:win,pointerLockElement:null,createTextNode:text=>({textContent:text}),createElement:tag=>node(tag)};
 function node(tag){const n=new EventTarget(),classes=new Set(),attrs=new Map();Object.assign(n,{tag,ownerDocument:doc,children:[],hidden:false,value:'',selectionStart:0,selectionEnd:0,className:'',
  classList:{add:s=>classes.add(s),remove:s=>classes.delete(s),contains:s=>classes.has(s)},
  setAttribute:(k,v)=>attrs.set(k,v),getAttribute:k=>attrs.get(k),removeAttribute:k=>attrs.delete(k),
  append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},remove(){this.removed=true;},focus(){doc.activeElement=this;},setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b;},querySelector(s){return this.selectors?.[s]??null;}});
  nodes.push(n);return n;
 }
 const feed=node('feed'),form=node('form'),field=node('input'),label=node('span'),picker=node('section'),search=node('input'),grid=node('div'),note=node('small'),more=node('button'),button=node('button');
 form.selectors={input:field,span:label};picker.selectors={input:search,div:grid,small:note,'[data-more]':more};picker.hidden=true;
 const create=doc.createElement;doc.createElement=tag=>{const n=create(tag);if(tag==='section'&&!n.selectors)n.selectors={'[role=log]':feed,form,'.match-emotes':picker,'[data-emotes]':button};return n;};
 const parent=node('parent'),canvas=node('canvas'),input={active:true,clear(){}};
 function key(code,target=canvas){const e=new Event('keydown',{cancelable:true});Object.assign(e,{code});Object.defineProperty(e,'target',{value:target});win.dispatchEvent(e);return e;}
 return {parent,canvas,input,nodes,field,form,feed,key,button,picker};
}
const settle=()=>new Promise(r=>setImmediate(r));
test('opening chat loads backpack; keyboard completion and solo rendering work without opening picker',async t=>{
 let requests=0;t.mock.method(globalThis,'fetch',async()=>{requests++;return new Response(JSON.stringify({emotes:[{name:'B1'}]}));});
 const f=fixture(),chat=mountMatchChat({...f,net:null,capture(){}});t.after(()=>chat.dispose());
 f.key('KeyY');await settle();assert.equal(requests,1);assert.equal(f.picker.hidden,true);
 f.field.value=':b';f.field.setSelectionRange(2,2);f.field.oninput();
 const suggestions=f.nodes.find(n=>n.className==='match-emote-suggestions');assert.equal(suggestions.hidden,false);assert.equal(suggestions.children.length,1);
 f.key('Tab',f.field);assert.equal(f.field.value,':B1: ');
 await f.form.onsubmit({preventDefault(){}});
 assert.equal(chat.open,false);assert.equal(f.feed.children.length,1);
 assert.equal(f.feed.children[0].children.find(n=>n.tag==='img').alt,':B1:');
 assert.equal(requests,1);
});
test('solo submission waits for pending backpack lookup and never grants unowned tokens',async t=>{
 let resolve;t.mock.method(globalThis,'fetch',()=>new Promise(r=>resolve=r));
 const f=fixture(),chat=mountMatchChat({...f,net:null,capture(){}});t.after(()=>chat.dispose());
 f.key('KeyU');f.field.value=':B1: :fake:';const sending=f.form.onsubmit({preventDefault(){}});
 assert.equal(f.feed.children.length,0);resolve(new Response(JSON.stringify({emotes:[{name:'B1'}]})));await sending;
 const line=f.feed.children[0];assert.equal(line.children.filter(n=>n.tag==='img').length,1);assert.ok(line.children.some(n=>n.textContent?.includes(':fake:')));
});
test('failed authentication shows an actionable message, retries, and cannot render claimed images',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response(JSON.stringify({error:'Link Steam through Omerta Chat.',emotes:[{name:'B1'}]}),{status:401});});
 const f=fixture(),chat=mountMatchChat({...f,net:null,capture(){}});t.after(()=>chat.dispose());
 f.key('KeyY');await settle();assert.match(f.nodes.find(n=>n.className==='match-emote-status').textContent,/Link Steam/);
 f.field.value=':B1:';await f.form.onsubmit({preventDefault(){}});assert.equal(f.feed.children[0].children.filter(n=>n.tag==='img').length,0);
 f.key('KeyY');await settle();assert.ok(calls>=2);
});
test('network messages still use server-approved emote permissions, not client claims',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({emotes:[{name:'B1'}]})));
 let receive,sent;const net={matchId:'match',onRelay(fn){receive=fn;return()=>{};},relay(kind,data){sent={kind,data};}};
 const f=fixture(),chat=mountMatchChat({...f,net,capture(){}});t.after(()=>chat.dispose());
 f.key('KeyY');await settle();f.field.value=':B1:';await f.form.onsubmit({preventDefault(){}});
 assert.deepEqual(sent,{kind:'chat',data:{channel:'all',text:':B1:'}});assert.equal(f.feed.children.length,0);
 receive({kind:'chat',matchId:'match',data:{text:':B1:',emotes:[]}});assert.equal(f.feed.children[0].children.filter(n=>n.tag==='img').length,0);
 receive({kind:'chat',matchId:'match',data:{text:':B1:',emotes:['B1']}});assert.equal(f.feed.children[1].children.filter(n=>n.tag==='img').length,0);
 receive({kind:'chat',matchId:'match',data:{text:':B1:',emotes:[{name:'b1'}]}});const img=f.feed.children[2].children.find(n=>n.tag==='img');assert.equal(img.src,B1_EMOTE_ICON_URL);assert.equal(img.alt,':B1:');
});
test('suggestion arrows select another emote and Escape dismisses suggestions before closing chat',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({emotes:[{name:'B1'},{name:'banana'}]})));
 const f=fixture(),chat=mountMatchChat({...f,net:null,capture(){}});t.after(()=>chat.dispose());
 f.key('KeyY');await settle();f.field.value=':b';f.field.setSelectionRange(2,2);f.field.oninput();
 f.key('ArrowDown',f.field);f.key('Enter',f.field);assert.equal(f.field.value,':banana: ');assert.equal(chat.open,true);
 f.field.value=':B';f.field.setSelectionRange(2,2);f.field.oninput();f.key('Escape',f.field);assert.equal(chat.open,true);
 f.key('Escape',f.field);assert.equal(chat.open,false);
});
test('disposing chat during backpack loading does not render the late response',async t=>{
 let resolve;t.mock.method(globalThis,'fetch',()=>new Promise(r=>resolve=r));
 const f=fixture(),chat=mountMatchChat({...f,net:null,capture(){}});
 f.key('KeyY');f.field.value=':B1:';const sending=f.form.onsubmit({preventDefault(){}});chat.dispose();
 resolve(new Response(JSON.stringify({emotes:[{name:'B1'}]})));await sending;assert.equal(f.feed.children.length,0);
});
