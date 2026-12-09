import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { channelArtwork, channelPreview, CHANNEL_TITLES } from '../web/channel-art.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { mw3Loadscreen } from '../tools/channel-art.mjs';
const root = new URL('../', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('tiles use text and map scenery without extra mode symbols', () => {
  const available = new Set(['kino', 'nuketown', 'underground', 'campaign', 'zombies-reference']);
  for (const mode of Object.keys(CHANNEL_TITLES)) {
    const art = channelArtwork(mode, available); assert.match(art, /class="channel-scene"/); assert.doesNotMatch(art, /channel-emblem|zombies-wordmark|Call of Duty/);
    assert.doesNotMatch(art, /<svg|channel-map-icon/);
    assert.ok(art.includes(CHANNEL_TITLES[mode]));
    if (mode !== 'zombies') { assert.match(channelArtwork(mode), /channel-placeholder/); assert.doesNotMatch(channelArtwork(mode), /<img/); }
    else { assert.match(art, /channel-art\/kino/); assert.doesNotMatch(art, /The_Giant|wikia|crossorigin/); }
  }
  assert.match(channelArtwork('director', available), /src="\/api\/channel-art\/nuketown"/);
  assert.match(channelArtwork('customize', available), /src="\/api\/channel-art\/campaign"/);
  assert.doesNotMatch(channelArtwork('director', available), /src="\/api\/channel-art\/director"/);
  assert.throws(() => channelArtwork('unknown'));
});

test('every channel title uses the lowercase i brand spelling', () => {
  assert.deepEqual(Object.values(CHANNEL_TITLES), ['MULTiPLAYER', 'ZOMBiES', 'SURViVAL', 'CAMPAiGN', 'DiRECTOR', 'CUSTOMiZE']);
  assert.ok(Object.values(CHANNEL_TITLES).every(title => !title.includes('I')));
});

test('all channel previews share Back and Start without launching an asset browser', () => {
  for (const mode of Object.keys(CHANNEL_TITLES)) {
    const html = channelPreview(mode, new Set());
    assert.match(html, /id="channel-back"/); assert.match(html, /id="channel-start"/);
    assert.match(html, /Previous channel/); assert.match(html, /Next channel/);
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /asset|test|viewer/i);
    assert.doesNotMatch(html, /id="play-button"/);
  }
  assert.throws(() => channelPreview('unknown'));
});

test('channel images reproduce retail GX pixels and hashes, including non-power-of-two loading screens', async context => {
  let manifest;
  try { manifest = JSON.parse(await readFile(new URL('build/channel-art.json', root), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return context.skip('Build local menu art first.'); throw e; }
  assert.equal(manifest.gameplayReady, false);
  const base=process.env.CODCITY_TEST_ASSETS;
  const pack=base?JSON.parse(await readFile(`${base}/playable-pack/cod-city-pack.json`)):null;
  for (const entry of manifest.entries.filter(e => e.source !== 'user-supplied-reference')) {
    let original;
    try { original = await readFile(new URL(`.runtime/host/${entry.source}/DATA/files/${entry.file}`, root)); }
    catch (error) { if (error.code === 'ENOENT') return context.skip('Retail channel-art sources are not in this checkout.'); throw error; }
    assert.equal(hash(original), entry.sourceSha256);
    const bytes = inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset));
    const image = entry.source === 'SM8E52' ? mw3Loadscreen(bytes, entry.name) : findInlineWiiImages(bytes).find(i => i.name === entry.name);
    assert.ok(image); assert.equal(image.dataOffset, entry.dataOffset);
    const rgba = decodeGXTexture(bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes), image.width, image.height, image.format);
    assert.equal(hash(rgba), entry.rgbaSha256);
    let png;try{png=await readFile(new URL('.runtime/channel-art/' + entry.id + '.png', root));}catch(error){if(error.code!=='ENOENT')throw error;if(!pack)return context.skip('Prepared channel PNGs are not present in this checkout.');png=await readFile(`${base}/playable-pack/${pack.files.find(f=>f.route===entry.route).path}`);}
    assert.equal(hash(png), entry.pngSha256);
    if (entry.id !== 'campaign') { assert.equal(image.width, 640); assert.equal(image.height, 480); }
    if (entry.id === 'underground') { const broken = Buffer.from(bytes); broken[image.headerOffset + 64] ^= 1; assert.throws(() => mw3Loadscreen(broken, entry.name), /Invalid/); }
  }
});
