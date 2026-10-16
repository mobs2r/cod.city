// Effects are local gameplay; ownership and all COiNS mutations belong to Omerta.
export const PILLS=Object.freeze([
  {id:'mint-condition',name:'Mint Condition',color:'#9ce9c7',description:'Take 35% less damage for 45 seconds.',seconds:45,damage:.65},
  {id:'quick-fix',name:'Quick Fix',color:'#b6d7ff',description:'Reload 35% faster for 60 seconds.',seconds:60,reload:.65},
  {id:'overtime',name:'Overtime',color:'#ffd497',description:'Double zombie points for 45 seconds.',seconds:45,points:2},
  {id:'pocket-reserve',name:'Pocket Reserve',color:'#e3c1ff',description:'Refill your reserve ammo once.',instant:'ammo'},
  {id:'board-certified',name:'Board Certified',color:'#e6bb96',description:'Repair the map’s broken window boards once.',instant:'boards'},
  {id:'second-wind',name:'Second Wind',color:'#ffb8b8',description:'Restore health and take 35% less damage for 15 seconds.',seconds:15,damage:.65,instant:'health'},
]);
export const pillById=id=>PILLS.find(p=>p.id===id)??null;
export function createPillRun({api,matchId=globalThis.crypto.randomUUID(),ammo=()=>{},boards=()=>{},heal=()=>{},points=()=>{},consume=()=>{},notice=()=>{},canSwallow=()=>true}={}){
  let held=null,active=null,left=0,busy=false,disposed=false,phase=0,elapsed=0,offer=null,dispense=0;
  const applied=new Set();
  function activate(p){active=p;left=p.seconds??0;consume(p);if(p.instant==='ammo')ammo();if(p.instant==='boards')boards();if(p.instant==='health')heal();if(p.points)points(p.points);if(!left)active=null;}
  async function swallow(){
    phase=2;
    try{const receipt=await api('swallow',{match_id:matchId,offer_id:offer.offer_id});
      if(disposed)return;
      if(receipt.consumed!==true||receipt.offer_id!==offer.offer_id||receipt.pill!==held?.id)throw Error('Pill confirmation did not match.');
      if(!applied.has(receipt.offer_id)){applied.add(receipt.offer_id);activate(held);}
      held=offer=null;
    }catch(error){if(!disposed){notice(error.message||'Could not swallow. Try again; the same offer will be checked.');if([400,403,404,409].includes(error.statusCode))held=offer=null;}}
    finally{if(!disposed){phase=3;elapsed=0;}}
  }
  return {
    async collect(){if(disposed||busy||held||active||phase||!api)return false;busy=true;dispense=0;
      try{const value=await api('draw',{match_id:matchId});if(disposed)return false;const p=pillById(value.pill);if(!p||!value.offer_id||value.match_id!==matchId)throw Error('Invalid dispenser response.');offer=value;held=p;dispense=Math.max(dispense,.78);notice(`${p.name} · 5 / D-pad ← to swallow`);return true;}
      catch(error){if(!disposed)notice(error.message||'Dispenser unavailable.');return false;}finally{busy=false;}},
    use(){if(disposed||busy||!held||active||phase||!canSwallow())return false;phase=1;elapsed=0;return true;},
    step(dt){if(disposed||!Number.isFinite(dt)||dt<=0)return;
      // The cabinet keeps moving while the signed inventory response is in
      // flight, then eases a confirmed capsule into its pickup tray.
      if(busy)dispense=Math.min(.72,dispense+dt*1.8);
      else if(held)dispense=Math.min(1,dispense+dt*3.4);
      else dispense=Math.max(0,dispense-dt*4);
      if(phase===1){if(!canSwallow()){phase=0;elapsed=0;}else{elapsed+=dt;if(elapsed>=.65)void swallow();}}
      else if(phase===3){elapsed+=dt;if(elapsed>=.5){phase=0;elapsed=0;}}
      if(active){left=Math.max(0,left-dt);if(!left){if(active.points)points(1);active=null;}}},
    get damageScale(){return active?.damage??1;},get reloadScale(){return active?.reload??1;},
    get busy(){return busy||phase!==0;},get available(){return !!api&&!busy&&!held&&!active&&!phase;},
    get animation(){return phase===1?Math.min(1,elapsed/.65):phase===2?1:phase===3?Math.max(0,1-elapsed/.5):0;},
    get dispenseAnimation(){return busy ? Math.min(.72,dispense+.06*Math.sin(elapsed*18)) : dispense;},
    get color(){return held?.color??'#9ce9c7';},
    get state(){return {held:held?.id??null,active:active?.id??null,seconds:Math.ceil(left),duration:active?.seconds??0,busy:busy||phase!==0,dispensing:busy,dispense:dispense};},
    get label(){return phase===2?'Swallowing…':busy?'Dispensing…':held?`5 / D-pad ← · ${held.name}`:active?`${active.name} · ${Math.ceil(left)}s`:'';},
    dispose(){disposed=true;if(active?.points)points(1);active=held=offer=null;left=phase=0;}
  };
}
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const pillsPoppedText=value=>Number.isSafeInteger(value)&&value>=0?value.toLocaleString('en-US'):'—';
export function pillsMarkup(view={}){
  const data=view.data,disabled=view.busy||!data,counts=new Map((data?.catalog??[]).map(p=>[p.id,p.quantity]));
  const selection=data?.slots??[null,null,null,null,null];
  return `<section class="pills-shop"><h2>Dr. Naughty’s Legally Distinct Pill Shop</h2><div class="pill-dispense"><strong>${data?`${Number(data.balance).toLocaleString()} COiNS`:'Collection'}</strong><button type="button" data-pill-roll ${disabled?'disabled':''}>${view.retry?'Retry roll':'Roll · 1,000 COiNS'}</button><button type="button" data-pill-refresh ${view.busy?'disabled':''} aria-label="Refresh pill collection">↻</button></div><p>One pill per roll · equal odds (1 in 6). Collect in-game; spent only when swallowed.</p><p>PiLLS POPPED: ${pillsPoppedText(data?.pills_popped)}</p><p role="status">${escape(view.message||(!data?'Open your linked Illicit ID to load your collection.':''))}</p><div class="pills-loadout" aria-label="Equipped pills">${selection.map((id,i)=>`<label>Slot ${i+1}<select data-pill-slot="${i}" ${disabled?'disabled':''}><option value="">—</option>${PILLS.map(p=>`<option value="${p.id}" ${id===p.id?'selected':''} ${!counts.get(p.id)||selection.some((v,n)=>n!==i&&v===p.id)?'disabled':''}>${p.name} (${counts.get(p.id)||0})</option>`).join('')}</select></label>`).join('')}</div><div class="pills-catalog">${PILLS.map(p=>`<article style="--pill-color:${p.color}"><i class="pill-shape" aria-hidden="true"></i><h3>${p.name} <small>×${counts.get(p.id)||0}</small></h3><p>${p.description}</p></article>`).join('')}</div></section>`;
}
