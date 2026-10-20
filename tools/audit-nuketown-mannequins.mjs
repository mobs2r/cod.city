import { probeMpWorld } from './probe-mp-world.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';
import { createNativeMaterialReader } from '../web/runtime/native-world.mjs';
import { createNuketownMannequins } from '../web/game/nuketown-mannequins.mjs';
import { MASK_SHOT } from '../web/game/kino-weapon.mjs';

const { db, entities, result, collision } = await probeMpWorld('mp_nuked');
try {
  const mannequins = (entities.entities ?? entities).filter(entity => /(?:mannequin|dest_mp_nuked)/i.test(entity.model ?? ''));
  const reader = createNativeMaterialReader(db.memory, { tolerant: true });
  const flatByName = new Map();
  const models = [...new Set(mannequins.map(entity => entity.model))].map(name => {
    const asset = db.findAsset(5, name), header = asset && readNativeModelBounds(db.memory, asset.address);
    if (!asset || header.streamBytes) return { name, present: !!asset, streamed: !!header?.streamBytes };
    const model = readNativeCharacterModel(db.memory, asset.address, { material: address => reader.material(address) });
    const flat = flattenCharacterModel(model);
    flatByName.set(name, flat);
    const surfaces = flat.surfaces.map(surface => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < surface.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], surface.positions[i]); hi[i % 3] = Math.max(hi[i % 3], surface.positions[i]); }
      return { triangles: surface.triangles, lo, hi };
    });
    const base = name.replace(/_d0$/, ''), donor = base.endsWith('female_03') ? base.replace('female_03', 'female_02') : base;
    const parts = Object.fromEntries(['head', 'arm_left', 'arm_right'].map(part => [part, !!db.findAsset(5, `${donor}_${part}`)]));
    return { name, surfaces, parts };
  });
  const placed = new Map(mannequins.map(entity => [entity, { group: { children: flatByName.get(entity.model).surfaces.map(surface => ({
    geometry: { attributes: { position: {} }, computeBoundingBox() {}, boundingBox: (() => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < surface.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], surface.positions[i]); hi[i % 3] = Math.max(hi[i % 3], surface.positions[i]); }
      return { min: { x: lo[0], y: lo[1], z: lo[2] }, max: { x: hi[0], y: hi[1], z: hi[2] } };
    })() }, visible: true })) } }]));
  const system = createNuketownMannequins({ entities: mannequins, placed, session: {}, renderer: {} });
  const rays = mannequins.map(entity => {
    const origin = entity.origin.split(' ').map(Number), yaw = Number(entity.angles.split(' ')[1]) * Math.PI / 180;
    const height = /female/.test(entity.model) ? 63 : 68, dx = Math.cos(yaw) * 80, dy = Math.sin(yaw) * 80;
    const request = { start: [origin[0] + dx, origin[1] + dy, origin[2] + height], end: [origin[0] - dx, origin[1] - dy, origin[2] + height], mask: MASK_SHOT };
    const world = collision.trace(request), hit = system.trace(request, world);
    return { model: entity.model, origin, world: world.fraction, worldStartSolid: world.startSolid, part: hit.part ?? null, entity: hit.entity ?? null, fraction: hit.fraction };
  });
  console.log(JSON.stringify({ map: result.name, count: mannequins.length,
    entries: mannequins.map(({ classname, model, origin, angles, angle, index }) => ({ classname, model, origin, angles, angle, index })), models, rays }, null, 2));
} finally { db.dispose(); }
