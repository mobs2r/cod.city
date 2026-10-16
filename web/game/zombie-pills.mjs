// Optional local-run modifiers. Free, one use per run; never account items or paid rolls.
export const PILLS=Object.freeze([
  {id:'mint-condition',name:'Mint Condition',color:'#9ce9c7',description:'Take 35% less damage for 45 seconds.',seconds:45,damage:.65},
  {id:'quick-fix',name:'Quick Fix',color:'#b6d7ff',description:'Reload 35% faster for 60 seconds.',seconds:60,reload:.65},
  {id:'overtime',name:'Overtime',color:'#ffd497',description:'Double zombie points for 45 seconds.',seconds:45,points:2},
  {id:'pocket-reserve',name:'Pocket Reserve',color:'#e3c1ff',description:'Refill your reserve ammo once.',instant:'ammo'},
  {id:'board-certified',name:'Board Certified',color:'#e6bb96',description:'Repair the map’s broken window boards once.',instant:'boards'},
  {id:'second-wind',name:'Second Wind',color:'#ffb8b8',description:'Restore health and take 35% less damage for 15 seconds.',seconds:15,damage:.65,instant:'health'},
]);
export const pillById=id=>PILLS.find(p=>p.id===id)??null;
export const rollPill=(random=Math.random)=>PILLS[Math.min(PILLS.length-1,Math.max(0,Math.floor(random()*PILLS.length)))];
export function createPillRun(id,{ammo=()=>{},boards=()=>{},heal=()=>{},points=()=>{},consume=()=>{}}={}){
  let held=pillById(id),active=null,left=0,used=false;
  return {
    use(){if(!held||used)return false;used=true;active=held;held=null;left=active.seconds??0;consume(active);if(active.instant==='ammo')ammo();if(active.instant==='boards')boards();if(active.instant==='health')heal();if(active.points)points(active.points);if(!left)active=null;return true;},
    step(dt){if(!active||!Number.isFinite(dt)||dt<=0)return;left=Math.max(0,left-dt);if(!left){if(active.points)points(1);active=null;}},
    get damageScale(){return active?.damage??1;},get reloadScale(){return active?.reload??1;},
    get state(){return {held:held?.id??null,active:active?.id??null,seconds:Math.ceil(left),used};},
    get label(){return held?`5 / D-pad ← · ${held.name}`:active?`${active.name} · ${Math.ceil(left)}s`:used?'PiLL USED':'';},
    dispose(){if(active?.points)points(1);active=held=null;left=0;}
  };
}
export function pillsMarkup(held){
  const selected=pillById(held);
  return `<section class="pills-shop"><h2>Dr. Naughty’s Legally Distinct Pill Shop</h2><p>Free · one use per solo run · pill-assisted runs don’t set records.</p><div class="pill-dispense">${selected?`<strong style="--pill-color:${selected.color}">${selected.name}</strong><p>${selected.description}</p><button type="button" data-pill-clear>Leave behind</button>`:'<button type="button" data-pill-roll>Roll a pill</button>'}</div><div class="pills-catalog">${PILLS.map(p=>`<article style="--pill-color:${p.color}"><i class="pill-shape" aria-hidden="true"></i><h3>${p.name}</h3><p>${p.description}</p></article>`).join('')}</div></section>`;
}
