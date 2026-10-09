// A base donor rebuild must not erase the merged library from other donors.
export function preserveSharedCosmetics(catalog,previous) {
  if(catalog?.schema!==1||!Array.isArray(catalog.images)||!Array.isArray(catalog.finishes))throw Error('Invalid shared cosmetic catalogue');
  for(const key of ['images','finishes']) {
    const seen=new Set(catalog[key].map(e=>e.id));
    for(const entry of previous?.[key]??[])if(!seen.has(entry.id)){catalog[key].push(entry);seen.add(entry.id);}
  }
  catalog.sources??=[];
  const sourceKey=e=>[e.source,e.file,e.sha256].join(':'),seen=new Set(catalog.sources.map(sourceKey));
  for(const entry of previous?.sources??[])if(!seen.has(sourceKey(entry))){catalog.sources.push(entry);seen.add(sourceKey(entry));}
  if(previous?.sharedCamos)catalog.sharedCamos=previous.sharedCamos;
  for(const finish of catalog.finishes)if(finish.available&&finish.id!=='standard'){
    finish.binding='universal-cosmetic-overlay-original-art';
    finish.compatibility={preferred:'original-material-paint-mask',fallback:'browser-cosmetic-bridge',retailParity:false};
  }
  return catalog;
}
