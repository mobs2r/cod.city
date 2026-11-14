import { loadCustomizationCatalog } from '../customization-preview.mjs';
import { mountPlayerPreview } from '../player-preview.mjs';
import { weaponDisplayName } from './armory-catalog.mjs';
import { playercardMarkup } from './killcam.mjs';

import { normalizeLineupPlayer } from './match-presentation.mjs';
import { mountMapLineup } from './map-lineup.mjs';
import { lineupCosmeticPlan, paintLineupIdentity, attachLineupCape } from './lineup-cosmetics.mjs';
import { OPERATOR_BODY } from './operator-state.mjs';
import { bindMuteClicks, muteChipMarkup, personalMutes, viewedAppearance } from './personal-mute.mjs';

export function mountMatchLineup(parent, players, stage = null) {
  if(stage)return mountMapLineup(parent,players,stage);
  const doc = parent.ownerDocument, root = doc.createElement('section'); root.className = 'aar-lineup'; root.setAttribute('aria-label', 'Match players'); parent.append(root);
  bindMuteClicks(root);
  const onMute = () => paint();
  doc.defaultView?.addEventListener?.('codcity:personal-mute', onMute);
  const roster = players.slice(0, 10).map(normalizeLineupPlayer); let page = 0, generation = 0, disposed = false, rigs = [], capeFrame = 0;
  const tickCapes = time => { if (disposed) return; for (const item of rigs) item.cape?.update((time || 0) / 1000); capeFrame = requestAnimationFrame(tickCapes); };
  capeFrame = requestAnimationFrame(tickCapes);
  const release = () => { generation++; rigs.forEach(r=>r.dispose()); rigs=[]; };
  const catalogPromise = loadCustomizationCatalog();
  async function paint() {
    release(); const current = generation;
    root.replaceChildren();
    const row = doc.createElement('div'); row.className='aar-lineup-row'; root.append(row);
    const visible = roster.slice(page*4,page*4+4);
    for(const player of visible) {
      const card=doc.createElement('article'); card.className='aar-operator'; row.append(card);
      const canvas=doc.createElement('canvas'); canvas.setAttribute('aria-label',player.name+' match appearance'); card.append(canvas);
      const badge=doc.createElement('div'); badge.className='aar-operator-badge'; card.append(badge);
      const weapon=doc.createElement('small'); weapon.textContent=player.favoriteWeapon?weaponDisplayName({id:player.favoriteWeapon,name:player.favoriteWeapon}):'No weapon used'; card.append(weapon);
      const status=doc.createElement('p'); status.setAttribute('role','status'); status.textContent='Loading appearance…'; card.append(status);
      const hideArt = personalMutes.hidesArt(player);
      const you = player.you === true;
      if(!player.appearance){canvas.hidden=true;status.textContent='Appearance unavailable';badge.innerHTML=playercardMarkup({playercard:{name:player.name,clan:player.clan}},{prefix:'lineup-'+roster.indexOf(player),nameStyle:player.nameStyle,hideArt,you,id:player.id})+muteChipMarkup(player);continue;}
      const appearance = viewedAppearance(player.appearance, player);
      catalogPromise.then(async catalog=>{
        const live=()=>!disposed&&generation===current;
        if(!live())return;
        const plan=lineupCosmeticPlan(catalog,appearance,player.favoriteWeapon,{id:player.id});
        paintLineupIdentity(card,player,plan);
        if(hideArt){card.classList.add('is-art-hidden');card.style.backgroundImage='';}
        const shown={...plan.appearance,playercard:{...plan.appearance.playercard,name:player.name,clan:player.clan||plan.appearance.playercard.clan}};
        badge.innerHTML=playercardMarkup(shown,{prefix:'lineup-'+roster.indexOf(player),background:hideArt?'':plan.card?.route||'',nameStyle:player.nameStyle,hideArt,you,id:player.id})+muteChipMarkup(player);
        const entry=catalog.players.find(p=>p.id===plan.modelId)??catalog.players.find(p=>p.id===OPERATOR_BODY);
        if(!entry){canvas.hidden=true;status.textContent='Player model unavailable';return;}
        const rig=await mountPlayerPreview(canvas,entry,status,live,plan.appearance,{weapon:plan.weapon,finish:plan.finish,head:plan.head,gloves:plan.gloves,hideBackpack:plan.hideBackpack});
        const cape=await attachLineupCape(rig,plan.cape).catch(()=>null);
        if(!live()){cape?.dispose();rig.dispose();return;}
        rigs.push({cape,dispose(){cape?.dispose();rig.dispose();}});
        if(player.favoriteWeapon&&!plan.weapon){status.hidden=false;status.textContent='Weapon model unavailable';}
      }).catch(()=>{if(!disposed&&generation===current){status.hidden=false;status.textContent='Appearance unavailable';}});
    }
    if(roster.length>4){const nav=doc.createElement('nav');nav.className='aar-lineup-pages';nav.setAttribute('aria-label','Lineup pages');root.append(nav);for(const [label,delta]of[['Previous players',-1],['Next players',1]]){const b=doc.createElement('button');b.type='button';b.textContent=label;b.disabled=page+delta<0||(page+delta)*4>=roster.length;b.onclick=()=>{page+=delta;paint();};nav.append(b);}}
  }
  paint(); return {dispose(){disposed=true;cancelAnimationFrame(capeFrame);doc.defaultView?.removeEventListener?.('codcity:personal-mute', onMute);release();root.remove();}};
}
