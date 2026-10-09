import {createEndScreen} from '../game/kino-end-screen.mjs';
import {settleMatch} from '../game/match-results.mjs';
import {loadCustomizationCatalog} from '../customization-preview.mjs';
import {mountCustomizationMenu} from '../playercard-menu.mjs';
import {CUSTOMIZATION_KEY,normalizeCustomization} from '../customization.mjs';
if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('Local QA only');
const host=document.querySelector('#preview'),catalog=await loadCustomizationCatalog();let dispose=()=>{},screen;
const appearance=normalizeCustomization({model:catalog.players[0].id,emblem:{background:'#13181b',layers:[{shape:'shield',color:'#b68447',size:83,name:'Shield'},{shape:'shield',size:70,color:'#1d282c',name:'Inset'},{shape:'wings',size:49,color:'#dfd6be',name:'Wings'},{shape:'star',y:34,size:20,color:'#dfd6be',name:'Star'}]}});
let sample=JSON.stringify(appearance);const storage={getItem:k=>k===CUSTOMIZATION_KEY?sample:null,setItem:(k,v)=>{if(k===CUSTOMIZATION_KEY)sample=v;}};
function lineup(){dispose();host.replaceChildren();host.className='';const result={id:'lineup-qa',mode:'multiplayer',map:'Nuketown',completed:true,outcome:'victory',seconds:480,kills:24,headshots:8,deaths:4};const{receipt}=settleMatch({xp:320},result);receipt.saved=false;
const players=Array.from({length:6},(_,i)=>({id:'qa-'+i,name:'SAMPLE '+(i+1),clan:'QA',nameStyle:{color:['#d8b582','#79cfb4','#d7e7f3'][i%3],font:'Arial'},favoriteWeapon:['m1911_zm','mp5k_zm','ak47_zm'][i%3],appearance:{...appearance,model:catalog.players[i%catalog.players.length].id,accessories:{helmet:i%2===0,gear:true}}}));
screen=createEndScreen(host,{result,receipt,players,onAction:a=>document.querySelector('#status').textContent=a});dispose=()=>{screen.dispose();screen=null;};}
function editor(){dispose();host.replaceChildren();host.className='workshop';dispose=mountCustomizationMenu(host,storage,()=>lineup());}
document.querySelector('#lineup').onclick=lineup;document.querySelector('#editor').onclick=editor;lineup();
function frame(){screen?.poll();requestAnimationFrame(frame);}requestAnimationFrame(frame);
