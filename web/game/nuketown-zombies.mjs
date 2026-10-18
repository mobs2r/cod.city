// A Cod.City remix, not the BO2 map: BO1 Nuketown's verified geometry,
// collision and compiled paths, with Kino's existing Zombies systems/assets.
// House flow, boards, doors, the power switch and wall buys are authored in
// nuketown-zombies-layout.mjs (NUKETOWN_LAYOUT) because mp_nuked has none.
export const NUKETOWN_ZOMBIES=Object.freeze({id:'SC7E52:zm_nuketown',mapId:'zm_nuketown',source:'SC7E52',name:'Nuketown · Zombies Remix'});
export const NUKETOWN_ZOMBIES_STAGE=Object.freeze({id:'nuketown-zombies-remix',label:'Nuketown Zombies Remix',summary:'BO1 Nuketown with Kino rounds, boarded windows, zone doors, a power switch, wall buys, perk machines, PiLLS and a Mystery Box. Openings are path-node stand-ins, not the BO2 map.',deferred:Object.freeze(['combatLoop','originalActorsRendered','verifiedPlayableMap'])});
// In the zoned layout: boards, purchasable doors and debris, spawn zones, a power switch, Pack-a-Punch, and wall-buy hooks.
// Still absent: the BO2 bus, mannequins, and randomized bunker, plus a verified gameplayReady flag. Tune NUKETOWN_LAYOUT before calling it done.
export const NUKETOWN_ZOMBIES_REMAINING=Object.freeze(['bo2-bunker','bo2-bus','bo2-mannequins','tuned-openings','verifiedPlayableMap']);
import {authorNuketownZones} from './nuketown-zombies-layout.mjs';
const finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
export function buildNuketownZombies(pack,kino){
 if(pack?.map!=='mp_nuked'||pack.status!=='survival-pack'||!pack.paths?.nodes?.length||!pack.spawns?.length||!kino?.zombieVars)throw Error('Verified Nuketown paths and Kino rules are required');
 const paths=structuredClone(pack.paths),nodes=paths.nodes;
 if(nodes.length>10000||nodes.some(n=>!finite3(n.origin)||!Array.isArray(n.links)||n.links.some(l=>!Number.isInteger(l[0])||l[0]<0||l[0]>=nodes.length)))throw Error('Invalid Nuketown path graph');
 // Stay in the largest connected component, never an isolated rooftop node.
 const seen=new Set(),components=[];
 for(let i=0;i<nodes.length;i++){if(seen.has(i))continue;const set=[i];seen.add(i);for(let j=0;j<set.length;j++)for(const [next]of nodes[set[j]].links)if(!seen.has(next)){seen.add(next);set.push(next);}components.push(set);}
 const connected=new Set(components.sort((a,b)=>b.length-a.length)[0]);
 const nearest=p=>[...connected].reduce((best,i)=>Math.hypot(...nodes[i].origin.map((n,k)=>n-p[k]))<Math.hypot(...nodes[best].origin.map((n,k)=>n-p[k]))?i:best,[...connected][0]);
 const floor=i=>Number.isFinite(pack.nodeGround?.[i])?pack.nodeGround[i]:nodes[i].origin[2];
 const spots=pack.spawns.filter(s=>finite3(s.origin)).map(s=>{const i=nearest(s.origin);return {...s,origin:[nodes[i].origin[0],nodes[i].origin[1],floor(i)],node:i};});
 if(spots.length<6)throw Error('Nuketown needs six connected spawn/interaction positions');
 // Distinct locations use real path nodes, never invented floor heights.
 const picked=[];for(const s of spots)if(picked.every(p=>Math.hypot(p.origin[0]-s.origin[0],p.origin[1]-s.origin[1])>110))picked.push(s);
 if(picked.length<6)throw Error('Nuketown interaction positions overlap');
 const shell=(extra,spawn,blockers,map)=>({paths,sources:{schemaVersion:1,status:'cod-city-nuketown-zombies-remix',level:'mp_nuked',zombieVars:structuredClone(kino.zombieVars),melee:kino.melee,rounds:kino.rounds,powerups:[...(kino.powerups??[])],...extra,gameplayReady:false},blockers:{blockers,nodeGround:pack.nodeGround??nodes.map(n=>n.origin[2])},spawn,map:{schemaVersion:1,status:'cod-city-nuketown-zombies-remix',...map,gameplayReady:false}});
 const zoned=authorNuketownZones({nodes,connected,floor,picked});
 if(zoned)return shell(zoned.sources,zoned.spawn,zoned.blockers,zoned.map);
 const start=picked[0],zone='nuketown_zone',origin=i=>picked[i].origin.slice();
 const enemySpots=picked.slice(6);if(!enemySpots.length)throw Error('Nuketown needs separate enemy spawn locations');
 const spawners=enemySpots.map((s,index)=>({index,classname:'actor_zombie_ger_zombie',origin:s.origin.slice(),angles:s.angles??[0,0,0],zone,scriptString:'zombie_chaser',noteworthy:'zombie_spawner',enabled:true}));
 const lo=[0,1,2].map(k=>Math.min(...nodes.map(n=>n.origin[k]))-128),hi=[0,1,2].map(k=>Math.max(...nodes.map(n=>n.origin[k]))+128);
 const bottles=['specialty_armorvest','specialty_fastreload','specialty_rof','specialty_quickrevive'];
 return shell({initialZones:[zone],zoneAdjacency:[],zones:{[zone]:{volumes:[{mins:lo,maxs:hi}],spawners:spawners.map(s=>s.index),riseLocations:[],dogLocations:enemySpots.map(s=>({origin:s.origin.slice(),angles:s.angles??[0,0,0]}))}},spawners,windows:[],doors:[],traps:[],teleporterPois:[],respawnPoints:[{...start,zone}],box:[{origin:origin(1),angles:picked[1].angles??[0,0,0],zone,start:true}],layout:{id:'single-zone',notes:['The path graph is too narrow for the house split. NUKETOWN_LAYOUT.minSpan is the gate.']}},{origin:start.origin.slice(),angles:start.angles??[0,0,0]},[],{windows:[],perks:bottles.map((perk,i)=>({perk,origin:origin(i+2).map((n,k)=>n+(k===2?27:0)),machine:{origin:origin(i+2),angles:picked[i+2].angles??[0,0,0]}})),power:null,packAPunch:null,wallBuys:[]});
}
export async function loadNuketownZombies(fetcher=fetch){
 const values=await Promise.all(['/build/ai-survival-pack-mp_nuked.json','/build/ai-kino-sources.json'].map(async route=>{const r=await fetcher(route,{cache:'no-store'});if(!r.ok)throw Error('Nuketown remix assets are not available');return r.json();}));
 return buildNuketownZombies(...values);
}
export function fitNuketownStations(data,trace){
 const nodes=data.paths.nodes,occupied=[data.spawn.origin,...data.sources.box.map(b=>b.origin),...data.sources.spawners.map(s=>s.origin)];
 const nearest=p=>nodes.reduce((best,n,i)=>Math.hypot(...n.origin.map((v,k)=>v-p[k]))<Math.hypot(...nodes[best].origin.map((v,k)=>v-p[k]))?i:best,0);
 // Window spawners stand outside a one-way mantle. Connectivity is the inside node they drop into.
 const windowByOrigin=new Map((data.sources.windows??[]).map(w=>[w.origin.join(','),w]));
 const required=[data.spawn.origin,...data.sources.spawners.map(s=>s.origin)].map(p=>windowByOrigin.get(p.join(','))?.mantle?.end??nearest(p));
 const crosses=(a,b,p)=>{let enter=0,exit=1;for(let k=0;k<3;k++){const lo=p[k]-35,hi=p[k]+(k===2?70:35),d=b[k]-a[k];if(Math.abs(d)<1e-6){if(a[k]<lo||a[k]>hi)return false;}else{let x=(lo-a[k])/d,y=(hi-a[k])/d;if(x>y)[x,y]=[y,x];enter=Math.max(enter,x);exit=Math.min(exit,y);if(enter>exit)return false;}}return true;};
 const linksAt=p=>nodes.flatMap((n,i)=>n.links.filter(([j])=>i<j&&crosses(n.origin,nodes[j].origin,p)).map(([j])=>[i,j]));
 // Door links open once purchased. A perk, the switch, or Pack-a-Punch must still leave every spawner a walk to the player with those doors bought.
 const permanent=()=>data.blockers.blockers.filter(b=>!String(b.id).startsWith('door:'));
 const reachable=links=>{const blocked=new Set([...permanent().flatMap(b=>b.links),...links].flatMap(([a,b])=>[a+':'+b,b+':'+a])),seen=new Set([required[0]]),queue=[required[0]];for(let i=0;i<queue.length;i++)for(const [j]of nodes[queue[i]].links)if(!seen.has(j)&&!blocked.has(queue[i]+':'+j)){seen.add(j);queue.push(j);}return required.every(i=>seen.has(i));};
 const offsets=[[96,0],[-96,0],[0,96],[0,-96],[96,96],[-96,96],[96,-96],[-96,-96],[160,0],[-160,0],[0,160],[0,-160]];
 const seat=origin=>{const original=origin.slice();for(const [dx,dy]of offsets){const p=[original[0]+dx,original[1]+dy,original[2]],hit=trace({start:[p[0],p[1],p[2]+32],end:[p[0],p[1],p[2]-64],mins:[-19,-19,0],maxs:[19,19,72],mask:0x2810011});if(hit.startSolid||hit.allSolid||hit.fraction>=1||hit.normal?.[2]<.8)continue;p[2]+=32-96*hit.fraction+.125;if(Math.abs(p[2]-original[2])>24||nodes.some(n=>Math.abs(n.origin[2]-p[2])<75&&Math.hypot(n.origin[0]-p[0],n.origin[1]-p[1])<42)||occupied.some(o=>Math.abs(o[2]-p[2])<75&&Math.hypot(o[0]-p[0],o[1]-p[1])<70))continue;const clear=trace({start:p,end:p,mins:[-19,-19,0],maxs:[19,19,72],mask:0x2810011});if(clear.startSolid||clear.allSolid||!reachable(linksAt(p)))continue;return p;}return null;};
 const plant=(origin,id)=>{const placed=seat(origin);if(!placed){occupied.push(origin.slice());return false;}origin.splice(0,3,...placed);occupied.push(placed);data.blockers.blockers.push({id,flags:[],links:linksAt(placed)});return true;};
 for(const buy of data.map.wallBuys??[]){const hit=trace({start:[buy.origin[0],buy.origin[1],buy.origin[2]+32],end:[buy.origin[0],buy.origin[1],buy.origin[2]-64],mins:[-15,-15,0],maxs:[15,15,70],mask:0x2810011});if(hit&&!hit.startSolid&&!hit.allSolid&&hit.fraction<1&&hit.normal?.[2]>=.8){const z=buy.origin[2]+32-96*hit.fraction+.125;if(Math.abs(z-buy.origin[2])<=24)buy.origin[2]=z;}occupied.push(buy.origin);}
 if(data.map.power?.origin){const before=data.map.power.origin.slice();data.map.power.seated=plant(data.map.power.origin,'power-switch');if(data.map.power.seated&&data.map.power.handle){const d=data.map.power.origin.map((n,i)=>n-before[i]);data.map.power.handle.origin=data.map.power.handle.origin.map((n,i)=>n+d[i]);}}
 if(data.map.packAPunch?.machine?.origin){const before=data.map.packAPunch.machine.origin.slice();data.map.packAPunch.seated=plant(data.map.packAPunch.machine.origin,'pack-a-punch');if(data.map.packAPunch.seated){const d=data.map.packAPunch.machine.origin.map((n,i)=>n-before[i]);data.map.packAPunch.origin=data.map.packAPunch.origin.map((n,i)=>n+d[i]);}}
 for(const [index,perk]of data.map.perks.entries()){
  if(!plant(perk.machine.origin,'perk-machine-'+index))throw Error('No safe off-path location for '+perk.perk);
  perk.origin=[perk.machine.origin[0],perk.machine.origin[1],perk.machine.origin[2]+27];
 }
 return data;
}
export function withNuketownZombies(report){
 const slices=report?.slices;if(!Array.isArray(slices))return report;
 const base=slices.find(s=>s.mode==='multiplayer'&&s.mapId==='mp_nuked'&&s.discId==='SC7E52');
 const result=slices.filter(s=>s.mode!=='zombies'||s.mapId!=='zm_asylum');
 if(base&&!result.some(s=>s.mode==='zombies'&&s.mapId===NUKETOWN_ZOMBIES.mapId))result.push({...base,id:'nuketown-zombies-remix',mode:'zombies',map:NUKETOWN_ZOMBIES.name,mapId:NUKETOWN_ZOMBIES.mapId,customRemix:true,readiness:{...base.readiness,gameplayReady:false}});
 return {...report,slices:result};
}
export function remixPowerupVisual(THREE,p){
 const labels={full_ammo:'MAX AMMO',nuke:'KABOOM',insta_kill:'INSTA-KILL',double_points:'2× POINTS',carpenter:'CARPENTER',fire_sale:'FIRE SALE'};
 const canvas=document.createElement('canvas');canvas.width=256;canvas.height=96;const ctx=canvas.getContext('2d');
 ctx.fillStyle='#102b20';ctx.fillRect(0,0,256,96);ctx.strokeStyle='#8fffd2';ctx.lineWidth=5;ctx.strokeRect(3,3,250,90);ctx.fillStyle='#caffea';ctx.font='bold 24px monospace';ctx.textAlign='center';ctx.fillText(labels[p.name]??'POWER-UP',128,57);
 const map=new THREE.CanvasTexture(canvas),material=new THREE.SpriteMaterial({map,transparent:true,depthWrite:false}),sprite=new THREE.Sprite(material);sprite.scale.set(45,17,1);sprite.userData.dispose=()=>{map.dispose();material.dispose();};return sprite;
}
