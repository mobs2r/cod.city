// WebGL presentation of the original Kino GfxWorld returned by loadWorld().
// Geometry, UVs, vertex colors, material->image links and sampler bits are the
// original data, including baked lighting, layers and static XModel placements.
// Dynamic lighting and Wii TEV shader effects remain approximations.
// Coordinates stay retail Z-up.
import { configureOriginalSampler } from '../customization-preview.mjs';
import { createFrameBudget } from './frame-budget.mjs';
import { createMapAtmosphere } from './map-atmosphere.mjs';
import { clusterStaticPlacements, createStaticPropBatch } from './static-prop-batches.mjs';
import { loadParticleAtlas, particleMap, particleSprite, retintFrame } from './particle-sprites.mjs';
import { currentFeel } from './feel-settings.mjs';
import { impactStyle } from './feel-presentation.mjs';
import { createFeelLayer } from './feel-layer.mjs';
import { createFeelPost } from './feel-post.mjs';
import { feelListen, noteImpact } from './feel-audio.mjs';
import { drawableSurface, isToolMaterial, occlusionCullsWorld } from './tool-brushes.mjs';
import { presentedViewmodelFov } from './viewmodel-framing.mjs';
import { VIEWMODEL_NEAR, VIEWMODEL_FAR, addViewmodelLights, createViewmodelRoom, tuneViewmodelTree } from './viewmodel-shading.mjs';

const COLOR_MAP = 2695565377; // nameHash of the color map sampler in Wii T5 materials
// Wii T5 splits blended color maps in two: "~name_c-rgb" (CMPR, alpha 255) on
// the color sampler and "~name_c-a" (intensity) on this sampler. Without it
// puddles, blood, glass and trash draw as opaque slabs.
export const ALPHA_MAP = 170923560;
const UP = [0, 0, 1];

// One RGBA image from the color half and the alpha half (nearest resample
// when their sizes differ; the alpha image's intensity is in every channel).
export function composeAlphaImage(color, alpha) {
  if (!alpha?.rgba || !color?.rgba) return color;
  const { width: w, height: h } = color, rgba = new Uint8Array(color.rgba);
  for (let y = 0; y < h; y++) {
    const ay = Math.min(alpha.height - 1, Math.floor(y * alpha.height / h));
    for (let x = 0; x < w; x++) rgba[(y * w + x) * 4 + 3] = alpha.rgba[(ay * alpha.width + Math.min(alpha.width - 1, Math.floor(x * alpha.width / w))) * 4];
  }
  return { ...color, id: `${color.id}+${alpha.id}`, rgba };
}
export const alphaLink = material => material?.textures?.find(t => t.nameHash === ALPHA_MAP && t.imageId !== null) ?? null;
// Wii layered world materials ("*90_44": base *90 blended into *44) carry
// extra color maps on these samplers; their vertex color is not a tint but
// the blend weights (R = A = 1, G = base over layer 1, B = result over layer 2).
// Each layer samples its own texcoord set (GX TEX1, TEX2; the last set is the
// lightmap); layer 1 may carry a split alpha half on LAYER1_ALPHA.
export const LAYER_MAPS = Object.freeze([3054311504, 3054311507]);
export const LAYER1_ALPHA = 1345510169;
export function layerLinks(material) {
  const out = [];
  for (const h of LAYER_MAPS) { const t = material?.textures?.find(x => x.nameHash === h && x.imageId !== null); if (!t) break; out.push(t); }
  return out;
}
// Base over layer 1 by G, then that over layer 2 by B (layer 1 also by its alpha).
export function layerBlend(base, layers, g, b) {
  const [l1, l2] = layers, mix = (x, y, w) => x.map((n, i) => n + (y[i] - n) * w);
  let c = base;
  if (l1) c = mix(c, l1, (1 - g) * (l1[3] ?? 1));
  if (l2) c = mix(c, l2, (1 - b) * (l2[3] ?? 1));
  return c;
}
export const VIEWMODEL_OFFSET = Object.freeze([10, -3.4, -3.9]);

export function bakedLightmapOptions(material) {
  return { map: material.map, vertexColors: material.vertexColors, side: material.side,
    alphaTest: material.alphaTest, transparent: material.transparent,
    opacity: material.opacity, depthWrite: material.depthWrite,
    blending: material.blending, blendSrc: material.blendSrc,
    blendDst: material.blendDst, blendEquation: material.blendEquation,
    polygonOffset: material.polygonOffset,
    polygonOffsetFactor: material.polygonOffsetFactor,
    polygonOffsetUnits: material.polygonOffsetUnits };
}

// GfxStaticModelDrawInst carries scaled axes, not a unit rotation plus scale.
// Multiplying by its redundant scale field again turns a 5x prop into 25x.
export function staticPlacementMatrix(origin, axis) {
  const [f, r, u] = axis;
  return [f[0], r[0], u[0], origin[0], f[1], r[1], u[1], origin[1], f[2], r[2], u[2], origin[2], 0, 0, 0, 1];
}

// Desktop preview uses the authored highest-detail level. Rendering every
// level at once seals Nuketown's openings with the far-distance house shell.
export function hiddenWorldLodSurfaces(chains = []) {
  const high = new Set(), low = new Set();
  for (const chain of chains) chain.levels.forEach((level, i) => level.surfaceIds.forEach(id => (i ? low : high).add(id)));
  for (const id of high) low.delete(id);
  return low;
}

function anglesForward([pitch, yaw]) {
  const p = pitch * Math.PI / 180, y = yaw * Math.PI / 180;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
}

// Tool surfaces the retail renderer never shows as color (shadow casters,
// clip, portal, occluder, hint, caulk, nodraw, triggers, HDR portals, the
// extra-camera render target, sky and the void mask) are skipped. Decal and
// glass layers get approximate blending until Wii TEV/techset translation
// exists. Sky portal brushes only select the sky pass. Drawing their colour
// map as ordinary geometry creates the opaque white slabs around openings.
// Tool volumes are not visibility gates: occlusionCullsWorld() stays false,
// so a real wall inside an occluder or portal box still draws. Pop-in was
// those boxes sitting in the depth buffer.
const DECAL_MATERIAL = /decal|_dec_|chalk|scrawl|blood|stain|poster|signs|fence|trashpile_blend/;
const GLASS_MATERIAL = /global_glass/;
const CHALK_MATERIAL = /chalk|scrawl/;
export function materialPresentation(name, hasAlpha) {
  if (isToolMaterial(name)) return { hidden: true };
  if (GLASS_MATERIAL.test(name)) return { transparent: true, opacity: .35, depthWrite: false };
  // Chalk/scrawl art is light-on-black without alpha: additive approximates it.
  if (CHALK_MATERIAL.test(name) && !hasAlpha) return { transparent: true, additive: true, depthWrite: false, decal: true };
  if (DECAL_MATERIAL.test(name)) return hasAlpha ? { transparent: true, alphaTest: .02, depthWrite: false, decal: true } : { transparent: true, multiply: true, depthWrite: false, decal: true };
  return { alphaTest: hasAlpha ? .5 : 0 };
}

// Director roof cuts must not slice hills into holes or expose the retail
// sky brush as a flat coloured floor. These are authored world-material names.
export function directorWorldPresentation(name = '') {
  return { sky: /^wc?\/sky(?:_|\/)/i.test(name), terrain: /_ter_/i.test(name) };
}

