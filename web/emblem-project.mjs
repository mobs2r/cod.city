import { normalizeCustomization, emblemSVG, MAX_EMBLEM_LAYERS } from './customization.mjs';
export const EMBLEM_PROJECT_LIMIT = 128 * 1024;
export function exportEmblemProject(value) {
  const {emblem,playercard}=normalizeCustomization(value);
  return JSON.stringify({schema:1,format:'cod.city.emblem',version:1,emblem,playercard},null,2);
}
export function importEmblemProject(text) {
  if(typeof text!=='string'||new TextEncoder().encode(text).length>EMBLEM_PROJECT_LIMIT)throw Error('Project exceeds 128 KB');
  const data=JSON.parse(text);
  if(data.schema!==1||!Array.isArray(data.emblem?.layers)||data.emblem.layers.length>MAX_EMBLEM_LAYERS||data.emblem.layers.some(l=>!l||typeof l!=='object'))throw Error('Invalid emblem project');
  if(data.format!==undefined&&(data.format!=='cod.city.emblem'||data.version!==1))throw Error('Unsupported emblem project');
  return normalizeCustomization(data);
}
export function downloadEmblemFile(blob,name) {
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function exportEmblemImage(value,assets,{type='png'}={}) {
  let svg=emblemSVG(value,assets,'export').replace('viewBox="0 0 100 100"','width="512" height="512" viewBox="0 0 100 100"');
  for(const route of new Set([...svg.matchAll(/href="(\/api\/customization\/files\/[a-z0-9_-]+)"/gi)].map(m=>m[1]))){
    const response=await fetch(route);if(!response.ok)throw Error('An emblem image is unavailable');
    const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>1024*1024)throw Error('Emblem image is too large');
    if(![137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n))throw Error('Expected an original PNG emblem');
    let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
    svg=svg.replaceAll('href="'+route+'"','href="data:image/png;base64,'+btoa(binary)+'"');
  }
  const blob=new Blob([svg],{type:'image/svg+xml'});
  if(type==='svg')return blob;
  const url=URL.createObjectURL(blob);
  try {const image=new Image();image.src=url;await image.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=512;canvas.getContext('2d').drawImage(image,0,0);return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG export failed')),'image/png'));}
  finally{URL.revokeObjectURL(url);}
}
