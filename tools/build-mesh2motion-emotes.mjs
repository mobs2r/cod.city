// Import animation data only from Mesh2Motion's CC0 library; never upload the
// private operative mesh. Pin the revision and retain source hashes/license.
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const revision='653a9698f5f315523072f1c3ff3496100401317b',base=`https://raw.githubusercontent.com/Mesh2Motion/mesh2motion-app/${revision}/`,out=new URL('../web/motion/',import.meta.url);
const selections={'human-base-animations.glb':['Dance_Simple'],'human-addon-animations.glb':['Pushup','Greeting','Bow','Jumping Jacks','Victory'],'human-mocap-animations.glb':['Salute']},clips=[],sources=[];
const license=await fetch(base+'LICENSE-CC0.MD').then(r=>{if(!r.ok)throw Error('License unavailable');return r.text();});if(!license.includes('CC0 1.0 Universal'))throw Error('Unexpected license');
for(const [file,names]of Object.entries(selections)){
 const r=await fetch(base+'static/animations/'+file);if(!r.ok)throw Error('Animation download failed');const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length>12e6||bytes.readUInt32LE(0)!==0x46546c67)throw Error('Invalid animation GLB');
 const jsonLength=bytes.readUInt32LE(12),j=JSON.parse(bytes.subarray(20,20+jsonLength)),bin=bytes.subarray(28+jsonLength),parents=j.nodes.map(()=>-1);j.nodes.forEach((n,i)=>(n.children??[]).forEach(c=>parents[c]=i));
 const access=id=>{const a=j.accessors[id],v=j.bufferViews[a.bufferView],size={SCALAR:1,VEC3:3,VEC4:4}[a.type],offset=(v.byteOffset??0)+(a.byteOffset??0);if(a.componentType!==5126||!size||a.sparse||v.byteStride||offset+a.count*size*4>bin.length)throw Error('Unsupported animation accessor');return Array.from({length:a.count*size},(_,i)=>bin.readFloatLE(offset+i*4));};
 const nodes=j.nodes.map((n,i)=>({name:n.name??'node'+i,parent:parents[i],position:n.translation??[0,0,0],rotation:n.rotation??[0,0,0,1],scale:n.scale??[1,1,1]}));
 for(const name of names){const animation=j.animations.find(a=>a.name===name);if(!animation)throw Error('Missing animation '+name);const tracks=animation.channels.map(c=>{const s=animation.samplers[c.sampler];if(!['LINEAR','STEP',undefined].includes(s.interpolation)||!['rotation','translation','scale'].includes(c.target.path))throw Error('Unsupported animation track');return {node:c.target.node,path:c.target.path,times:access(s.input),values:access(s.output),step:s.interpolation==='STEP'};});const duration=Math.max(...tracks.flatMap(t=>t.times));clips.push({id:name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name:name.replaceAll('_',' '),duration,nodes,tracks});}
 sources.push({file,sha256:createHash('sha256').update(bytes).digest('hex')});
}
await mkdir(out,{recursive:true});await writeFile(new URL('mesh2motion-emotes.json',out),JSON.stringify({schema:1,license:'CC0-1.0',source:'https://github.com/Mesh2Motion/mesh2motion-app',revision,sources,clips})+'\n');await writeFile(new URL('LICENSE-Mesh2Motion.txt',out),license+'\nSource: '+base+'\n');console.log(JSON.stringify({clips:clips.map(c=>({id:c.id,duration:c.duration})),output:out.pathname}));