// Original material draw state (GfxStateBits loadBits, IW layout, read by
// createNativeMaterialReader): loadBits[0] src blend (bits 0-3), dst blend
// (4-7), blend op (8-10, 0 = no blending), alpha test (0x3800: 0x800 off,
// 0x1000 >0, 0x2000 <128, 0x3000 >=128), cull (14-15); loadBits[1] depth
// write (bit 0), depth test (1-3), polygon offset (4-5: 0 none, 1-2 decal
// levels, 3 shadow map).
export const BLEND_FACTORS = Object.freeze({ 1: 'zero', 2: 'one', 3: 'srcColor', 4: 'oneMinusSrcColor', 5: 'srcAlpha', 6: 'oneMinusSrcAlpha', 7: 'dstAlpha', 8: 'oneMinusDstAlpha', 9: 'dstColor', 10: 'oneMinusDstColor' });
export function decodeStateBits(stateBits) {
  if (!Array.isArray(stateBits) || stateBits.length < 2) return null;
  const [b0, b1] = stateBits.map(n => n >>> 0), at = b0 & 0x3800;
  return {
    src: BLEND_FACTORS[b0 & 15] ?? null, dst: BLEND_FACTORS[(b0 >>> 4) & 15] ?? null, op: ['none', 'add', 'subtract', 'reverseSubtract', 'min', 'max'][(b0 >>> 8) & 7] ?? 'none',
    alphaTest: at === 0x1000 ? 'gt0' : at === 0x2000 ? 'lt128' : at === 0x3000 ? 'ge128' : 'none',
    cull: ['?', 'none', 'back', 'front'][(b0 >>> 14) & 3], depthWrite: !!(b1 & 1), depthTest: (b1 >>> 1) & 7, polygonOffset: (b1 >>> 4) & 3,
  };
}
// Presentation from the original state: opaque (optionally alpha-tested),
// multiply (dst*src), additive, or alpha blend; the decal polygon offset and
// depth write as authored; draw order from the material sort key.
export function statePresentation(material, hasAlpha) {
  const s = decodeStateBits(material?.stateBits);
  if (!s) return null;
  // Array's translucent snow-grunge decals are coplanar with their cylinders
  // but request no retail depth bias. WebGL's depth precision makes them
  // flicker at range; apply a minimal presentation-only bias to those decals.
  const snowDecal = /(?:^|\/)\w*_dec_snow_grunge/i.test(material?.name ?? '');
  const look = { depthWrite: s.depthWrite, sortKey: material.sortKey ?? 0, polygonOffset: snowDecal && !s.polygonOffset ? 1 : s.polygonOffset === 3 ? 0 : s.polygonOffset, state: s };
  if (s.op === 'none') return { ...look, alphaTest: s.alphaTest === 'ge128' ? .5 : s.alphaTest === 'gt0' ? .01 : hasAlpha && s.alphaTest !== 'none' ? .5 : 0 };
  if ((s.src === 'zero' && s.dst === 'srcColor') || (s.src === 'dstColor' && s.dst === 'zero')) return { ...look, transparent: true, multiply: true };
  if (s.dst === 'one' && (s.src === 'one' || s.src === 'srcAlpha')) return { ...look, transparent: true, additive: true, srcAlpha: s.src === 'srcAlpha' };
  return { ...look, transparent: true, blend: { src: s.src, dst: s.dst, op: s.op } };
}

// GX world triangles arrive with the opposite winding to Three.js (their
// decoded normals point against the WebGL face normal). Preserve the authored
// Wii cull mode while accounting for that handedness change. Previously every
// batch was DoubleSide, which exposed the backs of sealed walls/ceilings and
// made large exterior materials appear through Nuketown and Kino interiors.
export function authoredSide(cull) {
  if (cull === 'back') return 'back-side';
  if (cull === 'front') return 'front-side';
  return 'double-side';
}

// Engine AnglesToAxis (pitch, yaw, roll in degrees): forward, right, up.
export function anglesToAxis([pitch, yaw, roll]) {
  const r = Math.PI / 180, sp = Math.sin(pitch * r), cp = Math.cos(pitch * r), sy = Math.sin(yaw * r), cy = Math.cos(yaw * r), sr = Math.sin(roll * r), cr = Math.cos(roll * r);
  return { forward: [cp * cy, cp * sy, -sp], right: [-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp], up: [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp] };
}

export function buildWorldBatches(world) {
  // One batch per original material, preserving surface order inside it.
  const images = new Map(world.images.map(i => [i.id, i])), materials = new Map(world.materials.map(m => [m.id, m]));
  // Batches split by baked lightmap too (GfxSurface lightmap index; 31 = none).
  const lightmapped = s => Number.isInteger(s.lightmapIndex) && !!world.lightmaps?.[s.lightmapIndex]?.primary && !!s.channels?.some(c => c.name === 'Lightmap');
  const groups = new Map();
  for (const s of world.surfaces) {
    const key = s.materialId + ':' + (lightmapped(s) ? s.lightmapIndex : -1);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const batches = [];
  for (const [, surfaces] of groups) {
    const materialId = surfaces[0].materialId, lightmap = lightmapped(surfaces[0]) ? surfaces[0].lightmapIndex : null;
    const material = materials.get(materialId);
    if (!material) throw new Error('World surface references an unknown original material.');
    const link = material.textures.find(t => t.nameHash === COLOR_MAP) ?? material.textures[0] ?? null;
    // imageId null: a tolerant reader could not decode it; drawn untextured.
    const colorImage = link && link.imageId !== null ? images.get(link.imageId) : null;
    if (link && link.imageId !== null && !colorImage) throw new Error('Original material references an unknown image.');
    const alpha = alphaLink(material), image = alpha && colorImage ? composeAlphaImage(colorImage, images.get(alpha.imageId)) : colorImage;
    const vertices = surfaces.reduce((n, s) => n + s.positions.length / 3, 0);
    const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3), uvs = new Float32Array(vertices * 2), colors = new Float32Array(vertices * 3);
    // Layered materials: per-layer images/UVs and blend weights instead of a tint.
    const links = layerLinks(material), layerAlpha = material.textures.find(t => t.nameHash === LAYER1_ALPHA && t.imageId !== null);
    const layers = links.map((t, i) => ({ image: i === 0 && layerAlpha ? composeAlphaImage(images.get(t.imageId), images.get(layerAlpha.imageId)) : images.get(t.imageId), samplerState: t.samplerState, uvs: new Float32Array(vertices * 2) })).filter(l => l.image);
    const weights = layers.length ? new Float32Array(vertices * 2) : null, lightmapUvs = lightmap !== null ? new Float32Array(vertices * 2) : null;
    // Some WaW compiled blends have only an alpha-mask second layer, not a
    // second RGB sampler. Their CLR0 is still blend control, NOT magenta
    // lighting. Keep the base diffuse until that mask-only TEV pass is translated.
    const blendControl = !!weights || !!layerAlpha;
    let v = 0, hasNormals = true;
    for (const s of surfaces) {
      const count = s.positions.length / 3, color = s.channels.find(c => c.gxId === 11)?.values;
      positions.set(s.positions, v * 3);
      if (lightmapUvs) { const lm = s.channels.find(c => c.name === 'Lightmap')?.values; if (lm?.length === count * 2) lightmapUvs.set(lm, v * 2); }
      if (s.normals.length === s.positions.length) normals.set(s.normals, v * 3); else hasNormals = false;
      if (s.uvs.length === count * 2) uvs.set(s.uvs, v * 2);
      if (weights) {
        layers.forEach((l, k) => { const ch = s.channels.find(c => c.gxId === 14 + k)?.values; if (ch?.length === count * 2) l.uvs.set(ch, v * 2); });
        for (let i = 0; i < count; i++) { weights[(v + i) * 2] = color ? color[i * 4 + 1] : 1; weights[(v + i) * 2 + 1] = color ? color[i * 4 + 2] : 1; }
        colors.fill(1, v * 3, (v + count) * 3);
      } else for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) colors[(v + i) * 3 + k] = color && !blendControl ? color[i * 4 + k] : 1;
      v += count;
    }
    batches.push({ materialId, name: material.name, material, image, samplerState: link?.samplerState ?? null, positions, normals: hasNormals ? normals : null, uvs, colors, layers, weights, lightmap, lightmapUvs, surfaces: surfaces.length, triangles: vertices / 3 });
  }
  return batches;
}

