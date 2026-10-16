import {createHash} from 'node:crypto';
import {encodePNG} from '../tools/channel-art.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
export const PREVIEW_HEADS=Object.freeze(['c_ger_zombie_head1','c_ger_zombie_head2','c_ger_zombie_head3','c_ger_zombie_head4']);
// Project already-protected Director meshes into the same model/image-only
// preview format. No maps, animation code, signed URLs or game packs escape.
export function projectPreviewHead(metadata,bytes){
 if(metadata.schema!==1||!PREVIEW_HEADS.includes(metadata.name)||!metadata.skeleton?.bones?.length||!Array.isArray(metadata.surfaces)||!Array.isArray(metadata.images))throw Error('Invalid preview head');
 const files=new Map(),textures=[];
 const range=(r,Type=Uint8Array)=>{if(!r||!Number.isSafeInteger(r.offset)||!Number.isSafeInteger(r.bytes)||r.offset<0||r.bytes<1||r.offset+r.bytes>bytes.length||r.bytes%Type.BYTES_PER_ELEMENT)throw Error('Invalid head buffer');const copy=bytes.buffer.slice(bytes.byteOffset+r.offset,bytes.byteOffset+r.offset+r.bytes);return new Type(copy);};
 const images=new Map(metadata.images.map(i=>[i.id,i]));
 const surfaces=metadata.surfaces.map(s=>{
  const link=s.material?.textures?.find(t=>t.nameHash===2695565377&&images.has(t.imageId));const image=link&&images.get(link.imageId);
  if(!image||!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.width>2048||image.height>2048||image.rgba?.bytes!==image.width*image.height*4)throw Error('Missing head texture');
  const png=encodePNG(range(image.rgba),image.width,image.height),sha256=hash(png),route='/api/customization/files/head-atlas-'+sha256.slice(0,24);
  files.set(route,{body:png,type:'image/png',sha256});let textureIndex=textures.findIndex(t=>t.route===route);if(textureIndex<0){textureIndex=textures.length;textures.push({route,sha256});}
  const positions=[...range(s.positions,Float32Array)],normals=[...range(s.normals,Float32Array)],uvs=[...range(s.uvs,Float32Array)],skinIndex=[],skinWeight=[];
  if(!Array.isArray(s.corners)||s.corners.length>100000||positions.length!==s.corners.length*3)throw Error('Invalid head corners');
  for(let c=0;c<s.corners.length;c++){
   const list=(s.kind==='skinned'?s.influences[s.corners[c][0]]:s.cornerInfluences?.[c]??[{bone:s.kind==='rigid'?s.cornerBone?.[c]??s.triBone[Math.floor(c/3)]:s.partBones[0]??0,weight:1}]).slice(0,4),sum=list.reduce((n,w)=>n+w.weight,0);
   if(!(sum>0))throw Error('Invalid head skin weights');for(let k=0;k<4;k++){skinIndex.push(list[k]?.bone??0);skinWeight.push((list[k]?.weight??0)/sum);}
  }
  return {material:s.material?.name,textureIndex,positions,normals,uvs,skinIndex,skinWeight};
 });
 const route='/api/customization/files/player-head-'+metadata.name,body=Buffer.from(JSON.stringify({schema:1,name:metadata.name,bones:metadata.skeleton.bones,bind:metadata.skeleton.bind,surfaces})),sha256=hash(body);
 files.set(route,{body,type:'application/json',sha256});return {entry:{id:metadata.name,name:'Zombie '+metadata.name.at(-1),route,sha256,textures,headOnly:true},files};
}
