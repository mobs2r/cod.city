// Static original XModels (powerups, trap world models) for AI visuals:
// session.loadCharacter(name) LOD0 surfaces with their color maps through
// world.makeTexture. Geometry/materials are cached per model; each call
// returns a new THREE.Group instance. Returns null when the model is not
// resident in the loaded zones.
const caches = new WeakMap();
export function createPropMeshes(world) {
  if (!world?.THREE || !world.session?.loadCharacter) return { instance: () => null };
  if (caches.has(world)) return caches.get(world);
  const { THREE } = world, models = new Map(), failed = new Set();
  function parts(name) {
    if (models.has(name)) return models.get(name);
    const character = world.session.loadCharacter(name), list = [];
    for (const [i, s] of character.flat.surfaces.entries()) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
      if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3)); if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2));
      const mat = character.model.surfaces[i]?.material, link = mat?.textures.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? mat?.textures.find(t => t.imageId !== null);
      const image = link ? character.images.get(link.imageId) : null, map = image && world.makeTexture ? world.makeTexture(image, link.samplerState) : null;
      list.push({ g, m: new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0x888888, side: THREE.DoubleSide, transparent: !!map?.userData?.alpha, alphaTest: .1 }) });
    }
    models.set(name, list); return list;
  }
  const api = {
    instance(name) {
      if (!name || failed.has(name)) return null;
      try { const group = new THREE.Group(); for (const { g, m } of parts(name)) group.add(new THREE.Mesh(g, m)); return group; }
      catch (error) { failed.add(name); console.warn(`Prop model ${name} unavailable:`, error.message); return null; }
    },
  };
  caches.set(world, api); return api;
}
