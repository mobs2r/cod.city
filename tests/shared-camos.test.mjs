import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { classifySharedCamo, decodeSharedCamoCandidates } from '../tools/expand-shared-camos.mjs';

test('shared camo classifier distinguishes donor artwork, UI masks and identical pattern payloads', () => {
  assert.equal(classifySharedCamo('camo_desert_nevada', 'SC7E52'), null);
  assert.equal(classifySharedCamo('~weapon_camo_menu_red-a', 'SM8E52'), null);
  assert.equal(classifySharedCamo('ui_camo_stagger', 'SM8E52'), null);
  assert.equal(classifySharedCamo('camo_packapunch_c', 'waw'), null);
  assert.deepEqual(classifySharedCamo('weapon_camo_menu_blue_sm', 'SM8E52'), { id: 'blue-tiger', name: 'Blue Tiger', unlockKind: 'pattern', artUsage: 'retail-menu-camo-swatch', retailMaterialPattern: false });
  assert.equal(classifySharedCamo('camo_packapunch_c', 'SC7E52').id, 'pack-a-punch');
  assert.equal(classifySharedCamo('weapon_camo_stagger_blue', 'RJAE52').retailMaterialPattern, true);
  assert.equal(classifySharedCamo('ui_camo_gold', 'RVYE52').retailMaterialPattern, false);
});

test('all 13 MW3 menu camo donors decode as distinct original colour artwork', async context => {
  let original;
  try { original = await readFile(new URL('../.runtime/host/SM8E52/DATA/files/ui_mp.ff', import.meta.url)); }
  catch (error) { if (error?.code === 'ENOENT') return context.skip('Local retail fastfiles are not in this checkout.'); throw error; }
  const bytes = inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset));
  const candidates = decodeSharedCamoCandidates(bytes, 'SM8E52', 'ui_mp.ff');
  assert.equal(candidates.length, 13);
  assert.equal(new Set(candidates.map(candidate => candidate.rgbaSha256)).size, 13);
  assert.equal(new Set(candidates.map(candidate => candidate.finish.id)).size, 13);
  for (const candidate of candidates) {
    assert.deepEqual([candidate.image.width, candidate.image.height, candidate.image.format], [128, 128, 14]);
    assert.equal(candidate.finish.artUsage, 'retail-menu-camo-swatch');
    assert.equal(candidate.finish.retailMaterialPattern, false);
    assert.equal(createHash('sha256').update(candidate.png).digest('hex'), candidate.pngSha256);
  }
});

test('partial Reflex and WaW zones supply five genuine patterns and a gold menu swatch, not WaW PaP', async context => {
  for (const [source, path, expected] of [['RJAE52', 'RJAE52/DATA/files/english/common_mp.ff', 5], ['RVYE52', 'RVYE52/DATA/files/common_mp.ff', 1]]) {
    let original;
    try { original = await readFile(new URL('../.runtime/analysis/' + path, import.meta.url)); }
    catch (error) { if (error?.code === 'ENOENT') return context.skip('Local retail fastfiles are not in this checkout.'); throw error; }
    const bytes = inflateSync(original.subarray(parseFastfileEnvelope(original).zlibOffset));
    const candidates = decodeSharedCamoCandidates(bytes, source, 'common_mp.ff');
    assert.equal(candidates.length, expected);
    assert.equal(new Set(candidates.map(candidate => candidate.rgbaSha256)).size, expected);
    assert.ok(candidates.every(candidate => candidate.finish.unlockKind !== 'pack-a-punch'));
  }
});

test('expanded shared catalogue preserves real rigged armory and uses source-independent finish IDs', async context => {
  let catalog;
  try { catalog = JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json', import.meta.url), 'utf8')); }
  catch (error) { if (error?.code === 'ENOENT') return context.skip('Local customization catalog is not in this checkout.'); throw error; }
  assert.equal(catalog.identity, 'one-unified-game');
  assert.ok(catalog.weapons.length >= 41);
  assert.ok(catalog.weapons.every(weapon => weapon.bones > 0 && weapon.triangles > 0 && weapon.motion));
  for (const finish of catalog.finishes.filter(finish => finish.provenance?.artUsage === 'retail-menu-camo-swatch')) {
    assert.equal(finish.scope, 'all-weapons');
    assert.equal(finish.available, true);
    assert.doesNotMatch(finish.id, /SC7E52|SM8E52|mw3|black.?ops/i);
    assert.equal(finish.compatibility.retailParity, false);
    const image = catalog.images.find(image => image.route === finish.route);
    assert.ok(image);
    const file = await readFile(new URL(`../.runtime/customization/${image.id}.png`, import.meta.url));
    assert.equal(createHash('sha256').update(file).digest('hex'), finish.sha256);
  }
  assert.ok(catalog.sharedCamos.uniquePixelHashes >= 27);
  assert.ok(catalog.sharedCamos.gaps.some(gap => /WaW/.test(gap)));
});
