import { readCustomization, normalizeCustomization, saveCustomization, mergeLockerCustomization, emblemSVG } from './customization.mjs';
import { createEditorAssetFetch } from './editor-assets.mjs';
import { mountLoadoutCape } from './loadout-cape.mjs';
import { accountRequest } from './illicit-account.mjs';
import { exportEmblemProject, importEmblemProject, exportEmblemImage, downloadEmblemFile, EMBLEM_PROJECT_LIMIT } from './emblem-project.mjs';
import { mountEmblemEditor } from './emblem/emblem-editor.mjs';
import { loadCustomizationCatalog, mountCustomizationPreview, finishAvailable } from './customization-preview.mjs';
import { sharedArmory, migrateArmorySelection } from './game/armory-catalog.mjs';
import { cosmeticAccess } from './cosmetic-unlocks.mjs';
import { BACKPACK_CHARMS } from './player-backpack.mjs';
import { CROSSHAIRS, applyCrosshair } from './crosshairs.mjs';
import { mountCrosshairEditor } from './crosshair-editor.mjs';
import { loadCrosshairState } from './game/crosshair-style.mjs';
import { camoUnlocked, weaponUnlockNotes } from './game/progression.mjs';
import { readProfile } from './profile.mjs';
import { mountPlayerPreview } from './player-preview.mjs';
import { PLAYER_PART_NAMES } from './player-parts.mjs';
import { OPERATOR_EMOTES } from './operator-emotes.mjs';
import { readEmoteWheel, saveEmoteWheel } from './game/emote-wheel.mjs';
import { playerPaletteMarkup, mountPlayerPalette } from './player-palette.mjs';
import { paintPlayerColor, writeStoredPlayerColor } from './game/player-color.mjs';
import { GLOVE_STYLES } from './player-gloves.mjs';
import { KAYKIT_SKINS } from './cosmetics/kaykit/catalog.mjs';
import { SKIN_PRESETS } from './game/skin-tone.mjs';
import { acceptHeadId, characterHeadOptions, classifyHeadModel } from './game/head-models.mjs';
import { noteLookChanged, publishPlayerLook, writeLookCvars } from './game/look-sync.mjs';
import { cityWordmark } from './brand.mjs';
import {mountWeaponThumbnails} from './weapon-thumbnails.mjs';
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const name=s=>s.replace(/^(iw5_)?card(title|icon)_|^rank_/,'').replaceAll('_',' ');
const finishName=f=>({'standard':'Original','pack-a-punch':'Pack-a-Punch','red-tiger-pattern':'Red Tiger Stripe','blue-tiger-pattern':'Blue Tiger Stripe','solid_camo_woodland':'Woodland Green'}[f.id]??f.name.replace(/\b[a-z]/g,c=>c.toUpperCase()).replace(/^Od$/,'Olive').replace(/\bErdl\b/,'ERDL'));
const orderedFinishes=list=>[...(list??[])].sort((a,b)=>finishOrder(a)-finishOrder(b));
const finishOrder=f=>f.id==='standard'?-10:f.id.endsWith('-pattern')?0:f.textured?1.2:f.id.startsWith('solid_camo')?4:f.id==='camo_gold'?3:f.id==='pack-a-punch'?2:1;
export function mountCustomizationMenu(parent,storage,onClose){
  let value=readCustomization(storage),tab='player',catalog={images:[],weapons:[],players:[]},rig,disposed=false,generation=0,editor,cape,capeFrame=0,previewFrame=0,locker=null,thumbnails=()=>{},crosshairEditor=null;
  const assetFetch=createEditorAssetFetch({preview:()=>catalog.previewFeed===true});
  const artRoute=route=>catalog.previewFeed&&route?.startsWith('/api/customization/files/')?'/api/backpack-preview/file?route='+encodeURIComponent(route):route;
  const events=new AbortController(),signal=events.signal,$=s=>parent.querySelector(s);let armory=[],colorTarget='player';
  parent.innerHTML=`<header class="city-dialog-head"><div><small class="custom-brand">${cityWordmark()}</small><h1>MY PLAYERCARD</h1></div><button id="custom-close" aria-label="Back to channels">×</button></header><nav class="profile-tabs custom-tabs" aria-label="Customization sections">${['player','weapon','emblem','playercard','crosshair'].map(t=>`<button data-tab="${t}" aria-pressed="${t===tab}">${{player:'Player',weapon:'Weapons',emblem:'Emblem',playercard:'Playercard',crosshair:'Crosshair'}[t]}</button>`).join('')}</nav>
  <div class="custom-workspace" data-tab="player"><section class="retail-appearance"><canvas id="appearance-preview" aria-label="Character preview: drag to rotate, scroll to zoom"></canvas><p id="appearance-status" role="status"></p></section>
  <section data-panel="player"><h2>HOODED OPERATIVE</h2><label>Head<select id="player-head"><option value="outfit">CIA operative</option></select></label><fieldset class="skin-tone-picker"><legend>SKIN TONE</legend><p>Bare skin on the hands, arms, and face. Gloves and sleeves stay as they are.</p><div id="skin-tone-swatches" class="skin-tone-swatches"></div><label class="skin-tone-custom">Custom<input type="color" id="skin-tone-custom" value="#c68642"></label><button type="button" id="skin-tone-original" class="city-button">Original skin</button></fieldset><label>Skin<select id="player-skin"><option value="default">CIA operative</option></select></label><label id="player-eye-controls" hidden>Zombie eye glow<input type="color" id="player-eye-color" value="${value.zombieEyeColor}"></label><label>Gloves<select id="player-gloves"><option value="outfit">CIA gloves</option></select></label><label>Equipped weapon<select id="player-weapon"><option>Loading…</option></select></label><label>Cape<select id="player-cape" disabled><option value="none">No cape</option></select></label><label>Back charm<select id="player-charm"><option value="none">No charm</option></select></label><fieldset class="crosshair-picker"><legend>CROSSHAIR</legend><div id="crosshair-library" class="crosshair-grid"></div></fieldset><fieldset class="emote-wheel-setup"><legend>EMOTE WHEEL</legend><p>Hold B in a match. A tap plays slot 1. Scroll the wheel for more emotes.</p>${[0,1,2,3,4,5,6,7].map(i=>`<label>Slot ${i+1}<select data-emote-slot="${i}"></select></label>`).join('')}</fieldset><div class="player-tint"><label>Color area<select id="player-color-target"><option value="player">Player colour</option><option value="uniform">Uniform</option></select></label>${playerPaletteMarkup()}<p class="player-color-note">Free-for-all wears this colour. Team matches keep the team colour and use it on the gloves, boots and scarf.</p></div><button id="player-original" class="city-button">Reset all colors</button></section>
  <section data-panel="weapon" hidden><h2>ARMORY</h2><label>Weapon<select id="custom-weapon"><option value="m1911_zm">M1911</option></select></label><label>Camo<select id="custom-skin" disabled><option>Original</option></select></label><h3>CAMOS</h3><div id="camo-library" class="retail-image-grid"></div><h3>WEAPON LEVEL</h3><ul id="weapon-unlocks"></ul></section>
  <section class="emblem-editor" data-panel="emblem" hidden><div id="emblem-host"></div></section>
  <section data-panel="playercard" hidden><h2>EDIT PLAYERCARD</h2><div class="playercard-fields"><label>Display name<input id="card-name" maxlength="24" value="${escape(value.playercard.name)}"></label><label>Clan tag<input id="card-clan" maxlength="4" value="${escape(value.playercard.clan)}"></label></div><div id="card-library" class="retail-image-grid"></div></section>
  <section data-panel="crosshair" hidden><h2>CROSSHAIR</h2><div id="crosshair-editor"></div></section></div><footer class="custom-bottom"><div id="custom-playercard" class="custom-playercard"></div><div><p id="custom-feedback" role="status" aria-live="polite"></p><button id="custom-done" class="city-button">Done</button></div></footer>`;
  const skinSelect=$('#custom-skin');
  parent.querySelector('h1').textContent='CHARACTER EDITOR';
  editor=mountEmblemEditor($('#emblem-host'),{emblem:value.emblem,assets:catalog.images,storage,signal,onChange:emblem=>{value.emblem=emblem;render();}});
  $('#emblem-host .ee-top').insertAdjacentHTML('afterend','<div class="ee-tools ee-project"><button type="button" id="export" class="ee-text">Save project</button><label class="ee-text ee-import">Open project<input id="import" type="file" accept="application/json,.json" aria-label="Open layered emblem project"></label><button type="button" class="ee-text" data-image-export="png">Export PNG</button><button type="button" class="ee-text" data-image-export="svg">Export SVG</button></div>');
  $('#emblem-host [data-side-panel="slots"] .ee-tools').remove();
  $('#emblem-host').addEventListener('emblem-feedback',e=>{$('#custom-feedback').textContent=e.detail;},{signal});
  const palette=mountPlayerPalette(parent,{signal,onChange:tint=>{
    if(colorTarget==='player'){value.playerColor=tint;writeStoredPlayerColor(storage,tint);}
    else Object.assign(currentColor(),{tint,hue:110,saturation:0,lightness:50});
    rig?.setAppearance?.(previewLook());render();
  }});
  function finishChoices(){
    $('#custom-weapon').value=value.weapon;
    const entry=catalog.weapons.find(w=>w.id===value.weapon),finishes=orderedFinishes(catalog.finishes??[{id:'standard',name:'Original texture',available:true}]);
    skinSelect.innerHTML=finishes.filter(f=>finishAvailable(entry,f)).map(f=>`<option value="${f.id}">${escape(finishName(f))}</option>`).join('');
    skinSelect.disabled=!entry;const saved=value.weaponSkins[value.weapon]??'standard';skinSelect.value=finishes.some(f=>f.id===saved&&finishAvailable(entry,f))?saved:'standard';if(entry){value.skin=skinSelect.value;value.weaponSkins[value.weapon]=skinSelect.value;}
  }
  function render(){
    value=normalizeCustomization(value);try{saveCustomization(storage,value);noteLookChanged(value);writeLookCvars(storage,value);publishPlayerLook();$('#custom-feedback').textContent='';}catch{$('#custom-feedback').textContent='Could not save';}
    applyCrosshair(parent.ownerDocument,storage);
    const card=$('#custom-playercard'),background=catalog.images.find(i=>i.kind==='playercard'&&i.id===value.playercard.background);
    card.style.backgroundImage=background?`url("${background.route}")`:'';card.innerHTML='<div class="playercard-emblem">'+emblemSVG(value,catalog.images,'card')+'</div><div><b>'+escape(value.playercard.name||'Local Player')+'</b><small>'+escape(value.playercard.clan?'['+value.playercard.clan+']':'cod.city')+'</small></div>';
  }
  let cardLimit=64;
  function cards(){const choices=catalog.images.filter(i=>i.kind==='playercard'), unlocked=readProfile(storage).career?.unlocks?.cards??[];$('#card-library').innerHTML=(unlocked.length?`<p class="career-cards">Challenge cards: ${unlocked.map(escape).join(', ')}</p>`:'')+choices.slice(0,cardLimit).map(i=>`<button data-card="${i.id}" aria-pressed="${value.playercard.background===i.id}"><img src="${escape(artRoute(i.route))}" alt="${escape(name(i.name))}" loading="lazy" decoding="async"><span>${escape(name(i.name))}</span></button>`).join('')+(choices.length>cardLimit?'<button type="button" data-more-cards>More…</button>':'');$('#card-library').querySelectorAll('[data-card]').forEach(b=>b.onclick=()=>{value.playercard.background=b.dataset.card;render();cards();});$('#card-library [data-more-cards]')?.addEventListener('click',()=>{cardLimit+=64;cards();});}
  function camos(){thumbnails();const profile=readProfile(storage), finishes=orderedFinishes(catalog.finishes).filter(f=>(f.available||f.procedural)&&f.id!=='standard');$('#camo-library').innerHTML=finishes.map(f=>{const open=camoUnlocked(profile,value.weapon,f.id);return `<button data-finish="${f.id}" aria-pressed="${skinSelect.value===f.id}" ${open?'':'disabled'}><canvas data-weapon-thumbnail data-weapon="${escape(value.weapon)}" data-finish="${escape(f.id)}" aria-label="${escape(finishName(f))} on selected gun" style="width:100%;height:86px"></canvas><span>${escape(finishName(f))}</span></button>`;}).join('');thumbnails=mountWeaponThumbnails($('#camo-library'),{catalog,fetchImpl:assetFetch});$('#camo-library').querySelectorAll('button').forEach(b=>b.onclick=()=>selectFinish(b.dataset.finish));const notes=$('#weapon-unlocks');if(notes)notes.innerHTML=weaponUnlockNotes(profile,value.weapon).map(line=>`<li>${escape(line)}</li>`).join('');}
  function library(){ editor?.setAssets(catalog.images);if(tab==='weapon')camos();if(tab==='playercard')cards(); }
  function eyeControls(){$('#player-eye-controls').hidden=!/^c_ger_zombie_head[1-4]$/.test(value.head);$('#player-eye-color').value=value.zombieEyeColor;}
  function skinToneChoices(){
    const host=$('#skin-tone-swatches');if(!host)return;
    host.innerHTML=SKIN_PRESETS.map(p=>`<button type="button" data-skin-tone="${p.hex}" style="--swatch:${p.hex}" aria-label="${escape(p.name)}" aria-pressed="${value.skinTone===p.hex}"></button>`).join('');
    host.querySelectorAll('[data-skin-tone]').forEach(button=>button.onclick=()=>{value.skinTone=button.dataset.skinTone;rig?.setAppearance?.(previewLook());render();skinToneChoices();});
    const input=$('#skin-tone-custom');if(input&&value.skinTone)input.value=value.skinTone;
  }
  function playerChoices(){value.model='c_usa_cia_mp_body_camo';value.hood=true;
    const grouped=characterHeadOptions([...catalog.players,...(catalog.characterHeads??[]),...(catalog.heads??[]).filter(h=>h.headOnly)]);
    if(value.head!=='outfit'&&acceptHeadId(value.head)&&!Object.values(grouped).some(rows=>rows.some(row=>row.id===value.head))){const row=classifyHeadModel({id:value.head});if(row.ok)grouped[row.group].push({id:row.id,name:row.name});}
    const cosmetics=(catalog.heads??[]).filter(h=>h.kind==='hat'||h.kind==='hair');
    const group=(label,rows)=>rows.length?`<optgroup label="${escape(label)}">${rows.map(h=>`<option value="${escape(h.id)}">${escape(h.name)}${h.rarity?` · ${escape(h.rarity)}`:''}</option>`).join('')}</optgroup>`:'';
    $('#player-head').innerHTML='<option value="outfit">CIA operative</option>'+group('Black Ops',grouped['Black Ops'])+group('World at War',grouped['World at War'])+group('Zombies',grouped.Zombies)+group('Cosmetics',cosmetics);
    const known=new Set(['outfit',...Object.values(grouped).flat().map(h=>h.id),...cosmetics.map(h=>h.id)]);
    if(!known.has(value.head))value.head='outfit';$('#player-head').value=value.head;eyeControls();skinToneChoices();
    const skins=[{id:'default',name:'CIA operative'},...KAYKIT_SKINS];
    $('#player-skin').innerHTML=skins.map(s=>`<option value="${escape(s.id)}">${escape(s.name)}</option>`).join('');
    if(!skins.some(s=>s.id===value.operatorSkin))value.operatorSkin='default';$('#player-skin').value=value.operatorSkin;
    const choices=GLOVE_STYLES.filter(g=>catalog.players.some(p=>p.id===g.id));
    $('#player-gloves').innerHTML='<option value="outfit">CIA gloves</option>'+choices.map(g=>`<option value="${g.id}">${g.name}</option>`).join('');
    if(value.gloves!=='outfit'&&!choices.some(g=>g.id===value.gloves))value.gloves='outfit';$('#player-gloves').value=value.gloves;
  }
  function currentColor(){return colorTarget==='player'?{tint:value.playerColor,hue:110,saturation:0,lightness:50}:colorTarget==='uniform'?value:value.accessoryColors[colorTarget];}
  function previewLook(){return colorTarget==='player'&&value.playerColor?paintPlayerColor(value,value.playerColor,{teams:false}):value;}
  function syncColorControls(){palette.sync(currentColor());}
  function partControls(parts=[]){
    if(!parts.length){$('.player-tint').hidden=true;$('#player-gloves').disabled=true;return;}
    $('#player-gloves').disabled=!parts.includes('gloves');
    const available=['player',...parts.filter(p=>PLAYER_PART_NAMES[p]&&p!=='gear'&&p!=='helmet')];
    if(!available.includes(colorTarget))colorTarget='player';
    $('#player-color-target').innerHTML=available.map(p=>`<option value="${p}">${p==='player'?'Player colour':PLAYER_PART_NAMES[p]}</option>`).join('');$('#player-color-target').value=colorTarget;
    $('.player-tint').hidden=false;syncColorControls();rig?.setFocus?.(colorTarget==='player'?null:colorTarget);
  }
  function preview(options){cancelAnimationFrame(previewFrame);++generation;previewFrame=requestAnimationFrame(()=>performPreview(options));}
  async function performPreview({demo=true}={}){
    const n=++generation;cancelAnimationFrame(capeFrame);cape?.dispose();cape=null;rig?.dispose();rig=null;
    const player=tab==='player';$('.retail-appearance').hidden=!player&&tab!=='weapon';if(!player&&tab!=='weapon')return;
    const entry=player?catalog.players.find(p=>p.id===value.model):catalog.weapons.find(w=>w.id===value.weapon),status=$('#appearance-status'),canvas=$('#appearance-preview');
    canvas.setAttribute('aria-label',player?'Player model preview: drag to rotate, scroll to zoom':'Weapon model preview: drag to rotate, scroll to zoom');canvas.hidden=!entry;canvas.dataset.previewPhase='loading';status.hidden=false;
    if(player)partControls();if(!entry){status.textContent=player?'Player assets unavailable':'Weapon unavailable';return;}
    finishChoices();if(!player)camos();$('#player-weapon').value=value.weapon;const finish=catalog.finishes?.find(f=>f.id===value.weaponSkins[value.weapon]);status.textContent='Loading…';
    try{
      const current=()=>!disposed&&n===generation;
      const headEntry=[...catalog.players,...(catalog.heads??[]),...(catalog.characterHeads??[])].find(h=>h.id===value.head);
      const result=player?await mountPlayerPreview(canvas,entry,status,current,previewLook(),{weapon:catalog.weapons.find(w=>w.id===value.weapon),finish,head:headEntry?.route?headEntry:null,gloves:catalog.players.find(p=>p.id===value.gloves),hideBackpack:value.cape.style!=='none',fetchImpl:assetFetch,showcase:true}):await mountCustomizationPreview(canvas,entry,status,current,finish,{demo,fetchImpl:assetFetch});
      if(player&&value.head!=='outfit'&&!headEntry?.route&&current())status.textContent='That head is not in this model pack yet. The operative head stays on until it is.';
      if(!current()){result.dispose();return;}rig=result;rig.setAppearance?.(previewLook());
      if(player){partControls(result.parts);if(value.cape.style!=='none'){
        const THREE=await import('./vendor/three/three.module.js');if(!current())return;
        cape=mountLoadoutCape(THREE,rig,value.cape.style);const reduced=matchMedia('(prefers-reduced-motion: reduce)');
        const animate=t=>{if(!current())return;cape?.update(reduced.matches?0:t/1000);capeFrame=requestAnimationFrame(animate);};capeFrame=requestAnimationFrame(animate);
      }}
    }catch(error){if(!disposed&&n===generation){status.hidden=false;status.textContent='Could not load preview';console.error(error);}}
  }

  function capeChoices(){
    const items=(locker?.items||[]).filter(item=>item.slot==='cape'&&item.game_id);
    $('#player-cape').innerHTML='<option value="none">No cape</option>'+items.map(item=>`<option value="${escape(item.game_id)}">${escape(item.name)}</option>`).join('');
    $('#player-cape').value=value.cape.style;$('#player-cape').disabled=!locker;
  }
  function wheelChoices(){
    const wheel=readEmoteWheel(storage), options=OPERATOR_EMOTES.map(emote=>`<option value="${escape(emote.id)}">${escape(emote.name)}</option>`).join('');
    parent.querySelectorAll('[data-emote-slot]').forEach(select=>{select.innerHTML=options;select.value=wheel[Number(select.dataset.emoteSlot)]||OPERATOR_EMOTES[0].id;select.onchange=()=>{const next=[...parent.querySelectorAll('[data-emote-slot]')].map(item=>item.value);saveEmoteWheel(storage,next);};});
  }
  function charmChoices(){
    const open=item=>cosmeticAccess(item).unlocked;
    $('#player-charm').innerHTML='<option value="none">No charm</option>'+BACKPACK_CHARMS.filter(open).map(item=>`<option value="${escape(item.id)}">${escape(item.name)}</option>`).join('');
    if(![...$('#player-charm').options].some(option=>option.value===value.charm))value.charm='none';
    $('#player-charm').value=value.charm;
  }
  function crosshairChoices(){
    const host=$('#crosshair-library');
    host.innerHTML=CROSSHAIRS.map(item=>item.route?`<button type="button" data-crosshair="${escape(item.id)}" aria-pressed="${value.crosshair===item.id}" aria-label="${escape(item.name)}"><img src="${escape(item.route)}" alt="" loading="lazy" decoding="async"></button>`:`<button type="button" data-crosshair="classic" aria-pressed="${value.crosshair==='classic'}" aria-label="Classic">+</button>`).join('');
    host.querySelectorAll('[data-crosshair]').forEach(button=>button.onclick=()=>crosshairEditor?.setShape(button.dataset.crosshair));
  }
  wheelChoices();charmChoices();crosshairChoices();skinToneChoices();
  crosshairEditor=mountCrosshairEditor($('#crosshair-editor'),storage,{onLegacy(id){if(value.crosshair===id)return;value.crosshair=id;applyCrosshair(parent.ownerDocument,storage);render();crosshairChoices();}});
  {const saved=loadCrosshairState(storage);if(value.crosshair!=='classic'&&saved.style.style===0&&saved.style.shape===0)crosshairEditor.setShape(value.crosshair);}
  $('#player-charm').onchange=event=>{value.charm=event.target.value;render();preview();};
  $('#player-cape').onchange=async event=>{
    const select=event.target,style=select.value,item=locker?.items.find(item=>item.slot==='cape'&&item.game_id===style);select.disabled=true;
    try{const data=await accountRequest('equip',{slot:'cape',instance_id:style==='none'?null:item?.instance_id});if(disposed)return;
      locker=data.locker;value=mergeLockerCustomization(value,locker.customization);render();capeChoices();preview();
    }catch(error){if(!disposed){select.value=value.cape.style;$('#custom-feedback').textContent=error.message;}}
    finally{if(!disposed)select.disabled=false;}
  };

  parent.querySelectorAll('.custom-tabs [data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;$('.custom-workspace').dataset.tab=tab;parent.querySelectorAll('.custom-tabs button').forEach(other=>other.setAttribute('aria-pressed',String(other===b)));parent.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==tab);if(tab==='playercard')cards();preview();});
  for(const key of ['name','clan'])$('#card-'+key).oninput=e=>{value.playercard[key]=e.target.value;render();};
  $('#custom-weapon').onchange=e=>{value.weapon=e.target.value;value.skin=value.weaponSkins[value.weapon]??'standard';render();camos();preview();};
  function selectFinish(id){const finish=catalog.finishes?.find(f=>f.id===id),entry=catalog.weapons.find(w=>w.id===value.weapon);if(!camoUnlocked(readProfile(storage),value.weapon,id)||!finishAvailable(entry,finish)||!cosmeticAccess(finish,{preview:true}).unlocked)return;value.skin=finish.id;value.weaponSkins[value.weapon]=finish.id;skinSelect.value=finish.id;render();preview({demo:false});}
  skinSelect.onchange=e=>selectFinish(e.target.value);
  $('#player-head').onchange=e=>{value.head=e.target.value;eyeControls();render();preview();};
  $('#skin-tone-custom').oninput=e=>{value.skinTone=e.target.value;rig?.setAppearance?.(previewLook());render();skinToneChoices();};
  $('#skin-tone-original').onclick=()=>{value.skinTone=null;rig?.setAppearance?.(previewLook());render();skinToneChoices();};
  $('#player-skin').onchange=e=>{value.operatorSkin=e.target.value;render();preview();};
  $('#player-eye-color').oninput=e=>{value.zombieEyeColor=e.target.value;rig?.setAppearance?.(previewLook());render();};
  $('#player-weapon').onchange=e=>{value.weapon=e.target.value;value.skin=value.weaponSkins[value.weapon]??'standard';render();preview();};
  $('#player-color-target').onchange=e=>{colorTarget=e.target.value;syncColorControls();rig?.setFocus?.(colorTarget==='player'?null:colorTarget);rig?.setAppearance?.(previewLook());};
  $('#player-gloves').onchange=e=>{value.gloves=e.target.value;colorTarget='gloves';render();preview();};
  $('#player-original').onclick=()=>{Object.assign(value,{tint:null,hue:110,saturation:0,lightness:50,zombieEyeColor:'#8fffd2',playerColor:null,skinTone:null});writeStoredPlayerColor(storage,'');for(const c of Object.values(value.accessoryColors))Object.assign(c,{tint:null,hue:110,saturation:0,lightness:50});eyeControls();skinToneChoices();syncColorControls();rig?.setAppearance?.(previewLook());render();};
  $('#export').onclick=()=>downloadEmblemFile(new Blob([exportEmblemProject(value)],{type:'application/json'}),'cod-city-emblem.json');
  parent.querySelectorAll('[data-image-export]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const type=b.dataset.imageExport;downloadEmblemFile(await exportEmblemImage(value,catalog.images,{type}),'cod-city-emblem.'+type);$('#custom-feedback').textContent='Exported '+type.toUpperCase();}catch{$('#custom-feedback').textContent='Export failed: an emblem image is unavailable.';}finally{if(!disposed)b.disabled=false;}});
  $('#import').onchange=async e=>{const file=e.target.files[0];if(!file)return;try{if(file.size>EMBLEM_PROJECT_LIMIT)throw Error();const data=importEmblemProject(await file.text());value=normalizeCustomization({...value,emblem:data.emblem,playercard:data.playercard});editor.setEmblem(value.emblem);$('#card-name').value=value.playercard.name;$('#card-clan').value=value.playercard.clan;render();$('#custom-feedback').textContent='Project loaded · '+value.emblem.layers.length+' layers';}catch{$('#custom-feedback').textContent='Invalid emblem project · JSON only, maximum 128 KB';}e.target.value='';};
  $('#custom-close').onclick=$('#custom-done').onclick=onClose;render();loadCustomizationCatalog().then(c=>{if(disposed)return;catalog=c;armory=sharedArmory(c.weapons);if(!value.playercard.background)value.playercard.background=c.images.find(i=>i.kind==='playercard')?.id||'';$('#custom-weapon').innerHTML=armory.map(g=>`<option value="${g.entry.id}">${escape(g.name)}</option>`).join('');$('#player-weapon').innerHTML=$('#custom-weapon').innerHTML;value=migrateArmorySelection(value,armory);playerChoices();finishChoices();library();render();if(tab==='weapon'||tab==='player')preview();}).catch(()=>{if(!disposed)$('#custom-feedback').textContent='Could not load assets';});
  fetch('/api/account',{credentials:'same-origin',cache:'no-store',signal}).then(r=>r.ok?r.json():null).then(data=>{if(disposed||!data?.locker)return;locker=data.locker;value=mergeLockerCustomization(value,locker.customization);render();capeChoices();if(catalog.players.length)preview();}).catch(()=>{});
  return()=>{disposed=true;generation++;thumbnails();cancelAnimationFrame(previewFrame);cancelAnimationFrame(capeFrame);cape?.dispose();events.abort();rig?.dispose();editor.dispose();crosshairEditor?.dispose();};
}
