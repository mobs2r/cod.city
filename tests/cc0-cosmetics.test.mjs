import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { HALLOWEEN_CHARMS } from '../web/cosmetics/halloween/catalog.mjs';
import { TEXTURE_FINISHES } from '../web/texture-finishes.mjs';
import { PROCEDURAL_FINISHES } from '../web/procedural-finishes.mjs';
import { cosmeticAccess } from '../web/cosmetic-unlocks.mjs';
import { padFamilyFromId } from '../web/pad-glyphs.mjs';
import { CROSSHAIRS, crosshairById } from '../web/crosshairs.mjs';
import { EMBLEM_SHAPE_LIBRARY } from '../web/emblem/emblem-shapes.mjs';
import { normalizeCustomization } from '../web/customization.mjs';
import { operatorAppearance } from '../web/game/operator-state.mjs';
import { finishAvailable, configureMaskedFinish } from '../web/customization-preview.mjs';
import { channelPreview } from '../web/channel-art.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const root = new URL('../', import.meta.url);

test('KayKit packs stay CC0 and every shipped charm matches its manifest hash', async () => {
  const manifest = JSON.parse(await readFile(new URL('web/cosmetics/halloween/manifest.json', root), 'utf8'));
  assert.equal(manifest.license, 'CC0-1.0');
  assert.equal(manifest.archives.find(item => item.pack === 'KayKit Halloween Bits 1.0').sha256, 'a55598dab64af822c5819aa71b326fcba7448e52a6c2bcc13667168b69be1aa4');
  assert.equal(manifest.archives.find(item => item.pack === 'KayKit Skeletons 1.1').sha256, '21fbad59ee6cc1d7bed12d0e425acab8ebe564b8620bbc1d017aedb29dd8a3d2');
  const license = await readFile(new URL('web/cosmetics/halloween/LICENSE-KayKit.txt', root), 'utf8');
  assert.match(license, /CC0/);
  assert.match(license, /kaylousberg\.com/);
  assert.match(license, /Illicit \/ cod\.city/);
  for (const charm of HALLOWEEN_CHARMS) {
    const bytes = await readFile(new URL('web/cosmetics/halloween/' + charm.file, root));
    assert.equal(hash(bytes), charm.sha256, charm.id);
    assert.equal(charm.license, 'CC0-1.0');
    if (!charm.textured) assert.ok(charm.bytes < 20000, charm.id);
  }
  for (const id of ['kay-skull', 'kay-jack', 'kay-bone', 'kay-candle', 'kay-arrow', 'kay-minion']) assert.ok(HALLOWEEN_CHARMS.some(charm => charm.id === id));
});

test('texture finishes stay separate from the colour set and fall back without a retail route', () => {
  assert.equal(PROCEDURAL_FINISHES.length, 24);
  assert.ok(TEXTURE_FINISHES.length >= 9);
  for (const finish of TEXTURE_FINISHES) {
    assert.equal(finish.textured, true);
    assert.equal(finish.available, true);
    assert.match(finish.fallback, /^#[0-9a-f]{6}$/);
    assert.ok(finish.maps.color && finish.maps.normal && finish.maps.roughness);
    assert.equal(finishAvailable({ id: 'gun' }, finish), true);
  }
  const material = {}, paint = { userData: {} }, shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' };
  configureMaskedFinish(material, paint);
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /paintAmount=1\.0/);
  assert.doesNotMatch(shader.fragmentShader, /texture2D\(cityPaintMask/);
});

test('charms are free, the classic crosshair stays default, and pad glyphs follow the device', () => {
  assert.equal(cosmeticAccess({ id: 'standard', kind: 'standard' }).reason, 'standard');
  assert.equal(cosmeticAccess({ id: 'kay-skull', kind: 'charm', unlockKind: 'charm' }).reason, 'free');
  assert.equal(normalizeCustomization().charm, 'none');
  assert.equal(normalizeCustomization().crosshair, 'classic');
  assert.equal(operatorAppearance({ charm: 'kay-skull' }).charm, 'kay-skull');
  assert.equal(crosshairById('missing').id, 'classic');
  assert.equal(CROSSHAIRS[0].id, 'classic');
  assert.ok(CROSSHAIRS.length > 20);
  assert.equal(padFamilyFromId('Wireless Controller'), 'playstation4');
  assert.equal(padFamilyFromId('DualSense Wireless'), 'playstation');
  assert.equal(padFamilyFromId('Nintendo Switch Pro'), 'switch');
  assert.equal(padFamilyFromId('Xbox 360 Controller'), 'xbox');
  assert.equal(padFamilyFromId(''), 'keyboard');
  assert.ok(Object.values(EMBLEM_SHAPE_LIBRARY).filter(shape => shape.group === 'icons').length >= 40);
  const html = channelPreview('zombies', new Set());
  assert.match(html, /channel-halloween/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /asset|test|viewer/i);
});
