// Swept projectiles: no tunnelling at low frame rates, no instant hitscan damage.
import { MASK_SHOT } from './kino-weapon.mjs';
export const projectileWeapon = s => s?.weaponType === 2 && Number.isFinite(s.projectileSpeed) && s.projectileSpeed > 0;
export function createWeaponProjectiles({trace,onImpact=()=>{},onMove=()=>{}}){
  const live=[];let serial=0;
  return {
    launch({weapon,origin,dir,stats,owner=null}){
      if(!projectileWeapon(stats)||!origin?.every(Number.isFinite)||origin.length!==3||!dir?.every(Number.isFinite)||dir.length!==3||Math.abs(Math.hypot(...dir)-1)>.01)return false;
      if(live.length>=64)return false;
      const p={id:++serial,weapon,stats,owner,pos:origin.slice(),dir:dir.slice(),distance:0};live.push(p);return p.id;
    },
    step(dt){
      if(!Number.isFinite(dt)||dt<=0||dt>.1)return;
      for(let i=live.length-1;i>=0;i--){const p=live[i],start=p.pos.slice(),travel=Math.min(p.stats.projectileSpeed*dt,8192-p.distance),end=start.map((n,k)=>n+p.dir[k]*travel),r=trace({start,end,mask:MASK_SHOT});
        p.pos=start.map((n,k)=>n+(end[k]-n)*Math.max(0,Math.min(1,r.fraction)));p.distance+=travel*r.fraction;
        onMove({...p,start,end:p.pos.slice()});
        if(r.fraction<1||r.startSolid){live.splice(i,1);onImpact({...p,origin:p.pos.slice(),normal:r.normal??[0,0,1],actor:r.actor??null});}
        else if(p.distance>=8192)live.splice(i,1);
      }
    },
    clear(){live.length=0;},get count(){return live.length;}
  };
}
