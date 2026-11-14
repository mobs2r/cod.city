import { normalizeLineupPlayer } from './match-presentation.mjs';
import { loadCustomizationCatalog } from '../customization-preview.mjs';
import { mountPlayerPreview } from '../player-preview.mjs';
import { lineupCosmeticPlan, paintLineupIdentity, attachLineupCape } from './lineup-cosmetics.mjs';
import { playercardMarkup } from './killcam.mjs';
import { weaponDisplayName } from './armory-catalog.mjs';
import { OPERATOR_BODY } from './operator-state.mjs';
import { bindMuteClicks, muteChipMarkup, personalMutes, viewedAppearance } from './personal-mute.mjs';

// Retail world units, Z-up. Only place operators on traced ground and prefer
// camera directions with an unobstructed view. No map geometry is replaced.
export function lineupLayout(origin,yaw,count,trace=()=>({fraction:1})) {
  let best=null;
  for(let turn=0;turn<8;turn++){
    const angle=yaw+turn*Math.PI/4,forward=[Math.cos(angle),Math.sin(angle)],right=[-forward[1],forward[0]];
    const positions=Array.from({length:count},(_,i)=>{const x=origin[0]+right[0]*(i-(count-1)/2)*46,y=origin[1]+right[1]*(i-(count-1)/2)*46;
      const start=[x,y,origin[2]+36],end=[x,y,origin[2]-100],hit=trace({start,end,mask:1});
      return {position:[x,y,hit.fraction<1?start[2]+(end[2]-start[2])*hit.fraction+1:origin[2]],valid:!hit.startSolid&&hit.fraction<1};});
    const target=[...origin];target[2]+=38;const eye=[origin[0]+forward[0]*230,origin[1]+forward[1]*230,origin[2]+66];
    const hit=trace({start:target,end:eye,mask:1});const score=positions.filter(p=>p.valid).length*10+(hit.startSolid?0:hit.fraction)*8;
    if(!best||score>best.score)best={score,yaw:angle,positions:positions.map(p=>p.position),target,eye:target.map((v,i)=>v+(eye[i]-v)*Math.max(.25,(hit.fraction??1)-.05))};
  }
  return best;
}

export function mountMapLineup(parent,players,{renderer,origin,angles=[0,0,0],trace}) {
  const doc=parent.ownerDocument,root=doc.createElement('section');root.className='aar-lineup aar-map-lineup';root.setAttribute('aria-label','Match players on map');parent.append(root);
  bindMuteClicks(root);
  const onMute=()=>paint();
  doc.defaultView?.addEventListener?.('codcity:personal-mute',onMute);
  const roster=players.slice(0,10).map(normalizeLineupPlayer),catalogPromise=loadCustomizationCatalog();
  let page=0,generation=0,disposed=false,rigs=[],elapsed=0,layout=null;
  const release=()=>{generation++;rigs.forEach(r=>r.dispose());rigs=[];};
  async function paint(){
    release();const token=generation;elapsed=0;root.replaceChildren();
    const visible=roster.slice(page*4,page*4+4);layout=lineupLayout(origin,(angles[1]??0)*Math.PI/180,visible.length,trace);
    const row=doc.createElement('div');row.className='aar-map-names';root.append(row);row.style.setProperty('--players',visible.length);
    for(const [i,player]of visible.entries()){
      const card=doc.createElement('article');card.className='aar-map-player';row.append(card);
      const badge=doc.createElement('div');badge.className='aar-operator-badge';card.append(badge);
      const weapon=doc.createElement('small');weapon.textContent=player.favoriteWeapon?weaponDisplayName({id:player.favoriteWeapon,name:player.favoriteWeapon}):'No weapon used';card.append(weapon);
      const status=doc.createElement('p');status.setAttribute('role','status');status.textContent='Loading operator…';card.append(status);
      const hideArt=personalMutes.hidesArt(player);
      const you=player.you===true;
      if(!player.appearance){status.textContent='Appearance unavailable';badge.innerHTML=playercardMarkup({playercard:{name:player.name,clan:player.clan}},{prefix:'map-lineup-'+i,nameStyle:player.nameStyle,hideArt,you,id:player.id})+muteChipMarkup(player);continue;}
      const appearance=viewedAppearance(player.appearance,player);
      catalogPromise.then(async catalog=>{
        const live=()=>!disposed&&token===generation;if(!live())return;
        const plan=lineupCosmeticPlan(catalog,appearance,player.favoriteWeapon,{id:player.id});
        paintLineupIdentity(card,player,plan);
        if(hideArt){card.classList.add('is-art-hidden');card.style.backgroundImage='';}
        const shown={...plan.appearance,playercard:{...plan.appearance.playercard,name:player.name,clan:player.clan||plan.appearance.playercard.clan}};
        badge.innerHTML=playercardMarkup(shown,{prefix:'map-lineup-'+i,background:hideArt?'':plan.card?.route||'',nameStyle:player.nameStyle,hideArt,you,id:player.id})+muteChipMarkup(player);
        const entry=catalog.players.find(p=>p.id===plan.modelId)??catalog.players.find(p=>p.id===OPERATOR_BODY);if(!entry)throw Error('Model unavailable');
        const rig=await mountPlayerPreview(null,entry,status,live,plan.appearance,{worldScene:renderer.scene,weapon:plan.weapon,finish:plan.finish,head:plan.head,gloves:plan.gloves,hideBackpack:plan.hideBackpack});
        const cape=await attachLineupCape(rig,plan.cape).catch(()=>null);
        if(!live()){cape?.dispose();rig.dispose();return;}
        rig.root.position.set(...layout.positions[i]);rig.root.rotation.z=layout.yaw;rig.root.userData.lineupPlayer=player.id;rig.root.userData.finishId=plan.finishId;
        rigs.push({root:rig.root,phase:i*.67,update(t){rig.update(t);cape?.update(t);},dispose(){cape?.dispose();rig.dispose();}});card.dataset.animation='pb_stand_alert';
      }).catch(()=>{if(!disposed&&generation===token)status.textContent='Operator unavailable';});
    }
    if(roster.length>4){const nav=doc.createElement('nav');nav.className='aar-lineup-pages';root.append(nav);for(const [label,delta]of[['Previous players',-1],['Next players',1]]){const b=doc.createElement('button');b.textContent=label;b.disabled=page+delta<0||(page+delta)*4>=roster.length;b.onclick=()=>{page+=delta;paint();};nav.append(b);}}
  }
  paint();
  return {camera(fallback,dt){
    elapsed+=Math.min(.1,Math.max(0,dt||0));for(const rig of rigs)rig.update(elapsed+rig.phase);
    if(!layout)return {...fallback,hideViewmodel:true};
    const drift=Math.sin(elapsed*.22)*3,position=layout.eye.map((v,i)=>v+(i===0?drift:i===1?-drift:0));
    const delta=layout.target.map((v,i)=>v-position[i]),length=Math.hypot(...delta);
    return {position,forward:delta.map(v=>v/length),fov:65,hideViewmodel:true};
  },dispose(){disposed=true;doc.defaultView?.removeEventListener?.('codcity:personal-mute',onMute);release();root.remove();}};
}
