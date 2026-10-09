import { emblemSVG } from '../customization.mjs';
import { loadCustomizationCatalog } from '../customization-preview.mjs';
import { mountPlayerPreview } from '../player-preview.mjs';
import { weaponDisplayName } from './armory-catalog.mjs';

import { normalizeLineupPlayer } from './match-presentation.mjs';
import { mountMapLineup } from './map-lineup.mjs';

export function mountMatchLineup(parent, players, stage = null) {
  if(stage)return mountMapLineup(parent,players,stage);
  const doc = parent.ownerDocument, root = doc.createElement('section'); root.className = 'aar-lineup'; root.setAttribute('aria-label', 'Match players'); parent.append(root);
  const roster = players.slice(0, 10).map(normalizeLineupPlayer); let page = 0, generation = 0, disposed = false, rigs = [];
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
      const emblem=doc.createElement('div'); emblem.className='aar-operator-emblem'; badge.append(emblem);
      const name=doc.createElement('strong'); name.textContent=(player.clan?'['+player.clan+'] ':'')+player.name; name.style.color=player.nameStyle.color; name.style.fontFamily='"'+player.nameStyle.font+'", sans-serif'; badge.append(name);
      const weapon=doc.createElement('small'); weapon.textContent=player.favoriteWeapon?weaponDisplayName({id:player.favoriteWeapon,name:player.favoriteWeapon}):'No weapon used'; card.append(weapon);
      const status=doc.createElement('p'); status.setAttribute('role','status'); status.textContent='Loading appearance…'; card.append(status);
      if(!player.appearance){canvas.hidden=true;status.textContent='Appearance unavailable';continue;}
      catalogPromise.then(async catalog=>{
        const live=()=>!disposed&&generation===current;
        if(!live())return;
        emblem.innerHTML=emblemSVG(player.appearance,catalog.images,'lineup-'+roster.indexOf(player));
        const entry=catalog.players.find(p=>p.id===player.appearance.model);
        if(!entry){canvas.hidden=true;status.textContent='Player model unavailable';return;}
        const selected=player.favoriteWeapon, gun=catalog.weapons.find(w=>w.id===selected)||catalog.weapons.find(w=>w.id===selected?.replace(/_mp$/,'_zm'));
        const rig=await mountPlayerPreview(canvas,entry,status,live,player.appearance,{weapon:gun,finish:catalog.finishes?.find(f=>f.id===(player.appearance.weaponSkins[selected]??player.appearance.weaponSkins[gun?.id])),gloves:catalog.players.find(p=>p.id===player.appearance.gloves)});
        if(!live())rig.dispose();else { rigs.push(rig); if(selected&&!gun){status.hidden=false;status.textContent='Weapon model unavailable';} }
      }).catch(()=>{if(!disposed&&generation===current){status.hidden=false;status.textContent='Appearance unavailable';}});
    }
    if(roster.length>4){const nav=doc.createElement('nav');nav.className='aar-lineup-pages';nav.setAttribute('aria-label','Lineup pages');root.append(nav);for(const [label,delta]of[['Previous players',-1],['Next players',1]]){const b=doc.createElement('button');b.type='button';b.textContent=label;b.disabled=page+delta<0||(page+delta)*4>=roster.length;b.onclick=()=>{page+=delta;paint();};nav.append(b);}}
  }
  paint(); return {dispose(){disposed=true;release();root.remove();}};
}
