import {verifiedNativeRange} from '../runtime/native-kino-session.mjs';
import {decodeSoundEntry} from '../runtime/native-sound-banks.mjs';
// Cross-map cues can stream the verified PAK ranges without loading a second
// Kino database into the Asylum game's memory. Resident-only aliases stay silent.
export function cueSoundSession(cues,fetcher=fetch){
  const cache=new Map(),aliases=cues?.schema===1?cues.aliases??{}:{};
  const streamed=Object.fromEntries(Object.entries(aliases).map(([name,a])=>[name,(a.variants??[]).filter(v=>v.type==='streamed'&&['/api/slice/files/sound-pak','/api/slice/files/voice-pak'].includes(v.route)&&/^[a-f0-9]{64}$/.test(v.sha256)&&Number.isSafeInteger(v.offset)&&v.offset>=0&&Number.isSafeInteger(v.size)&&v.size>160&&v.size<8*1024*1024)]).filter(([,v])=>v.length));
  return {sounds:Object.keys(streamed),loadSound(alias){if(!Object.hasOwn(streamed,alias))return Promise.resolve([]);if(!cache.has(alias)){const p=Promise.all(streamed[alias].map(async v=>{const d=decodeSoundEntry(await verifiedNativeRange(v,fetcher));if(d.pcm.length!==v.samples||d.rate!==v.rate)throw Error('Original cue differs from verification.');return d;}));cache.set(alias,p);p.catch(()=>cache.delete(alias));}return cache.get(alias);}};
}
