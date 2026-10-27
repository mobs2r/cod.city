// Kenney particle atlas. Used when it has loaded; callers keep procedural sparks until then.
// Project: Illicit / cod.city.
let pending = null;

export function loadParticleAtlas(THREE) {
  pending ??= (async () => {
    const base = new URL('../fx/particles/', import.meta.url);
    const atlasResponse = await fetch(new URL('kenney_particles_atlas.json', base));
    if (!atlasResponse.ok) throw Error('Particle atlas unavailable');
    const atlas = await atlasResponse.json();
    const image = await fetch(new URL(atlas.image || 'kenney_particles_atlas.webp', base));
    if (!image.ok) throw Error('Particle atlas unavailable');
    const bitmap = await createImageBitmap(await image.blob());
    const texture = new THREE.Texture(bitmap);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return { THREE, atlas, texture, bitmap };
  })().catch(error => { pending = null; throw error; });
  return pending;
}

export function particleMap(pack, frameName) {
  const frame = pack?.atlas?.frames?.[frameName];
  if (!frame || !pack.texture) return null;
  const map = pack.texture.clone();
  map.repeat.set(frame.w / pack.atlas.size.w, frame.h / pack.atlas.size.h);
  map.offset.set(frame.x / pack.atlas.size.w, 1 - (frame.y + frame.h) / pack.atlas.size.h);
  map.needsUpdate = true;
  return map;
}

export function retintFrame(sprite, pack, frameName) {
  const frame = pack?.atlas?.frames?.[frameName];
  const map = sprite?.material?.map;
  if (!frame || !map || !pack.atlas?.size) return false;
  map.repeat.set(frame.w / pack.atlas.size.w, frame.h / pack.atlas.size.h);
  map.offset.set(frame.x / pack.atlas.size.w, 1 - (frame.y + frame.h) / pack.atlas.size.h);
  return true;
}

export function particleSprite(pack, frameName, { color = 0xffffff, additive = true, size = 8 } = {}) {
  const map = particleMap(pack, frameName);
  if (!map) return null;
  const material = new pack.THREE.SpriteMaterial({
    map, color, transparent: true, depthWrite: false,
    blending: additive ? pack.THREE.AdditiveBlending : pack.THREE.NormalBlending,
  });
  const sprite = new pack.THREE.Sprite(material);
  sprite.scale.set(size, size, 1);
  sprite.userData.release = () => map.dispose();
  return sprite;
}