export function createKinoRenderer(THREE, canvas, { world, worldspawn, viewmodel }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const budget = createFrameBudget({ maxRatio: Math.min(globalThis.devicePixelRatio || 1, 1.5) });
  renderer.setPixelRatio(budget.state.pixelRatio); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.autoClear = false;
  renderer.info.autoReset = false;
  if (THREE.ACESFilmicToneMapping !== undefined) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene(), resources = [];
  const outdoor = !!worldspawn?.skyboxModel, clear = outdoor ? 0x1b2730 : 0x07090b;
  scene.background = new THREE.Color(clear); scene.fog = new THREE.Fog(clear, outdoor ? 2600 : 1800, outdoor ? 8500 : 6000);
  const ambient = worldspawn?.ambientColor ?? [.57, .61, .65], sun = worldspawn?.sunColor ?? [.82, .76, .67];
  const toSun = worldspawn?.sunDirection ? anglesForward(worldspawn.sunDirection) : [.3, .4, .86];
  const materialNameOf = new Map((world.materials ?? []).map(material => [material.id, material.name ?? '']));
  const keepSurface = surface => drawableSurface(surface, materialNameOf.get(surface.materialId) ?? surface.material ?? '');
  const worldBounds = { mins: [Infinity, Infinity, Infinity], maxs: [-Infinity, -Infinity, -Infinity] };
  for (const surface of world.surfaces) if (keepSurface(surface) && surface.bounds?.length === 6) for (let i = 0; i < 3; i++) {
    worldBounds.mins[i] = Math.min(worldBounds.mins[i], surface.bounds[i]);
    worldBounds.maxs[i] = Math.max(worldBounds.maxs[i], surface.bounds[i + 3]);
  }
  const atmosphere = createMapAtmosphere(THREE, { map: world.name, outdoor, sunDirection: toSun, sunColor: sun, baseHeight: Number.isFinite(worldBounds.mins[2]) ? worldBounds.mins[2] : 0 });
  scene.userData.codDynamicLighting = atmosphere;
  const look = atmosphere.profile;
  scene.add(new THREE.AmbientLight(new THREE.Color(...ambient), .78 * look.ambientScale * (Number.isFinite(worldspawn?.ambientIntensity) ? worldspawn.ambientIntensity / .4 : 1)));
  scene.add(new THREE.HemisphereLight(outdoor && look.kind === 'alpine' ? new THREE.Color(...ambient) : outdoor ? 0xbfd7df : 0xe9e2d6, outdoor ? 0x27301f : 0x2a2420, look.hemisphere));
  const sunLight = new THREE.DirectionalLight(new THREE.Color(...sun), 1.15 * look.sunScale * (Number.isFinite(worldspawn?.sunLight) ? worldspawn.sunLight : 1));
  scene.fog.color.setRGB(...look.fog); scene.fog.near = look.near; scene.fog.far = look.far;
  // When the native skybox is absent or a gap exposes the clear, match the
  // horizon to the fog instead of revealing the old dark-blue hard edge.
  if (outdoor) scene.background.copy(scene.fog.color);
  renderer.toneMappingExposure = look.exposure;
  sunLight.position.set(toSun[0] * 1000, toSun[1] * 1000, toSun[2] * 1000); scene.add(sunLight, sunLight.target);
  const textures = new Map(), stats = { batches: 0, triangles: 0, surfaces: 0, textures: 0, bounds: worldBounds, atmosphere: look.kind, performance: budget.state, occlusionCulled: occlusionCullsWorld() };
  const sideOf = look => {
    const side = authoredSide(look?.state?.cull);
    return side === 'back-side' ? THREE.BackSide : side === 'front-side' ? THREE.FrontSide : THREE.DoubleSide;
  };
  const texture = (image, sampler) => {
    const key = image.id + ':' + sampler;
    if (textures.has(key)) return textures.get(key);
    const t = new THREE.DataTexture(image.rgba, image.width, image.height, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.generateMipmaps = true;
    if (Number.isInteger(sampler)) configureOriginalSampler(THREE, t, sampler); else { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; }
    // GX anisotropic filtering (GX_ANISO_4, the Wii maximum): Kino's 64x64 floor
    // and wall maps otherwise smear into streaks at grazing angles.
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true; resources.push(t); textures.set(key, t); stats.textures++;
    let alpha = false; for (let i = 3; i < image.rgba.length; i += 4) if (image.rgba[i] < 128) { alpha = true; break; }
    t.userData.alpha = alpha;
    return t;
  };
  // Baked lighting: a lightmapped surface is its color map modulated by the
  // original lightmap (2x overbright, the usual Wii TEV modulate2x), so it
  // ignores the scene lights; unlit surfaces (index 31) keep the light rig.
  // Wii T5 lightmap pair: "_sec" (CMPR) is the baked RGB light, "_pri" (I4) the
  // sun visibility; the light is sec + pri x worldspawn sun colour.
  const LIGHTMAP_SCALE = 2, lightmapTextures = new Map();
  const lightmapImage = index => {
    const { primary, secondary } = world.lightmaps[index];
    if (!secondary?.rgba || secondary.width !== primary.width || secondary.height !== primary.height) return primary;
    const rgba = new Uint8Array(secondary.rgba.length);
    for (let i = 0; i < rgba.length; i += 4) { const sunVis = primary.rgba[i] / 255; for (let k = 0; k < 3; k++) rgba[i + k] = Math.min(255, secondary.rgba[i + k] + sunVis * sun[k] * 255); rgba[i + 3] = 255; }
    return { width: secondary.width, height: secondary.height, rgba };
  };
  const lightmapTexture = index => {
    if (lightmapTextures.has(index)) return lightmapTextures.get(index);
    const image = lightmapImage(index), t = new THREE.DataTexture(image.rgba, image.width, image.height, THREE.RGBAFormat);
    t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.channel = 1; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    resources.push(t); lightmapTextures.set(index, t); stats.lightmaps = lightmapTextures.size; return t;
  };
  function bake(m, batch) {
    if (batch.lightmap === null || batch.lightmap === undefined || !m.isMeshLambertMaterial) return m;
    const b = new THREE.MeshBasicMaterial({ ...bakedLightmapOptions(m),
      lightMap: lightmapTexture(batch.lightmap), lightMapIntensity: Math.PI * LIGHTMAP_SCALE });
    m.dispose(); stats.lightmappedBatches = (stats.lightmappedBatches ?? 0) + 1; return b;
  }
  // Brush submodel surfaces are entity-local (see readNativeWorld brushModels):
  // they are drawn only through addBrushModel at their entity's placement.
  const localSurface = new Set();
  for (const m of world.brushModels ?? []) if (m.index > 0) for (let s = m.surfaceStart; s < m.surfaceStart + m.surfaceCount; s++) localSurface.add(s);
  const hiddenLods = hiddenWorldLodSurfaces(world.lodChains);
  stats.hiddenLodSurfaces = hiddenLods.size;
  const staticWorld = { ...world, surfaces: world.surfaces.filter(s => !localSurface.has(s.surfaceId) && !hiddenLods.has(s.surfaceId) && keepSurface(s)) };
  function batchMesh(batch) {
    const map = batch.image ? texture(batch.image, batch.samplerState) : null, hasAlpha = !!map?.userData.alpha;
    // Tool surfaces stay hidden by name; everything else uses the original
    // material state when the material carries it, the name rules otherwise.
    const named = materialPresentation(batch.name, hasAlpha);
    if (named.hidden) return null;
    const original = statePresentation(batch.material, hasAlpha), look = original ?? named;
    if (original) return stateMesh(batch, map, look);
    const g = geometryOf(batch);
    const side = sideOf(look);
    let m = look.additive
      ? new THREE.MeshBasicMaterial({ map, vertexColors: true, side, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: .85 })
      : look.multiply
      ? new THREE.MeshBasicMaterial({ map, vertexColors: true, side, transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true })
      : new THREE.MeshLambertMaterial({ map, vertexColors: true, side, alphaTest: look.alphaTest ?? 0, transparent: !!look.transparent, opacity: look.opacity ?? 1, depthWrite: look.depthWrite ?? true });
    if (look.decal) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
    m = bake(m, batch);
    applyLayers(m, batch);
    atmosphere.decorate(m);
    const mesh = new THREE.Mesh(g, m); mesh.name = batch.name; if (look.decal) mesh.renderOrder = 1;
    resources.push(g, m); return mesh;
  }
  const FACTOR = { zero: THREE.ZeroFactor, one: THREE.OneFactor, srcColor: THREE.SrcColorFactor, oneMinusSrcColor: THREE.OneMinusSrcColorFactor, srcAlpha: THREE.SrcAlphaFactor, oneMinusSrcAlpha: THREE.OneMinusSrcAlphaFactor, dstAlpha: THREE.DstAlphaFactor, oneMinusDstAlpha: THREE.OneMinusDstAlphaFactor, dstColor: THREE.DstColorFactor, oneMinusDstColor: THREE.OneMinusDstColorFactor };
  const EQUATION = { add: THREE.AddEquation, subtract: THREE.SubtractEquation, reverseSubtract: THREE.ReverseSubtractEquation, min: THREE.MinEquation, max: THREE.MaxEquation };
  function geometryOf(batch) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(batch.positions, 3)); g.setAttribute('uv', new THREE.BufferAttribute(batch.uvs, 2)); g.setAttribute('color', new THREE.BufferAttribute(batch.colors, 3));
    if (batch.normals) g.setAttribute('normal', new THREE.BufferAttribute(batch.normals, 3)); else g.computeVertexNormals();
    if (batch.weights) { g.setAttribute('layerWeight', new THREE.BufferAttribute(batch.weights, 2)); batch.layers.forEach((l, i) => g.setAttribute(`layerUv${i + 1}`, new THREE.BufferAttribute(l.uvs, 2))); }
    if (batch.lightmapUvs) g.setAttribute('uv1', new THREE.BufferAttribute(batch.lightmapUvs, 2));
    g.computeBoundingSphere(); return g;
  }
  // layerBlend() in the fragment shader: the base map over the layer maps.
  function applyLayers(m, batch) {
    if (!batch.layers?.length) return m;
    const n = batch.layers.length, maps = batch.layers.map(l => texture(l.image, l.samplerState));
    m.onBeforeCompile = shader => {
      maps.forEach((t, i) => { shader.uniforms[`layerMap${i + 1}`] = { value: t }; });
      const decl = Array.from({ length: n }, (_, i) => `attribute vec2 layerUv${i + 1}; varying vec2 vLayerUv${i + 1};`).join('\n');
      shader.vertexShader = `attribute vec2 layerWeight; varying vec2 vLayerWeight;\n${decl}\n` + shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvLayerWeight = layerWeight;\n${Array.from({ length: n }, (_, i) => `vLayerUv${i + 1} = layerUv${i + 1};`).join('\n')}`);
      const blend = Array.from({ length: n }, (_, i) => `{ vec4 l = texture2D(layerMap${i + 1}, vLayerUv${i + 1}); sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, l.rgb, (1.0 - vLayerWeight.${i ? 'y' : 'x'}) * l.a); }`).join('\n');
      shader.fragmentShader = `varying vec2 vLayerWeight;\n${Array.from({ length: n }, (_, i) => `uniform sampler2D layerMap${i + 1}; varying vec2 vLayerUv${i + 1};`).join('\n')}\n` + shader.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP\nvec4 sampledDiffuseColor = texture2D( map, vMapUv );\n${blend}\ndiffuseColor *= sampledDiffuseColor;\n#endif`);
    };
    m.customProgramCacheKey = () => `layers${n}`;
    return m;
  }
  // Mesh from the original draw state (statePresentation).
  function stateMesh(batch, map, look) {
    const g = geometryOf(batch);
    const side = sideOf(look);
    let m;
    if (look.multiply) m = new THREE.MeshBasicMaterial({ map, vertexColors: true, side, transparent: true, depthWrite: look.depthWrite, blending: THREE.MultiplyBlending, premultipliedAlpha: true });
    else if (look.additive) m = new THREE.MeshBasicMaterial({ map, vertexColors: true, side, transparent: true, depthWrite: look.depthWrite, blending: look.srcAlpha ? THREE.CustomBlending : THREE.AdditiveBlending, ...(look.srcAlpha ? { blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation } : {}) });
    else if (look.blend) m = new THREE.MeshLambertMaterial({ map, vertexColors: true, side, transparent: true, depthWrite: look.depthWrite, blending: THREE.CustomBlending, blendSrc: FACTOR[look.blend.src] ?? THREE.SrcAlphaFactor, blendDst: FACTOR[look.blend.dst] ?? THREE.OneMinusSrcAlphaFactor, blendEquation: EQUATION[look.blend.op] ?? THREE.AddEquation });
    else m = new THREE.MeshLambertMaterial({ map, vertexColors: true, side, alphaTest: look.alphaTest ?? 0, depthWrite: look.depthWrite });
    if (look.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = -look.polygonOffset; m.polygonOffsetUnits = -4 * look.polygonOffset; }
    m = bake(m, batch);
    applyLayers(m, batch);
    atmosphere.decorate(m);
    const mesh = new THREE.Mesh(g, m); mesh.name = batch.name; mesh.renderOrder = look.sortKey;
    resources.push(g, m); stats.originalState = (stats.originalState ?? 0) + 1; return mesh;
  }
  for (const batch of buildWorldBatches(staticWorld)) {
    const mesh = batchMesh(batch);
    if (!mesh) { stats.hiddenToolBatches = (stats.hiddenToolBatches ?? 0) + 1; continue; }
    mesh.userData.directorWorld = directorWorldPresentation(batch.name);
    scene.add(mesh); stats.batches++; stats.triangles += batch.triangles; stats.surfaces += batch.surfaces;
  }
  // script_brushmodel placement: model-local surfaces under an entity transform.
  const brushSets = new Map(), byIndex = new Map((world.brushModels ?? []).map(m => [m.index, m]));
  stats.brushModels = 0;
  function addBrushModel(index) {
    const model = byIndex.get(index);
    if (!model || index === 0) throw new Error(`Unknown original brush model *${index}.`);
    if (!brushSets.has(index)) {
      const ids = new Set(Array.from({ length: model.surfaceCount }, (_, k) => model.surfaceStart + k));
      const meshes = buildWorldBatches({ ...world, surfaces: world.surfaces.filter(s => ids.has(s.surfaceId) && !hiddenLods.has(s.surfaceId) && keepSurface(s)) }).map(batchMesh).filter(Boolean);
      brushSets.set(index, meshes);
    }
    const group = new THREE.Group(); group.matrixAutoUpdate = false;
    for (const mesh of brushSets.get(index)) { const copy = new THREE.Mesh(mesh.geometry, mesh.material); copy.renderOrder = mesh.renderOrder; group.add(copy); }
    scene.add(group); stats.brushModels++;
    const basis = new THREE.Matrix4();
    return {
      index, group, surfaces: model.surfaceCount, mins: model.mins, maxs: model.maxs,
      setPose(origin, angles, visible = true) {
        group.visible = visible; if (!visible) return;
        const { forward: f, right: r, up: u } = anglesToAxis(angles);
        basis.set(f[0], -r[0], u[0], origin[0], f[1], -r[1], u[1], origin[1], f[2], -r[2], u[2], origin[2], 0, 0, 0, 1);
        group.matrix.copy(basis); group.matrixWorldNeedsUpdate = true;
      },
    };
  }
  // near 4 = the engine's r_znear default: twice the depth precision of 2 (decal/coplanar flicker).
  const camera = new THREE.PerspectiveCamera(55, 1, 4, 12000); camera.up.set(...UP);
  const feelLayer = createFeelLayer(THREE, scene);
  const feelPost = createFeelPost(THREE, renderer);
  const decalGeometry = new THREE.PlaneGeometry(1, 1);
  resources.push(decalGeometry);

  // Original prop XModels (session.loadProp): one geometry/material set per
  // model, instances placed with MapEnts origins/angles (model X forward,
  // Y left, Z up). Untextured surfaces (unsupported/unresident images) are grey.
  const propSets = new Map(), propInstances = new Set();
  stats.props = 0;
  function propSet(prop) {
    if (propSets.has(prop.name)) return propSets.get(prop.name);
    const parts = [];
    for (const s of prop.surfaces ?? prop.flat?.surfaces ?? []) {
      const link = s.material?.textures.find(t => t.nameHash === COLOR_MAP && t.imageId !== null) ?? s.material?.textures.find(t => t.imageId !== null) ?? null;
      const alpha = alphaLink(s.material), colorImage = link ? prop.images.get(link.imageId) : null;
      const image = alpha && colorImage ? composeAlphaImage(colorImage, prop.images.get(alpha.imageId)) : colorImage, map = image ? texture(image, link.samplerState) : null;
      const hasAlpha = !!map?.userData.alpha, named = materialPresentation(s.material?.name ?? '', hasAlpha);
      if (named.hidden) continue;
      const original = statePresentation(s.material, hasAlpha), look = original ?? named;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3)); g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3)); g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2));
      g.computeBoundingSphere();
      const blend = look.multiply ? { blending: THREE.MultiplyBlending, premultipliedAlpha: true } : look.additive ? { blending: THREE.AdditiveBlending } : look.blend ? { blending: THREE.CustomBlending, blendSrc: FACTOR[look.blend.src] ?? THREE.SrcAlphaFactor, blendDst: FACTOR[look.blend.dst] ?? THREE.OneMinusSrcAlphaFactor } : {};
      const m = new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0x8a8a8a, side: sideOf(look), alphaTest: look.alphaTest ?? 0, transparent: !!look.transparent, opacity: look.opacity ?? 1, depthWrite: look.depthWrite ?? true, ...blend });
      if (look.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = -look.polygonOffset; m.polygonOffsetUnits = -4 * look.polygonOffset; }
      m.name = s.material?.name ?? ''; resources.push(g, m); parts.push({ g, m });
      atmosphere.decorate(m);
    }
    propSets.set(prop.name, parts); return parts;
  }
  function addProp(prop) {
    const group = new THREE.Group(); group.matrixAutoUpdate = false;
    group.name = prop.name;
    for (const { g, m } of propSet(prop)) group.add(new THREE.Mesh(g, m));
    scene.add(group); stats.props++;
    const basis = new THREE.Matrix4();
    const instance = {
      name: prop.name, group,
      setPose(origin, angles, visible = true) {
        group.visible = visible; if (!visible) return;
        const { forward: f, right: r, up: u } = anglesToAxis(angles);
        basis.set(f[0], -r[0], u[0], origin[0], f[1], -r[1], u[1], origin[1], f[2], -r[2], u[2], origin[2], 0, 0, 0, 1);
        group.matrix.copy(basis); group.matrixWorldNeedsUpdate = true;
      },
      setPlacement(origin, axis, scale = 1, visible = true) {
        group.visible = visible; if (!visible) return;
        basis.set(...staticPlacementMatrix(origin, axis));
        group.matrix.copy(basis); group.matrixWorldNeedsUpdate = true;
      },
      remove() { scene.remove(group); propInstances.delete(instance); stats.props--; },
    };
    propInstances.add(instance); return instance;
  }
  function makePropRoot(prop) {
    const group = new THREE.Group();
    for (const { g, m } of propSet(prop)) group.add(new THREE.Mesh(g, m));
    return group;
  }
  function addStaticProps(prop, placements) {
    const { batches, singles } = clusterStaticPlacements(placements), instances = [], grouped = [];
    const parts = propSet(prop);
    for (const chunk of batches) {
      const batch = createStaticPropBatch(THREE, parts, chunk, staticPlacementMatrix);
      if (!batch) { singles.push(...chunk); continue; }
      batch.group.name = prop.name; scene.add(batch.group); resources.push(batch);
      stats.props += batch.count; grouped.push(batch);
      stats.staticPropBatches = (stats.staticPropBatches ?? 0) + 1;
      stats.instancedStaticProps = (stats.instancedStaticProps ?? 0) + batch.count;
    }
    for (const p of singles) { const instance = addProp(prop); instance.setPlacement(p.origin, p.axis, p.scale, true); instances.push(instance); }
    return { instances, batches: grouped };
  }
  let skybox = null;
  function addSkybox(prop) {
    if (skybox) scene.remove(skybox);
    skybox = new THREE.Group(); skybox.renderOrder = -1000;
    for (const { g, m } of propSet(prop)) {
      const material = new THREE.MeshBasicMaterial({ map: m.map, color: m.map ? 0xffffff : 0x607080, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: false });
      material.transparent = m.transparent; material.alphaTest = m.alphaTest; material.opacity = m.opacity;
      const mesh = new THREE.Mesh(g, material); mesh.renderOrder = -1000; skybox.add(mesh); resources.push(material);
    }
    skybox.scale.setScalar(48); scene.add(skybox); stats.skybox = prop.name; return skybox;
  }

  // Impact marks from original CM_BoxTrace hits: small dark decals + a flash.
  const markGeometry = new THREE.CircleGeometry(2.4, 10), markMaterial = new THREE.MeshBasicMaterial({ color: 0x14100c, transparent: true, opacity: .85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  const sparkMaterial = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 1, depthWrite: false });
  resources.push(markGeometry, markMaterial, sparkMaterial);
  const marks = [], sparks = [];
  let particles = null, muzzleSprite = null, smokeSprite = null, spinMuzzle = false;
  const MUZZLES = ['muzzle_01', 'muzzle_02', 'muzzle_03', 'muzzle_04', 'muzzle_05'];
  loadParticleAtlas(THREE).then(pack => { particles = pack; }).catch(() => {});
  function retireMark(mark) {
    scene.remove(mark);
    mark.userData.release?.();
  }
  function addDecal(style, point, normal) {
    let mesh = null;
    const map = style.decal && particles ? particleMap(particles, style.decal) : null;
    if (map) {
      const material = new THREE.MeshBasicMaterial({ map, color: style.decalTint, transparent: true, opacity: .88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
      mesh = new THREE.Mesh(decalGeometry, material);
      mesh.scale.setScalar(6 + Math.random() * 2.4);
      mesh.userData.release = () => { map.dispose(); material.dispose(); };
    } else {
      mesh = new THREE.Mesh(markGeometry, markMaterial);
    }
    mesh.position.copy(point);
    mesh.lookAt(point.clone().add(normal));
    mesh.rotateZ(Math.random() * Math.PI * 2);
    scene.add(mesh);
    marks.push(mesh);
    if (marks.length > 40) retireMark(marks.shift());
  }
  function addImpact(hit) {
    stats.impacts = (stats.impacts ?? 0) + 1;
    const feel = currentFeel();
    if (!feel.impacts || !hit?.point) return;
    const style = impactStyle(hit);
    if (!style) return;
    noteImpact(hit, style);
    const n = new THREE.Vector3(...(hit.normal?.length >= 3 ? hit.normal : [0, 0, 1]));
    if (n.lengthSq() < 1e-8) n.set(0, 0, 1);
    n.normalize();
    const p = new THREE.Vector3(...hit.point).addScaledVector(n, .35);
    if (style.decal) addDecal(style, p, n);
    const lifeScale = presentation.impactLife > 0.2 ? presentation.impactLife / 0.12 : 1;
    if (feel.particles && particles) {
      const tangent = new THREE.Vector3(n.z, n.x, n.y).cross(n);
      if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
      tangent.normalize();
      for (let i = 0; i < style.count; i++) {
        const sprite = particleSprite(particles, style.frames[i % style.frames.length], { color: style.tint, additive: style.additive, size: style.particle === 'spark' ? 4 + Math.random() * 4 : 6 + Math.random() * 5 });
        if (!sprite) continue;
        sprite.position.copy(p);
        sprite.material.rotation = Math.random() * Math.PI * 2;
        const side = (Math.random() - .5) * 2;
        const outward = style.particle === 'spark' ? 90 + Math.random() * 160 : 30 + Math.random() * 80;
        sprite.userData.velocity = n.clone().multiplyScalar(outward).addScaledVector(tangent, side * outward);
        sprite.userData.velocity.z += style.particle === 'spark' ? 30 : 50;
        sprite.userData.gravity = style.gravity;
        sprite.userData.life = (style.particle === 'spark' ? .14 : .32) * lifeScale;
        sprite.userData.span = sprite.userData.life;
        scene.add(sprite);
        sparks.push(sprite);
      }
    } else if (feel.particles) {
      const spark = new THREE.Mesh(markGeometry, sparkMaterial.clone());
      spark.position.copy(p).addScaledVector(n, .2);
      spark.lookAt(p.clone().add(n));
      spark.scale.setScalar(2.2);
      spark.userData.life = .09 * lifeScale;
      spark.userData.span = spark.userData.life;
      scene.add(spark);
      sparks.push(spark);
    }
  }

  // Viewmodel pass: separate scene, cleared depth, retail viewmodel axes
  // (X forward, Y left, Z up) with the camera at the view origin. Near/far
  // stay wide enough that the hands and a lowered sprint pose are not clipped.
  // tag_view/tag_weapon come from the Wii rig when retail hands are resident;
  // the mount offset is the hip framing those tags animate around.
  const viewScene = new THREE.Scene(), viewCamera = new THREE.PerspectiveCamera(50, 1, VIEWMODEL_NEAR, VIEWMODEL_FAR); viewCamera.up.set(0, 0, 1); viewCamera.lookAt(1, 0, 0);
  addViewmodelLights(THREE, viewScene);
  let viewEnvironment = null;
  try {
    const room = createViewmodelRoom(THREE, renderer);
    viewEnvironment = room.texture;
    viewScene.environment = viewEnvironment;
    resources.push(room);
  } catch { viewEnvironment = null; }
  const flash = new THREE.PointLight(0xffc070, 0, 60, 2); viewScene.add(flash);
  const viewmodelMount = new THREE.Group(); viewmodelMount.position.set(...VIEWMODEL_OFFSET); viewScene.add(viewmodelMount);
  const pillMount=new THREE.Group();viewScene.add(pillMount);let pillAmount=0;
  let mountedViewmodel = undefined;
  const mountViewmodel = root => {
    const next = root || null;
    if (next === mountedViewmodel && (next === null || next.parent === viewmodelMount)) return;
    viewmodelMount.clear();
    mountedViewmodel = next;
    if (!next) return;
    tuneViewmodelTree(next, viewEnvironment);
    viewmodelMount.add(next);
  };
  if (viewmodel?.root) mountViewmodel(viewmodel.root);
  let width = 0, height = 0, flashLife = 0, flashWeapon = '', last = performance.now(), emoteCameraActive = false, emoteBlend = 0, lastEmoteCamera = null, emoteOperator = null, firstPersonOperator = null;
  const cameraFrameBasis = { position: null, forward: null };
  const firePos = [0, 0, 0], fireFwd = [1, 0, 0], fireBasis = { position: firePos, forward: fireFwd };
  let viewPitch = null;
  const presentation = { viewmodelFov: null, offset: [0, 0, 0], rightHand: true, hidden: false, wireframe: false, fullbright: false, impactLife: 0.09 };
  let appliedWire = false, appliedBright = false, baseExposure = null;
  const emotePosition = new THREE.Vector3(), emoteDirection = new THREE.Vector3();
  const muzzleGlow=new THREE.Mesh(new THREE.SphereGeometry(1,8,6),new THREE.MeshBasicMaterial({color:0xffd887,transparent:true,opacity:.85,depthWrite:false,blending:THREE.AdditiveBlending}));
  viewScene.add(muzzleGlow);resources.push(muzzleGlow.geometry,muzzleGlow.material);muzzleGlow.visible=false;
  const flashPoint=new THREE.Vector3(), lookTarget = new THREE.Vector3();
  const placedMotion = [0, 0, 0], placedOffset = [0, 0, 0];
  const basisPos = [0, 0, 0], basisFwd = [0, 0, 0], listenPos = [0, 0, 0], listenFwd = [0, 0, 0];
  const perfSample = { targetFps: 60, averageMs: 0, estimatedFps: 0, pixelRatio: 1, minRatio: 0, maxRatio: 0, frames: 0, drawCalls: 0, submittedTriangles: 0, renderCpuMs: 0 };
  const overhead = new THREE.OrthographicCamera(-1000, 1000, 1000, -1000, 1, 20000); overhead.up.set(0, 1, 0);
  const cutaway = new THREE.Plane(new THREE.Vector3(0, 0, -1), 110);
  const verticalFov = (horizontalDeg4x3, aspect) => 2 * Math.atan(Math.tan(horizontalDeg4x3 * Math.PI / 360) / (4 / 3)) * 180 / Math.PI;
  return {
    stats,
    addImpact, addProp, addStaticProps, addBrushModel, addSkybox, makePropRoot,
    // Actor service / AI hooks: the world scene, the original-image texture
    // cache and the material presentation rules.
    scene, THREE, makeTexture: texture, materialPresentation,
    setViewmodelOffset(x, y, z) { viewmodelMount.position.set(x, y, z); },
    setPresentation(next = {}) { Object.assign(presentation, next); if (next.offset) presentation.offset = next.offset.slice(); },
    setViewmodelMotion({ offset, angles }) {
      const extra = presentation.offset ?? placedOffset;
      for (let i = 0; i < 3; i++) placedMotion[i] = VIEWMODEL_OFFSET[i] + offset[i] + (extra[i] ?? 0) - (i === 2 ? pillAmount * 13 : 0);
      if (!presentation.rightHand) placedMotion[1] *= -1;
      viewmodelMount.position.set(placedMotion[0], placedMotion[1], placedMotion[2]);
      viewmodelMount.rotation.set(...angles, 'ZYX');
      viewmodelMount.scale.set(1, presentation.rightHand ? 1 : -1, 1);
      viewPitch = viewmodelMount.rotation.y;
    },
    setPillPresentation(palm,amount,color){pillAmount=amount;const root=palm?.root;if(pillMount.children[0]!==root){pillMount.clear();if(root)pillMount.add(root);}palm?.update(amount,color);},
    setViewmodel(root) { mountViewmodel(root); },
    setWeaponHidden(hidden){viewmodelMount.visible=!hidden;emoteCameraActive=!!hidden;},
    muzzleFlash(weapon = '', shot = null) {
      const feel = currentFeel();
      flashLife = feel.muzzle ? .055 : 0;
      flashWeapon = weapon;
      spinMuzzle = feel.muzzle;
      feelLayer.impulse(weapon, feel.camkick);
      feelLayer.shell(weapon, feel.shells, shot);
      feelLayer.tracer(shot, feel.tracers, { fallbackStart: fireBasis.position, fallbackDir: fireBasis.forward });
    },
    // A remote dedicated shot. The tracer uses the interpolated body and the
    // server's rewound hit. It does not kick this client's camera or viewmodel.
    worldShot(shot) { feelLayer.tracer(shot, currentFeel().tracers, {}); },
    render(cameraFrame) {
      const now = performance.now(), elapsed = now - last, dt = Math.min(.1, elapsed / 1000); last = now;
      const ratio = globalThis.document?.hidden || cameraFrame.overhead ? null : budget.sample(elapsed);
      if (ratio !== null) renderer.setPixelRatio(ratio);
      renderer.info.reset();
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      if (w !== width || h !== height) { width = w; height = h; renderer.setSize(w, h, false); camera.aspect = viewCamera.aspect = w / h; }
      if (cameraFrame.overhead) {
        const { center, span, cut } = cameraFrame.overhead, half = span / 2;
        overhead.left = -half * w / h; overhead.right = half * w / h; overhead.top = half; overhead.bottom = -half; overhead.updateProjectionMatrix();
        overhead.position.set(center[0], center[1], center[2] + 10000); overhead.lookAt(center[0], center[1], center[2]);
        cutaway.constant = cut; renderer.localClippingEnabled = true; if (skybox) skybox.visible = false;
        const skyBrushes = [];
        scene.traverse(object => {
          if (!object.isMesh) return;
          if (object.userData.directorWorld?.sky) { skyBrushes.push([object,object.visible]); object.visible = false; }
          for (const material of (Array.isArray(object.material) ? object.material : [object.material])) if (material) material.clippingPlanes = object.userData.directorWorld?.terrain ? [] : [cutaway];
        });
        const fog = scene.fog, exposure = renderer.toneMappingExposure;
        feelPost.direct();
        scene.fog = null; renderer.toneMappingExposure = 1.8; renderer.clear(); renderer.render(scene, overhead);
        scene.fog = fog; renderer.toneMappingExposure = exposure; renderer.localClippingEnabled = false;
        for (const [object,visible] of skyBrushes) object.visible = visible;
        if (skybox) skybox.visible = true; return;
      }
      if (baseExposure === null) baseExposure = renderer.toneMappingExposure;
      if (presentation.wireframe !== appliedWire || presentation.fullbright !== appliedBright) {
        appliedWire = presentation.wireframe; appliedBright = presentation.fullbright;
        scene.traverse(object => {
          const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
          for (const material of materials) {
            if (material.userData._wire == null) material.userData._wire = !!material.wireframe;
            material.wireframe = appliedWire ? true : material.userData._wire;
          }
        });
        renderer.toneMappingExposure = appliedBright ? Math.max(2.4, (baseExposure ?? 1) * 2.5) : (baseExposure ?? 1);
      }
      viewCamera.fov = verticalFov(presentedViewmodelFov(presentation.viewmodelFov, cameraFrame.viewmodelFov), camera.aspect); viewCamera.updateProjectionMatrix();
      const [x, y, z] = cameraFrame.position, f = cameraFrame.forward;
      camera.up.set(...(cameraFrame.up ?? UP));
      if (!emoteOperator?.parent) emoteOperator = scene.getObjectByName('cod-city-operator:local-emote');
      if (!firstPersonOperator?.parent) firstPersonOperator = scene.getObjectByName('cod-city-operator:local');
      const operator = emoteOperator;
      const emote = emoteCameraActive && operator?.visible ? operator.userData.emoteCamera : null;
      if (emote) lastEmoteCamera = emote;
      const goal = emote ? 1 : 0;
      emoteBlend += (goal - emoteBlend) * Math.min(1, dt * 8);
      camera.fov = verticalFov(cameraFrame.fov * (1 - emoteBlend) + 50 * emoteBlend, camera.aspect);
      camera.updateProjectionMatrix();
      const pose = lastEmoteCamera;
      camera.position.set(x, y, z);
      if (pose && emoteBlend > .001) camera.position.lerp(emotePosition.fromArray(pose.position), emoteBlend);
      const direction = emoteDirection.fromArray(f);
      if (pose && emoteBlend > .001) direction.lerp(emotePosition.fromArray(pose.forward), emoteBlend).normalize();
      camera.lookAt(lookTarget.copy(camera.position).add(direction));
      basisPos[0] = x; basisPos[1] = y; basisPos[2] = z;
      basisFwd[0] = f[0]; basisFwd[1] = f[1]; basisFwd[2] = f[2];
      cameraFrameBasis.position = basisPos;
      cameraFrameBasis.forward = basisFwd;
      const shotOrigin = cameraFrame.fire?.origin ?? cameraFrame.ear ?? [x, y, z];
      const shotDir = cameraFrame.fire?.dir ?? f;
      firePos[0] = shotOrigin[0]; firePos[1] = shotOrigin[1]; firePos[2] = shotOrigin[2];
      fireFwd[0] = shotDir[0]; fireFwd[1] = shotDir[1]; fireFwd[2] = shotDir[2];
      fireBasis.position = firePos;
      fireBasis.forward = fireFwd;
      feelLayer.noteBasis(cameraFrameBasis.position, cameraFrameBasis.forward);
      feelLayer.decay(dt);
      const feel = currentFeel();
      if (feel.camkick && emoteBlend < 0.2 && feelLayer.kick.cam > 0.00005) camera.rotateX(feelLayer.kick.cam);
      const ear = cameraFrame.ear ?? [x, y, z];
      listenPos[0] = ear[0]; listenPos[1] = ear[1]; listenPos[2] = ear[2];
      listenFwd[0] = direction.x; listenFwd[1] = direction.y; listenFwd[2] = direction.z;
      feelListen(listenPos, listenFwd);
      if (skybox) skybox.position.copy(camera.position);
      feelLayer.update(dt);
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.userData.life -= dt;
        if (s.userData.velocity) { s.userData.velocity.z -= (s.userData.gravity || 0) * dt; s.position.addScaledVector(s.userData.velocity, dt); if (s.material.rotation !== undefined) s.material.rotation += dt * 6; }
        s.material.opacity = Math.max(0, s.userData.life / (s.userData.span || .09));
        if (s.userData.life <= 0) { scene.remove(s); s.material.dispose(); s.userData.release?.(); sparks.splice(i, 1); }
      }
      flashLife = Math.max(0, flashLife - dt);
      const flashFade = flashLife / .055;
      flash.intensity = feel.muzzle && flashLife > 0 ? 1700 * flashFade : 0;
      const flashAt = cameraFrame.thirdPerson ? firePos : [x, y, z];
      const flashDir = cameraFrame.thirdPerson ? fireFwd : [direction.x, direction.y, direction.z];
      feelLayer.worldFlash.position.set(flashAt[0] + flashDir[0] * 36, flashAt[1] + flashDir[1] * 36, flashAt[2] + flashDir[2] * 36);
      feelLayer.worldFlash.intensity = feel.muzzle && flashLife > 0 ? 480 * flashFade : 0;
      if (viewPitch !== null) viewmodelMount.rotation.y = viewPitch - (feel.camkick && emoteBlend < 0.2 ? feelLayer.kick.view : 0);
      viewmodelMount.updateMatrixWorld(true);
      const muzzle=viewmodelMount.getObjectByName('tag_flash');
      if(muzzle)muzzle.getWorldPosition(flashPoint);else flashPoint.set(24,-4,-2);
      flash.position.copy(flashPoint);muzzleGlow.position.copy(flashPoint);
      const energy=/^ray_gun/.test(flashWeapon),shotgun=/ithaca|rottweil|spas|hs10/.test(flashWeapon),color=energy?(/upgraded/.test(flashWeapon)?0xff6644:0x84ff66):0xffbf69;
      flash.color.setHex(color);feelLayer.worldFlash.color.setHex(color);muzzleGlow.material.color.setHex(color);muzzleGlow.scale.set(energy?2:shotgun?5:3,energy?1.5:2,energy?1.5:2);
      if (particles && feel.muzzle && flashLife > 0) {
        muzzleSprite ??= particleSprite(particles, 'muzzle_01', { size: energy ? 8 : shotgun ? 16 : 11 });
        smokeSprite ??= particleSprite(particles, 'smoke_04', { color: 0xcccccc, additive: false, size: 9 });
        if (muzzleSprite && !muzzleSprite.parent) viewScene.add(muzzleSprite);
        if (smokeSprite && !smokeSprite.parent) viewScene.add(smokeSprite);
        if (spinMuzzle && muzzleSprite) { retintFrame(muzzleSprite, particles, MUZZLES[Math.floor(Math.random() * MUZZLES.length)]); muzzleSprite.material.rotation = Math.random() * Math.PI * 2; spinMuzzle = false; }
        if (muzzleSprite) { muzzleSprite.position.copy(flashPoint); muzzleSprite.material.color.setHex(color); muzzleSprite.material.opacity = Math.min(1, flashFade); muzzleSprite.visible = true; muzzleSprite.scale.setScalar(energy ? 8 : shotgun ? 16 : 11); }
        if (smokeSprite) { smokeSprite.position.copy(flashPoint); smokeSprite.material.opacity = Math.min(.55, flashFade * .7); smokeSprite.visible = true; }
        muzzleGlow.visible = !muzzleSprite;
      } else {
        if (muzzleSprite) muzzleSprite.visible = false;
        if (smokeSprite) smokeSprite.visible = false;
        muzzleGlow.visible = flashLife > 0;
      }
      const transition = !!pose && emoteBlend > .25 && !!operator?.parent;
      const originalFull = operator?.visible, originalLegs = firstPersonOperator?.visible;
      if (transition) { operator.visible = true; if (firstPersonOperator) firstPersonOperator.visible = false; }
      const drawWorld = () => { renderer.clear(); renderer.render(scene, camera); if (!cameraFrame.hideViewmodel && !presentation.hidden) { renderer.clearDepth(); renderer.render(viewScene, viewCamera); } };
      if (!feelPost.present(drawWorld, { feel, elapsed })) { feelPost.direct(); drawWorld(); }
      if (transition) { operator.visible = originalFull; if (firstPersonOperator) firstPersonOperator.visible = originalLegs; }
      stats.feel = { tier: feel.tier, post: feel.post, bloom: feel.bloom, aa: feel.aa, fallback: feelPost.fallback };
      const budgetState = budget.state;
      perfSample.targetFps = budgetState.targetFps; perfSample.averageMs = budgetState.averageMs; perfSample.estimatedFps = budgetState.estimatedFps;
      perfSample.pixelRatio = budgetState.pixelRatio; perfSample.minRatio = budgetState.minRatio; perfSample.maxRatio = budgetState.maxRatio; perfSample.frames = budgetState.frames;
      perfSample.drawCalls = renderer.info.render.calls; perfSample.submittedTriangles = renderer.info.render.triangles; perfSample.renderCpuMs = performance.now() - now;
      stats.performance = perfSample;
    },
    dispose() { for (const s of sparks) { s.material.dispose(); s.userData.release?.(); } for (const mark of marks) mark.userData.release?.(); for (const sprite of [muzzleSprite, smokeSprite]) { sprite?.material.dispose(); sprite?.userData.release?.(); } feelLayer.dispose(); feelPost.dispose(); resources.forEach(r => r.dispose()); renderer.dispose(); },
  };
}
