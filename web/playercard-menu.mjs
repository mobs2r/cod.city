import { readCustomization, normalizeCustomization, saveCustomization, emblemSVG } from './customization.mjs';
import { exportEmblemProject, importEmblemProject, exportEmblemImage, downloadEmblemFile, EMBLEM_PROJECT_LIMIT } from './emblem-project.mjs';
import { mountEmblemEditor } from './emblem/emblem-editor.mjs';
import { loadCustomizationCatalog, mountCustomizationPreview, finishAvailable } from './customization-preview.mjs';
import { sharedArmory, migrateArmorySelection } from './game/armory-catalog.mjs';
import { cosmeticAccess } from './cosmetic-unlocks.mjs';
import { mountPlayerPreview } from './player-preview.mjs';
import { PLAYER_PART_NAMES } from './player-parts.mjs';
import { playerPaletteMarkup, mountPlayerPalette } from './player-palette.mjs';
import { GLOVE_STYLES } from './player-gloves.mjs';
import { cityWordmark } from './brand.mjs';
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const name=s=>s.replace(/^(iw5_)?card(title|icon)_|^rank_/,'').replaceAll('_',' ');
const finishName=f=>({'standard':'Original','pack-a-punch':'Pack-a-Punch','red-tiger-pattern':'Red Tiger Stripe','blue-tiger-pattern':'Blue Tiger Stripe','solid_camo_woodland':'Woodland Green'}[f.id]??f.name.replace(/\b[a-z]/g,c=>c.toUpperCase()).replace(/^Od$/,'Olive').replace(/\bErdl\b/,'ERDL'));
const orderedFinishes=list=>[...(list??[])].sort((a,b)=>finishOrder(a)-finishOrder(b));
const finishOrder=f=>f.id==='standard'?-10:f.id.endsWith('-pattern')?0:f.id.startsWith('solid_camo')?4:f.id==='camo_gold'?3:f.id==='pack-a-punch'?2:1;
export function mountCustomizationMenu(parent,storage,onClose){
  let value=readCustomization(storage),tab='emblem',catalog={images:[],weapons:[],players:[]},rig,disposed=false,generation=0,editor;
  const events=new AbortController(),signal=events.signal,$=s=>parent.querySelector(s);let armory=[],colorTarget='uniform';
  parent.innerHTML=`<header class="city-dialog-head"><div><small class="custom-brand">${cityWordmark()}</small><h1>MY PLAYERCARD</h1></div><button id="custom-close" aria-label="Back to channels">×</button></header><nav class="profile-tabs custom-tabs" aria-label="Customization sections">${['player','weapon','emblem','playercard'].map(t=>`<button data-tab="${t}" aria-pressed="${t===tab}">${{player:'Player',weapon:'Weapons',emblem:'Emblem',playercard:'Playercard'}[t]}</button>`).join('')}</nav>
  <div class="custom-workspace" data-tab="emblem"><section class="retail-appearance" hidden><canvas id="appearance-preview" aria-label="Original Wii weapon model preview"></canvas><p id="appearance-status" role="status"></p></section>
  <section data-panel="player" hidden><h2>OPERATOR</h2><label>Outfit<select id="custom-player"><option>Loading…</option></select></label><label>Equipped weapon<select id="player-weapon"><option>Loading…</option></select></label><div id="player-accessories" class="player-accessories"></div><div class="player-tint"><label>Color area<select id="player-color-target"><option value="uniform">Uniform</option></select></label>${playerPaletteMarkup()}</div><button id="player-original" class="city-button">Reset all colors</button></section>
  <section data-panel="weapon" hidden><h2>ARMORY</h2><label>Weapon<select id="custom-weapon"><option value="m1911_zm">M1911</option></select></label><label>Camo<select id="custom-skin" disabled><option>Original</option></select></label><h3>CAMOS</h3><div id="camo-library" class="retail-image-grid"></div></section>
  <section class="emblem-editor" data-panel="emblem"><div id="emblem-host"></div></section>
  <section data-panel="playercard" hidden><h2>EDIT PLAYERCARD</h2><div class="playercard-fields"><label>Display name<input id="card-name" maxlength="24" value="${escape(value.playercard.name)}"></label><label>Clan tag<input id="card-clan" maxlength="4" value="${escape(value.playercard.clan)}"></label></div><div id="card-library" class="retail-image-grid"></div></section></div><footer class="custom-bottom"><div id="custom-playercard" class="custom-playercard"></div><div><p id="custom-feedback" role="status" aria-live="polite"></p><button id="custom-done" class="city-button">Done</button></div></footer>`;
  const skinSelect=$('#custom-skin');
  editor=mountEmblemEditor($('#emblem-host'),{emblem:value.emblem,assets:catalog.images,storage,signal,onChange:emblem=>{value.emblem=emblem;render();}});
  $('#emblem-host .ee-top').insertAdjacentHTML('afterend','<div class="ee-tools ee-project"><button type="button" id="export" class="ee-text">Save project</button><label class="ee-text ee-import">Open project<input id="import" type="file" accept="application/json,.json" aria-label="Open layered emblem project"></label><button type="button" class="ee-text" data-image-export="png">Export PNG</button><button type="button" class="ee-text" data-image-export="svg">Export SVG</button></div>');
  $('#emblem-host [data-side-panel="slots"] .ee-tools').remove();
  $('#emblem-host').addEventListener('emblem-feedback',e=>{$('#custom-feedback').textContent=e.detail;},{signal});
  $('#custom-player').parentElement.insertAdjacentHTML('afterend','<label>Gloves<select id="player-gloves"><option value="outfit">Match outfit</option></select></label>');
  const palette=mountPlayerPalette(parent,{signal,onChange:tint=>{Object.assign(currentColor(),{tint,hue:110,saturation:0,lightness:50});rig?.setAppearance?.(value);render();}});
  function finishChoices(){
    $('#custom-weapon').value=value.weapon;
    const entry=catalog.weapons.find(w=>w.id===value.weapon),finishes=orderedFinishes(catalog.finishes??[{id:'standard',name:'Original texture',available:true}]);
    skinSelect.innerHTML=finishes.filter(f=>finishAvailable(entry,f)).map(f=>`<option value="${f.id}">${escape(finishName(f))}</option>`).join('');
    skinSelect.disabled=!entry;const saved=value.weaponSkins[value.weapon]??'standard';skinSelect.value=finishes.some(f=>f.id===saved&&finishAvailable(entry,f))?saved:'standard';if(entry){value.skin=skinSelect.value;value.weaponSkins[value.weapon]=skinSelect.value;}
  }
  function render(){
    value=normalizeCustomization(value);try{saveCustomization(storage,value);$('#custom-feedback').textContent='';}catch{$('#custom-feedback').textContent='Could not save';}
    const card=$('#custom-playercard'),background=catalog.images.find(i=>i.kind==='playercard'&&i.id===value.playercard.background);
    card.style.backgroundImage=background?`url("${background.route}")`:'';card.innerHTML='<div class="playercard-emblem">'+emblemSVG(value,catalog.images,'card')+'</div><div><b>'+escape(value.playercard.name||'Local Player')+'</b><small>'+escape(value.playercard.clan?'['+value.playercard.clan+']':'cod.city')+'</small></div>';
  }
  function cards(){ $('#card-library').innerHTML=catalog.images.filter(i=>i.kind==='playercard').map(i=>`<button data-card="${i.id}" aria-pressed="${value.playercard.background===i.id}"><img src="${i.route}" alt="${escape(name(i.name))}" loading="lazy"><span>${escape(name(i.name))}</span></button>`).join('');$('#card-library').querySelectorAll('button').forEach(b=>b.onclick=()=>{value.playercard.background=b.dataset.card;render();cards();}); }
  function camos(){const finishes=orderedFinishes(catalog.finishes).filter(f=>f.available&&f.id!=='standard');$('#camo-library').innerHTML=finishes.map(f=>`<button data-finish="${f.id}" aria-pressed="${skinSelect.value===f.id}"><img src="${f.route}" alt="" loading="lazy"><span>${escape(finishName(f))}</span></button>`).join('');$('#camo-library').querySelectorAll('button').forEach(b=>b.onclick=()=>selectFinish(b.dataset.finish));}
  function library(){ editor?.setAssets(catalog.images);camos();cards(); }
  function playerChoices(){const select=$('#custom-player');select.innerHTML=catalog.players.map(p=>`<option value="${p.id}">${escape(p.name+' · '+p.outfit)}</option>`).join('');select.disabled=!catalog.players.length;if(!catalog.players.some(p=>p.id===value.model)&&catalog.players.length)value.model=catalog.players[0].id;select.value=value.model;
    const choices=GLOVE_STYLES.filter(g=>catalog.players.some(p=>p.id===g.id));
    $('#player-gloves').innerHTML='<option value="outfit">Match outfit</option>'+choices.map(g=>`<option value="${g.id}">${g.name}</option>`).join('');
    if(value.gloves!=='outfit'&&!choices.some(g=>g.id===value.gloves))value.gloves='outfit';$('#player-gloves').value=value.gloves;
  }
  function currentColor(){return colorTarget==='uniform'?value:value.accessoryColors[colorTarget];}
  function syncColorControls(){palette.sync(currentColor());}
  function partControls(parts=[]){
    if(!parts.length){$('.player-tint').hidden=true;$('#player-gloves').disabled=true;return;}
    $('#player-gloves').disabled=!parts.includes('gloves');
    $('#player-accessories').innerHTML=parts.filter(p=>p==='helmet'||p==='gear').map(p=>`<label><input type="checkbox" data-player-part="${p}" ${value.accessories[p]?'checked':''}>${PLAYER_PART_NAMES[p]}</label>`).join('');
    $('#player-accessories').querySelectorAll('input').forEach(i=>i.onchange=()=>{value.accessories[i.dataset.playerPart]=i.checked;rig?.setAppearance(value);render();});
    const available=parts.filter(p=>PLAYER_PART_NAMES[p]);if(!available.includes(colorTarget))colorTarget=available[0]??'uniform';
    $('#player-color-target').innerHTML=available.map(p=>`<option value="${p}">${PLAYER_PART_NAMES[p]}</option>`).join('');$('#player-color-target').value=colorTarget;
    $('.player-tint').hidden=!available.length;syncColorControls();rig?.setFocus?.(colorTarget);
  }
  async function preview({demo=true}={}){ const n=++generation;rig?.dispose();rig=null;const player=tab==='player';$('.retail-appearance').hidden=!player&&tab!=='weapon';if(!player&&tab!=='weapon')return;const entry=player?catalog.players.find(p=>p.id===value.model):catalog.weapons.find(w=>w.id===value.weapon),status=$('#appearance-status'),canvas=$('#appearance-preview');canvas.setAttribute('aria-label',player?'Player model preview: drag to rotate, scroll to zoom':'Weapon model preview: drag to rotate, scroll to zoom');canvas.hidden=!entry;status.hidden=false;if(player)partControls();if(!entry){status.textContent=player?'Player assets unavailable':'Weapon unavailable';return;}finishChoices();if(!player)camos();$('#player-weapon').value=value.weapon;const finish=catalog.finishes?.find(f=>f.id===value.weaponSkins[value.weapon]);status.textContent='Loading…';try{const current=()=>!disposed&&n===generation;const result=player?await mountPlayerPreview(canvas,entry,status,current,value,{weapon:catalog.weapons.find(w=>w.id===value.weapon),finish,gloves:catalog.players.find(p=>p.id===value.gloves)}):await mountCustomizationPreview(canvas,entry,status,current,finish,{demo});if(!current())result.dispose();else{rig=result;if(player)partControls(result.parts);}}catch(error){if(!disposed&&n===generation){status.hidden=false;status.textContent='Could not load preview';console.error(error);}} }

  parent.querySelectorAll('.custom-tabs [data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;$('.custom-workspace').dataset.tab=tab;parent.querySelectorAll('.custom-tabs button').forEach(other=>other.setAttribute('aria-pressed',String(other===b)));parent.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==tab);preview();});
  for(const key of ['name','clan'])$('#card-'+key).oninput=e=>{value.playercard[key]=e.target.value;render();};
  $('#custom-weapon').onchange=e=>{value.weapon=e.target.value;value.skin=value.weaponSkins[value.weapon]??'standard';render();preview();};
  function selectFinish(id){const finish=catalog.finishes?.find(f=>f.id===id),entry=catalog.weapons.find(w=>w.id===value.weapon);if(!finishAvailable(entry,finish)||!cosmeticAccess(finish,{preview:true}).unlocked)return;value.skin=finish.id;value.weaponSkins[value.weapon]=finish.id;skinSelect.value=finish.id;render();preview({demo:false});}
  skinSelect.onchange=e=>selectFinish(e.target.value);
  $('#custom-player').onchange=e=>{value.model=e.target.value;render();preview();};
  $('#player-weapon').onchange=e=>{value.weapon=e.target.value;value.skin=value.weaponSkins[value.weapon]??'standard';render();preview();};
  $('#player-color-target').onchange=e=>{colorTarget=e.target.value;syncColorControls();rig?.setFocus?.(colorTarget);};
  $('#player-gloves').onchange=e=>{value.gloves=e.target.value;colorTarget='gloves';render();preview();};
  $('#player-original').onclick=()=>{Object.assign(value,{tint:null,hue:110,saturation:0,lightness:50});for(const c of Object.values(value.accessoryColors))Object.assign(c,{tint:null,hue:110,saturation:0,lightness:50});syncColorControls();rig?.setAppearance?.(value);render();};
  $('#export').onclick=()=>downloadEmblemFile(new Blob([exportEmblemProject(value)],{type:'application/json'}),'cod-city-emblem.json');
  parent.querySelectorAll('[data-image-export]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const type=b.dataset.imageExport;downloadEmblemFile(await exportEmblemImage(value,catalog.images,{type}),'cod-city-emblem.'+type);$('#custom-feedback').textContent='Exported '+type.toUpperCase();}catch{$('#custom-feedback').textContent='Export failed: an emblem image is unavailable.';}finally{if(!disposed)b.disabled=false;}});
  $('#import').onchange=async e=>{const file=e.target.files[0];if(!file)return;try{if(file.size>EMBLEM_PROJECT_LIMIT)throw Error();const data=importEmblemProject(await file.text());value=normalizeCustomization({...value,emblem:data.emblem,playercard:data.playercard});editor.setEmblem(value.emblem);$('#card-name').value=value.playercard.name;$('#card-clan').value=value.playercard.clan;render();$('#custom-feedback').textContent='Project loaded · '+value.emblem.layers.length+' layers';}catch{$('#custom-feedback').textContent='Invalid emblem project · JSON only, maximum 128 KB';}e.target.value='';};
  $('#custom-close').onclick=$('#custom-done').onclick=onClose;render();loadCustomizationCatalog().then(c=>{if(disposed)return;catalog=c;armory=sharedArmory(c.weapons);if(!value.playercard.background)value.playercard.background=c.images.find(i=>i.kind==='playercard')?.id||'';$('#custom-weapon').innerHTML=armory.map(g=>`<option value="${g.entry.id}">${escape(g.name)}</option>`).join('');$('#player-weapon').innerHTML=$('#custom-weapon').innerHTML;value=migrateArmorySelection(value,armory);playerChoices();finishChoices();library();render();if(tab==='weapon'||tab==='player')preview();}).catch(()=>{if(!disposed)$('#custom-feedback').textContent='Could not load assets';});
  return()=>{disposed=true;generation++;events.abort();rig?.dispose();editor.dispose();};
}
