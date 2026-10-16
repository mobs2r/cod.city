// A Mystery Box that can be placed anywhere (DiRECTOR placements, Survival on
// multiplayer maps): the original Kino box logic (kino-box.mjs: cycling,
// offer window, joker/teddy, fire sale) with a single chest at the placement,
// the original Kino box / lid / teddy models (build/kino-prop-bundles, built
// read-only from the verified Kino database) and the multiplayer weapon pool
// (weapons with a viewmodel rig to show). Lid and body offsets come from the
// original Kino start chest, rotated to the placement yaw.
import { createMysteryBox } from './kino-box.mjs';
import { anglesToAxis } from './kino-renderer.mjs';
import { sha256Hex } from '../runtime/slice-loader.mjs';
import {sharedBoxMap} from './shared-weapons.mjs';

export async function loadPropBundles(THREE, fetcher = fetch) {
  const index = await fetcher('/build/kino-prop-bundles/index.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('Original prop bundles are not built. Run node tools/build-kino-prop-bundles.mjs.'); return r.json(); });
  if (index?.status !== 'original-kino-prop-bundles' || index.gameplayReady !== false) throw new Error('Invalid original prop bundles.');
  const verified = async (route, sha) => { const b = new Uint8Array(await fetcher(route, { cache: 'no-store' }).then(r => r.arrayBuffer())); if (await sha256Hex(b) !== sha) throw new Error(`${route} failed verification.`); return b; };
  const models = new Map();
  for (const [name, m] of Object.entries(index.models)) {
    const bin = await verified(m.data.route, m.data.sha256), parts = [];
    const f32 = r => r && new Float32Array(bin.buffer.slice(bin.byteOffset + r.offset, bin.byteOffset + r.offset + r.length * 4));
    for (const s of m.surfaces) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(f32(s.positions), 3));
      if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(f32(s.normals), 3)); if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(f32(s.uvs), 2));
      let map = null;
      if (s.image) { const png = await verified(s.image.route, s.image.sha256), bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' })); map = new THREE.Texture(bitmap); map.colorSpace = THREE.SRGBColorSpace; map.flipY = false; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.needsUpdate = true; }
      parts.push({ g, m: new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0x888888, side: THREE.DoubleSide, alphaTest: .1 }) });
    }
    models.set(name, parts);
  }
  return { instance(name) { const parts = models.get(name); if (!parts) return null; const group = new THREE.Group(); for (const { g, m } of parts) group.add(new THREE.Mesh(g, m)); return group; }, has: name => models.has(name) };
}

// Piece offsets of a Kino chest relative to its origin, in the chest's yaw frame.
export function chestPieceOffsets(chest) {
  const yaw = (chest.org?.angles?.[1] ?? chest.box?.angles?.[1] ?? 0) * Math.PI / 180, c = Math.cos(-yaw), s = Math.sin(-yaw);
  const local = p => { const d = p.origin.map((n, i) => n - chest.origin[i]); return { offset: [d[0] * c - d[1] * s, d[0] * s + d[1] * c, d[2]], yaw: (p.angles?.[1] ?? 0) - (chest.org?.angles?.[1] ?? 0), angles: p.angles ?? [0, 0, 0] }; };
  return { lid: local(chest.lid), box: local(chest.box), org: local(chest.org) };
}
export function placeChest(name, origin, yaw, offsets, cost = 950) {
  const r = yaw * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const piece = o => ({ model: null, origin: [origin[0] + o.offset[0] * c - o.offset[1] * s, origin[1] + o.offset[0] * s + o.offset[1] * c, origin[2] + o.offset[2]], angles: [o.angles[0], yaw + o.yaw, o.angles[2]] });
  return { name, origin: origin.slice(), cost, startExclude: false, lid: piece(offsets.lid), box: piece(offsets.box), org: piece(offsets.org), rubble: [] };
}

export function createPlaceableBox({ THREE, scene, stats, offsets, bundles = null, worldModel = () => null, equippable = () => true, displayName = n => n, random = Math.random, cost = 950 }) {
  const pool = Object.keys(sharedBoxMap({weapons:{},box:{}},Object.fromEntries(Object.entries(stats).map(([id,s])=>[id,{...s,viewmodelRig:equippable(id)}]))).weapons);
  const weapons = Object.fromEntries(pool.map(n => [n, { inBox: true, upgrade: null }]));
  let box = null, views = null, placed = 0;
  const interactables = [];
  function clearViews() { if (views) for (const v of Object.values(views)) if (v?.isObject3D) scene.remove(v); views = null; }
  return {
    pool,
    place(origin, yaw = 0) {
      if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite) || !Number.isFinite(yaw)) throw new Error('Mystery Box placement needs an origin and yaw.');
      clearViews(); placed++;
      const chest = placeChest(`placed_chest_${placed}`, origin, yaw, offsets, cost);
      box = createMysteryBox({ map: { weapons, chests: [chest], box: { randomStart: true, limited: {} } }, random, movable: false, equippable, displayName });
      interactables.length = 0; interactables.push(...box.interactables);
      if (bundles && THREE) {
        views = { box: bundles.instance('zombie_treasure_box'), lid: bundles.instance('zombie_treasure_box_lid'), float: null, floatName: null };
        for (const v of [views.box, views.lid]) if (v) scene.add(v);
      }
      return { chest: chest.name, origin: chest.origin, yaw };
    },
    get active() { return !!box; },
    get state() { return box?.state ?? null; },
    get moves() { return box?.moves ?? 0; },
    fireSale(seconds) { return box?.fireSale(seconds) ?? false; },
    get fireSaleActive() { return !!box?.fireSaleActive; },
    interactables,
    step(dt, ctx) { box?.step(dt, ctx); },
    // Pose the original models from the box view (lid roll, floating weapon).
    render() {
      if (!box || !views) return;
      // Same basis as kino-renderer prop setPose: columns forward, left (-right), up.
      const v = box.view(), c = v.chests[0], set = (obj, origin, angles) => {
        if (!obj) return; const { forward: f, right: r, up: u } = anglesToAxis(angles);
        obj.matrixAutoUpdate = false; obj.matrix.set(f[0], -r[0], u[0], origin[0], f[1], -r[1], u[1], origin[1], f[2], -r[2], u[2], origin[2], 0, 0, 0, 1); obj.matrixWorldNeedsUpdate = true;
      };
      set(views.box, c.box.origin, c.box.angles);
      set(views.lid, c.lid.origin, [c.lid.angles[0], c.lid.angles[1], c.lid.angles[2] + c.lidRoll]);
      const f = v.floating, name = f ? (f.weapon === 'zombie_teddybear' ? 'zombie_teddybear' : stats[f.weapon]?.worldModel) : null;
      if (views.floatName !== name) {
        if (views.float) scene.remove(views.float);
        views.float = name ? (name === 'zombie_teddybear' ? bundles.instance(name) : worldModel(name)) : null; views.floatName = name;
        if (views.float) scene.add(views.float);
      }
      if (views.float && f) set(views.float, f.origin, f.angles);
    },
    dispose() { clearViews(); box = null; interactables.length = 0; },
  };
}
