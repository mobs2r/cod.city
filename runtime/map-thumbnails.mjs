import { inflateSync } from 'node:zlib';
import { mapPreview } from '../web/map-previews.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { encodePNG, mw3Loadscreen } from '../tools/channel-art.mjs';

export function decodeMapThumbnail(source, descriptor) {
  if (source.byteLength > 16 * 1024 ** 2) throw Error('Map artwork source is too large.');
  const raw = inflateSync(source.subarray(parseFastfileEnvelope(source).zlibOffset), { maxOutputLength:64 * 1024 ** 2 });
  const image = descriptor.mw3 ? mw3Loadscreen(raw, descriptor.image) : findInlineWiiImages(raw).find(i => i.name === descriptor.image);
  if (!image) throw Error('Original map artwork is unavailable.');
  const rgba = decodeGXTexture(raw.subarray(image.dataOffset, image.dataOffset + image.dataBytes), image.width, image.height, image.format);
  // Bound response/cache size. Preserve the original artwork's aspect ratio.
  const scale = Math.min(1, 320 / image.width, 240 / image.height), width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
  const pixels = new Uint8Array(width * height * 4);
  for (let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const offset=(Math.min(image.height-1,Math.floor(y/scale))*image.width+Math.min(image.width-1,Math.floor(x/scale)))*4;
    pixels.set(rgba.subarray(offset,offset+4),(y*width+x)*4);
  }
  return encodePNG(pixels,width,height);
}
export function createMapThumbnails({ readSource, decode = decodeMapThumbnail } = {}) {
  const cache = new Map(),sources=new Map();
  const source=descriptor=>{
    if(!sources.has(descriptor.route)){const p=Promise.resolve().then(()=>readSource(descriptor)).catch(error=>{sources.delete(descriptor.route);throw error;});sources.set(descriptor.route,p);}
    return sources.get(descriptor.route);
  };
  return { async image(id) {
    const descriptor = mapPreview(id);
    if (!descriptor) throw Object.assign(Error('Unknown map artwork.'),{statusCode:404});
    if (!cache.has(id)) {
      const job = (async()=>decode(await source(descriptor),descriptor))().catch(error=>{cache.delete(id);sources.delete(descriptor.route);throw error;});
      cache.set(id,job);
    }
    return cache.get(id);
  } };
}
