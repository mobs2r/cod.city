// Refuse mixed code/binary releases before a browser downloads the runtime.
export function runtimeReleaseReady(manifest,entries){
  return ['module','wasm'].every((key,i)=>{const expected=manifest?.executable?.[key],entry=entries?.[i];return expected&&entry&&entry.route===expected.route&&entry.bytes===expected.bytes&&entry.path===`data/${expected.sha256.slice(0,24)}.${key==='module'?'mjs':'wasm'}`;});
}
