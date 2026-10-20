import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeStateBits, statePresentation, authoredSide, composeAlphaImage, alphaLink, ALPHA_MAP, LAYER_MAPS, LAYER1_ALPHA, layerLinks, layerBlend, buildWorldBatches, bakedLightmapOptions } from '../web/game/kino-renderer.mjs';

test('baked lighting preserves the original world vertex colors', () => {
  const options = bakedLightmapOptions({ map: 'retail-diffuse', vertexColors: true, side: 1, alphaTest: 0, transparent: false, opacity: 1, depthWrite: true });
  assert.equal(options.vertexColors, true);
  assert.equal(options.map, 'retail-diffuse');
});

test('WaW mask-only layer control does not tint the base texture magenta', () => {
  const image = {id:1, width:1, height:1, rgba:Uint8Array.of(80,70,60,255)};
  const world = { images:[image,{...image,id:2}], materials:[{id:3,name:'*49n_11n',textures:[{nameHash:2695565377,imageId:1},{nameHash:LAYER1_ALPHA,imageId:2}]}],
    surfaces:[{materialId:3,positions:new Float32Array(9),normals:new Float32Array(9),uvs:new Float32Array(6),channels:[{gxId:11,values:Float32Array.from([1,0,1,1, 1,.2,1,1, 1,1,1,1])}]}] };
  const batch = buildWorldBatches(world)[0];
  assert.deepEqual([...batch.colors], [1,1,1,1,1,1,1,1,1]);
  assert.equal(batch.image, image);
  assert.equal(batch.weights, null, 'no fabricated layer texture');
});

// State words read from zombie_theater's retail materials (+116 loadBits table).
const FLOOR = [0x00128812, 0x4004004d], DARKSTAIN = [0x19288931, 0x1c], BLOOD = [0x19289165, 0x1c], FLAG = [0x0012b012, 0x4004005d];

test('opaque floor keeps depth write and no offset', () => {
  const s = decodeStateBits(FLOOR);
  assert.equal(s.src, 'one'); assert.equal(s.dst, 'zero'); assert.equal(s.depthWrite, true); assert.equal(s.polygonOffset, 0);
  assert.equal(s.cull, 'back'); assert.equal(authoredSide(s.cull), 'back-side');
  const p = statePresentation({ stateBits: FLOOR, sortKey: 0 }, false);
  assert.ok(!p.transparent && !p.multiply && !p.blend);
});

test('authored Wii culling survives the GX to WebGL winding flip', () => {
  assert.equal(authoredSide('back'), 'back-side');
  assert.equal(authoredSide('front'), 'front-side');
  assert.equal(authoredSide('none'), 'double-side');
});

test('decals multiply or blend with polygon offset and no depth write (no z-fighting)', () => {
  const stain = statePresentation({ stateBits: DARKSTAIN, sortKey: 24 }, true);
  assert.equal(stain.multiply, true); assert.equal(stain.depthWrite, false); assert.equal(stain.polygonOffset, 1);
  const blood = statePresentation({ stateBits: BLOOD, sortKey: 24 }, true);
  assert.deepEqual(blood.blend, { src: 'srcAlpha', dst: 'oneMinusSrcAlpha', op: 'add' }); assert.equal(blood.depthWrite, false); assert.equal(blood.polygonOffset, 1);
});

test('alpha-tested foliage/flags cut at 128 and keep depth write', () => {
  const p = statePresentation({ stateBits: FLAG, sortKey: 4 }, true);
  assert.equal(p.alphaTest, 0.5); assert.equal(p.depthWrite, true);
});

test('Wii split color maps get their alpha from the "-a" half (puddles, blood, glass)', () => {
  // ~decal_puddle03_c-rgb (CMPR, alpha 255) + ~decal_puddle03_c-a (intensity), here 2x2 over 1x1.
  const color = { id: 7, width: 2, height: 2, rgba: new Uint8Array([10, 10, 10, 255, 20, 20, 20, 255, 30, 30, 30, 255, 40, 40, 40, 255]) };
  const alpha = { id: 8, width: 1, height: 1, rgba: new Uint8Array([44, 44, 44, 44]) };
  const out = composeAlphaImage(color, alpha);
  assert.deepEqual([...out.rgba].filter((_, i) => i % 4 === 3), [44, 44, 44, 44]);
  assert.deepEqual([...out.rgba].filter((_, i) => i % 4 === 0), [10, 20, 30, 40]);
  assert.equal(out.id, '7+8'); assert.equal(color.rgba[3], 255, 'the decoded color image is not modified');
  const material = { textures: [{ nameHash: ALPHA_MAP, imageId: 8 }, { nameHash: 2695565377, imageId: 7 }] };
  assert.equal(alphaLink(material).imageId, 8); assert.equal(alphaLink({ textures: [] }), null);
});

test('layered world materials blend their layers by vertex G/B instead of tinting (no magenta)', () => {
  // "*90_44": eb_ter_asphalt_old_c on the color sampler, glo_dec_trash_pile_c on layer 1;
  // CLR0 = (1, G, 1, 1), TEX0 base UV, TEX1 layer UV, TEX2 lightmap UV.
  const img = (id, v) => ({ id, width: 1, height: 1, rgba: new Uint8Array([v, v, v, 255]) });
  const world = { images: [img(1, 100), img(2, 200)], materials: [{ id: 5, name: '*90_44', textures: [{ nameHash: 2695565377, imageId: 1, samplerState: 19 }, { nameHash: LAYER_MAPS[0], imageId: 2, samplerState: 19 }] }],
    surfaces: [{ surfaceId: 0, materialId: 5, positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
      channels: [{ gxId: 11, values: new Float32Array([1, .2, 1, 1, 1, 1, 1, 1, 1, .5, 1, 1]) }, { gxId: 14, values: new Float32Array([.1, .1, .2, .2, .3, .3]) }, { gxId: 15, values: new Float32Array(6).fill(.5) }] }] };
  const [batch] = buildWorldBatches(world);
  assert.deepEqual([...batch.colors], Array(9).fill(1), 'the weights are not used as a tint');
  assert.deepEqual([...batch.weights].map(n => +n.toFixed(2)), [.2, 1, 1, 1, .5, 1]);
  assert.equal(batch.layers.length, 1); assert.deepEqual([...batch.layers[0].uvs].map(n => +n.toFixed(2)), [.1, .1, .2, .2, .3, .3]);
  assert.deepEqual(layerBlend([100, 100, 100], [[200, 200, 200, 1]], .2, 1).map(Math.round), [180, 180, 180]);
  assert.deepEqual(layerBlend([100, 100, 100], [[200, 200, 200, 1]], 1, 1), [100, 100, 100]);
  assert.deepEqual(layerLinks({ textures: [{ nameHash: LAYER_MAPS[1], imageId: 3 }] }), [], 'layer 2 only follows layer 1');
});

test('materials without state fall back to the name rules', () => {
  assert.equal(statePresentation({ name: 'x' }, false), null);
  assert.equal(statePresentation(null, false), null);
});
