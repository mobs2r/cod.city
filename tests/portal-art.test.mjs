import test from 'node:test';
import assert from 'node:assert/strict';
import {artworkOpacity,preparePortalArtwork} from '../web/portal-art.mjs';

function fixture() {
  const paint={opacity:'1',fill:'#819779',fillOpacity:'0.7',stroke:'#647560',strokeOpacity:'0.4',strokeWidth:'2px',strokeLinecap:'round',strokeLinejoin:'miter'};
  const win={getComputedStyle:node=>node.paint??paint};
  const doc={defaultView:win,createElement:()=>node(),createElementNS:()=>node(),body:{append(value){this.layer=value;}}};
  function node() {
    return {ownerDocument:doc,style:{setProperty(key,value){this[key]=value;}},attributes:new Map(),children:[],
      classList:{add(){}},setAttribute(key,value){this.attributes.set(key,String(value));},removeAttribute(key){this.attributes.delete(key);},
      append(value){this.children.push(value);},remove(){this.removed=true;},querySelectorAll(){return [];},
      cloneNode(){return node();}};
  }
  const originals=[node(),node(),node(),node()];
  originals.forEach((value,i)=>{value.getBoundingClientRect=()=>({left:100+i*180,top:100,width:20,height:20});value.getScreenCTM=()=>({a:1,b:0,c:0,d:1,e:100+i*180,f:100});value.closest=()=>i===3?{}:null;});
  const artwork={ownerDocument:doc,querySelectorAll:()=>originals};
  return {doc,win,artwork,originals};
}

test('artwork pieces remain anchored until the wave hits, then retain paint and clear on disposal',()=>{
  const {doc,artwork,originals}=fixture();
  const physics=preparePortalArtwork(artwork,{width:1000,height:700,centerX:500,centerY:350});
  assert.equal(doc.body.layer.children.length,3,'definition templates are not debris');
  const pieces=doc.body.layer.children;
  physics.step({radius:1,frontSpeed:500,dt:.016});
  assert.ok(pieces.every(value=>value.attributes.has('hidden')));
  physics.step({radius:480,frontSpeed:500,dt:.016});
  assert.ok(originals.slice(0,3).every(value=>value.style.visibility==='hidden'));
  assert.ok(pieces.every(value=>value.removed||(!value.attributes.has('hidden')&&value.style.transform.includes('translate3d'))));
  assert.ok(pieces.some(value=>!value.removed),'some released debris remains visible');
  assert.equal(pieces[0].children[0].children[0].style.fill,'#819779');
  physics.step({radius:1600,frontSpeed:500,dt:.1});
  assert.ok(pieces.every(value=>value.removed),'offscreen debris is removed');
  physics.dispose();assert.equal(doc.body.layer.removed,true);
});

test('artwork opacity carries parent opacity and center fade into detached pieces',()=>{
  const {win,originals}=fixture();
  const piece=originals[0];piece.parentElement={paint:{opacity:'.42'},parentElement:{paint:{opacity:'.8'}}};
  assert.equal(artworkOpacity(piece,win,1000),.42*.8);
  piece.getBoundingClientRect=()=>({left:490,width:20});
  assert.ok(Math.abs(artworkOpacity(piece,win,1000)-.42*.8*.2)<1e-10);
  assert.equal(preparePortalArtwork(null,{}),null);
});
