// Effects are local gameplay only. Omerta owns the inventory, roll, equip, and
// consumption receipt; this code cannot create a PiLL or award COiNS.
import {PILL_CATALOG,pillById,PILL_LOADOUT_SIZE} from './pill-catalog.mjs';
export {pillById};
export const PILLS=PILL_CATALOG;

const CORE_POWERUPS=Object.freeze(['nuke','full_ammo','double_points','insta_kill','carpenter','fire_sale']);
const finite=n=>Number.isFinite(n)&&n>0?n:0;

export function createPillRun({api,matchId=globalThis.crypto.randomUUID(),ammo=()=>{},boards=()=>{},heal=()=>{},points=()=>{},consume=()=>{},notice=()=>{},canSwallow=()=>true,onEffect=()=>{}}={}){
  let held=null,active=null,left=0,rounds=0,charges=0,busy=false,disposed=false,phase=0,elapsed=0,offer=null,dispense=0;
  const applied=new Set();
  const announce=(p,suffix='')=>notice(`${p.name}${suffix}`);
  function apply(p,source='swallow'){
    const e=p.effect??{};
    if(e.action==='powerup'&&e.powerup)onEffect('powerup',{name:e.powerup,pill:p,source});
    else if(e.action==='allPowerups')for(const name of CORE_POWERUPS)onEffect('powerup',{name,pill:p,source});
    else if(e.action==='randomPowerup')onEffect('powerup',{name:CORE_POWERUPS[Math.floor(Math.random()*CORE_POWERUPS.length)],pill:p,source});
    else if(e.action)onEffect(e.action,{pill:p,source});
    if(e.pointsToAmmo)onEffect('pointsToAmmo',{every:e.pointsToAmmo,pill:p,source});
    if(e.windowRepair)boards();
    if(e.action==='allPerks')onEffect('allPerks',{pill:p,source});
    if(e.action==='randomPerk')onEffect('randomPerk',{pill:p,source});
    if(e.action==='reviveSquad')onEffect('reviveSquad',{pill:p,source});
    if(e.action==='checkpoint')onEffect('checkpoint',{pill:p,source});
    if(e.action==='rerollMega')onEffect('rerollMega',{pill:p,source});
    if(e.action==='fullPower')onEffect('fullPower',{pill:p,source});
  }
  function healIfNeeded(p){if(p.effect?.heal||p.id==='second-wind')heal();if(p.id==='pocket-reserve')ammo();if(p.id==='board-certified')boards();}
  function clearActive(reason='expired'){if(active?.effect?.points)points(1);if(active)onEffect('end',{pill:active,reason});active=null;left=rounds=charges=0;}
  function activate(p){
    const e=p.effect??{};active=p;left=finite(e.seconds);rounds=Number.isInteger(e.rounds)&&e.rounds>0?e.rounds:0;charges=Number.isInteger(e.charges)&&e.charges>0?e.charges:0;
    consume(p);healIfNeeded(p);if(e.points)points(e.points);onEffect('activate',{pill:p});apply(p);if(charges>0)charges--;
    if(!left&&!rounds&&!charges&&!e.until&&!e.trigger)active=null;
  }
  function useCharge(){if(!active||charges<=0||busy||phase||!canSwallow())return false;charges--;if(active.effect?.seconds)left=finite(active.effect.seconds);apply(active,'charge');announce(active,charges?` · ${charges} charge${charges===1?'':'s'} left`:' · depleted');if(!left&&!rounds&&!charges&&!active.effect?.until&&!active.effect?.trigger)clearActive('depleted');return true;}
  async function swallow(){
    phase=2;
    try{const receipt=await api('swallow',{match_id:matchId,offer_id:offer.offer_id});
      if(disposed)return;
      if(receipt.consumed!==true||receipt.offer_id!==offer.offer_id||receipt.pill!==held?.id)throw Error('PiLL confirmation did not match.');
      if(!applied.has(receipt.offer_id)){applied.add(receipt.offer_id);activate(held);}held=offer=null;
    }catch(error){if(!disposed){notice(error.message||'Could not swallow. Try again; the same PiLL will be checked.');if([400,403,404,409].includes(error.statusCode))held=offer=null;}}
    finally{if(!disposed){phase=3;elapsed=0;}}
  }
  return {
    async collect(){if(disposed||busy||held||active||phase||!api)return false;busy=true;dispense=0;
      try{const value=await api('draw',{match_id:matchId});if(disposed)return false;const p=pillById(value.pill);if(!p||!value.offer_id||value.match_id!==matchId)throw Error('Invalid dispenser response.');offer=value;held=p;dispense=Math.max(dispense,.78);announce(p,' · 5 / D-pad ← to swallow');return true;}
      catch(error){if(!disposed)notice(error.message||'Dispenser unavailable.');return false;}finally{busy=false;}},
    use(){if(active?.effect?.charges&&charges>0)return useCharge();if(disposed||busy||!held||active||phase||!canSwallow())return false;phase=1;elapsed=0;return true;},
    trigger(type,payload={}){if(!active)return false;const e=active.effect??{};
      if(type==='round_end'&&rounds){rounds--;if(!rounds&&!left&&!charges&&!e.until&&!e.trigger)clearActive('rounds');return true;}
      if(type==='points'&&e.pointsToAmmo){const earned=Math.max(0,Math.floor(payload.amount??0));const bullets=Math.floor(earned/e.pointsToAmmo);if(bullets)onEffect('reserveAmmo',{amount:bullets,pill:active});return !!bullets;}
      if((e.trigger===type||e.until===type)&&type!=='round_end'){onEffect(type,{...payload,pill:active});if(e.until)clearActive(type);return true;}return false;
    },
    step(dt){if(disposed||!Number.isFinite(dt)||dt<=0)return;if(busy)dispense=Math.min(.72,dispense+dt*1.8);else if(held)dispense=Math.min(1,dispense+dt*3.4);else dispense=Math.max(0,dispense-dt*4);if(phase===1){if(!canSwallow()){phase=0;elapsed=0;}else{elapsed+=dt;if(elapsed>=.65)void swallow();}}else if(phase===3){elapsed+=dt;if(elapsed>=.5){phase=0;elapsed=0;}}if(active&&left){left=Math.max(0,left-dt);if(!left&&!rounds&&!charges&&!active.effect?.until&&!active.effect?.trigger)clearActive('time');}},
    get damageScale(){return active?.effect?.damage??1;},get reloadScale(){return active?.effect?.reload??1;},get adsScale(){return active?.effect?.adsMove??1;},get meleeScale(){return active?.effect?.meleeDamage??1;},get explosiveImmune(){return !!active?.effect?.explosiveImmune;},get fireWhileSprint(){return !!active?.effect?.fireWhileSprint;},get unlimitedAmmo(){return !!active?.effect?.unlimitedAmmo;},get stockFire(){return !!active?.effect?.stockFire;},get untargeted(){return active?.effect?.action==='untarget'&&left>0;},get taunting(){return active?.effect?.action==='taunt'&&left>0;},get slowingEnemies(){return !!active?.effect?.slowEnemies;},get freezingEnemies(){return !!active?.effect?.seenFreeze||active?.effect?.action==='freeze'&&left>0;},get headDrama(){return !!active?.effect?.headDrama;},
    get busy(){return busy||phase!==0;},get available(){return !!api&&!busy&&!held&&!active&&!phase;},get animation(){return phase===1?Math.min(1,elapsed/.65):phase===2?1:phase===3?Math.max(0,1-elapsed/.5):0;},get dispenseAnimation(){return busy?Math.min(.72,dispense+.06*Math.sin(elapsed*18)):dispense;},get color(){return held?.color??active?.color??'#9ce9c7';},
    get state(){return {held:held?.id??null,active:active?.id??null,seconds:Math.ceil(left),rounds,charges,duration:active?.effect?.seconds??0,busy:busy||phase!==0,dispensing:busy,dispense};},
    get label(){return phase===2?'Swallowing…':busy?'Dispensing…':held?`5 / D-pad ← · ${held.name}`:active?`${active.name}${charges?` · ${charges} charge${charges===1?'':'s'}`:rounds?` · ${rounds} round${rounds===1?'':'s'}`:left?` · ${Math.ceil(left)}s`:''}`:'';},
    dispose(){disposed=true;clearActive('dispose');held=offer=null;left=rounds=charges=phase=0;}
  };
}
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const pillsPoppedText=value=>Number.isSafeInteger(value)&&value>=0?value.toLocaleString('en-US'):'—';
export function pillsMarkup(view={}){
  const data=view.data,disabled=view.busy||!data,source=data?.catalog?.length?data.catalog:PILLS,catalog=source.map(server=>({...pillById(server.id),...server})).filter(p=>p.id),counts=new Map(catalog.map(p=>[p.id,p.quantity??0]));
  const selection=(data?.slots??Array(PILL_LOADOUT_SIZE).fill(null)).slice(0,PILL_LOADOUT_SIZE);
  return `<section class="pills-shop"><h2>Dr. Naughty’s PiLL Cabinet</h2><div class="pill-dispense"><strong>${data?`${Number(data.balance).toLocaleString()} COiNS`:'Collection'}</strong><button type="button" data-pill-roll ${disabled?'disabled':''}>${view.retry?'Retry roll':'Roll · 1,000 COiNS'}</button><button type="button" data-pill-refresh ${view.busy?'disabled':''} aria-label="Refresh PiLL collection">↻</button></div><p>One PiLL per roll · equal odds (1 in ${Math.max(1,catalog.length)}). Server inventory is spent only after a confirmed swallow.</p><p>Five equipped PiLLs · PiLLS POPPED: ${pillsPoppedText(data?.pills_popped)}</p><p role="status">${escape(view.message||(!data?'Open your linked Illicit ID to load your collection.':''))}</p><div class="pills-loadout" aria-label="Equipped PiLLs">${selection.map((id,i)=>`<label>Slot ${i+1}<select data-pill-slot="${i}" ${disabled?'disabled':''}><option value="">—</option>${catalog.map(p=>`<option value="${p.id}" ${id===p.id?'selected':''} ${!counts.get(p.id)||selection.some((v,n)=>n!==i&&v===p.id)?'disabled':''}>${escape(p.name)} (${counts.get(p.id)||0})</option>`).join('')}</select></label>`).join('')}</div><div class="pills-catalog">${catalog.map(p=>`<article style="--pill-color:${escape(p.color??'#9ce9c7')}"><i class="pill-shape" aria-hidden="true"></i><h3>${escape(p.name)} <small>${escape(p.rarity??'collection')} · ×${counts.get(p.id)||0}</small></h3><p>${escape(p.description??'')}</p></article>`).join('')}</div></section>`;
}
