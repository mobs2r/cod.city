// A Cod.City remix, not the BO2 map: BO1 Nuketown's verified geometry,
// collision and compiled paths, with Kino's existing Zombies systems/assets.
export const NUKETOWN_ZOMBIES=Object.freeze({id:'SC7E52:zm_nuketown',mapId:'zm_nuketown',source:'SC7E52',name:'Nuketown · Zombies Remix'});
export const NUKETOWN_ZOMBIES_STAGE=Object.freeze({id:'nuketown-zombies-remix',label:'Nuketown Zombies Remix',summary:'BO1 Nuketown with Kino zombies, perk machines, PiLLS and a shared Mystery Box; a custom remix, not the BO2 original',deferred:Object.freeze(['combatLoop','originalActorsRendered','verifiedPlayableMap'])});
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
 const start=picked[0],zone='nuketown_zone',origin=i=>picked[i].origin.slice();
 const enemySpots=picked.slice(6);if(!enemySpots.length)throw Error('Nuketown needs separate enemy spawn locations');
 const spawners=enemySpots.map((s,index)=>({index,classname:'actor_zombie_ger_zombie',origin:s.origin.slice(),angles:s.angles??[0,0,0],zone,scriptString:'zombie_chaser',noteworthy:'zombie_spawner',enabled:true}));
 const lo=[0,1,2].map(k=>Math.min(...nodes.map(n=>n.origin[k]))-128),hi=[0,1,2].map(k=>Math.max(...nodes.map(n=>n.origin[k]))+128);
 const sources={schemaVersion:1,status:'cod-city-nuketown-zombies-remix',level:'mp_nuked',zombieVars:structuredClone(kino.zombieVars),melee:kino.melee,rounds:kino.rounds,powerups:[...(kino.powerups??[])],initialZones:[zone],zoneAdjacency:[],
  zones:{[zone]:{volumes:[{mins:lo,maxs:hi}],spawners:spawners.map(s=>s.index),riseLocations:[],dogLocations:enemySpots.map(s=>({origin:s.origin.slice(),angles:s.angles??[0,0,0]}))}},spawners,windows:[],doors:[],traps:[],teleporterPois:[],respawnPoints:[{...start,zone}],box:[{origin:origin(1),angles:picked[1].angles??[0,0,0],zone,start:true}],gameplayReady:false};
 const bottles=['specialty_armorvest','specialty_fastreload','specialty_rof','specialty_quickrevive'];
 return {paths,sources,blockers:{blockers:[],nodeGround:pack.nodeGround??nodes.map(n=>n.origin[2])},spawn:{origin:start.origin.slice(),angles:start.angles??[0,0,0]},map:{schemaVersion:1,status:'cod-city-nuketown-zombies-remix',windows:[],perks:bottles.map((perk,i)=>({perk,origin:origin(i+2).map((n,k)=>n+(k===2?27:0)),machine:{origin:origin(i+2),angles:picked[i+2].angles??[0,0,0]}})),gameplayReady:false}};
}
export async function loadNuketownZombies(fetcher=fetch){
 const values=await Promise.all(['/build/ai-survival-pack-mp_nuked.json','/build/ai-kino-sources.json'].map(async route=>{const r=await fetcher(route,{cache:'no-store'});if(!r.ok)throw Error('Nuketown remix assets are not available');return r.json();}));
 return buildNuketownZombies(...values);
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
