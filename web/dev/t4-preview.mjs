// Dev-only Makin preview (loopback; not linked from the menus): the verified
// World at War session (zones, collision, world, entities, bodies) drawn by
// the Kino renderer, brush models at their MapEnts placement and two WaW
// bodies through the actor service. Nothing here claims gameplay.
import * as THREE from '../vendor/three/three.module.js';
import { loadNativeT4Session } from '../runtime/native-t4-session.mjs';
import { createKinoRenderer } from '../game/kino-renderer.mjs';
import { createActorService } from '../game/kino-actors.mjs';

const status = document.getElementById('status'), canvas = document.getElementById('view');
const say = text => { status.textContent = text; };
const vec = s => (s ?? '0 0 0').split(/\s+/).map(Number);
try {
  const manifest = await (await fetch('/api/native-t4', { cache: 'no-store' })).json();
  const session = await loadNativeT4Session(manifest, 'mak', { onProgress: p => say(`Makin: ${p.stage}${p.total ? ` ${p.completed + 1}/${p.total}` : ''}`) });
  const [world, ents] = [await session.loadWorld(), await session.loadEntities()];
  const renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: ents.worldspawn, viewmodel: null });
  const brushes = ents.entities.filter(e => e.classname === 'script_brushmodel' && /^\*\d+$/.test(e.model ?? '')).map(e => ({ model: Number(e.model.slice(1)), origin: vec(e.origin), angles: vec(e.angles) }));
  const params = new URLSearchParams(location.search);
  if (params.get('brushes') !== '0') for (const b of brushes) if (b.model > 0 && b.model < world.brushModels.length) renderer.addBrushModel(b.model).setPose(b.origin, b.angles, true);
  const start = ents.entities.find(e => e.classname === 'info_player_start'), origin = vec(start?.origin), yaw = vec(start?.angles)[1] ?? 0;
  const actors = createActorService({ THREE, scene: renderer.scene, session, actors: session.actors(), makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation });
  const floor = (x, y) => { const t = session.trace({ start: [x, y, origin[2] + 64], end: [x, y, origin[2] - 512], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 }); return origin[2] + 64 - 576 * t.fraction; };
  const r = yaw * Math.PI / 180, ahead = d => [origin[0] + Math.cos(r) * d, origin[1] + Math.sin(r) * d];
  const placed = [];
  for (const [model, d, side] of [['charw_usa_raider_1', 140, -40], ['charw_jap_impinf_body5_1', 180, 50]]) {
    const [x, y] = ahead(d), px = x - Math.sin(r) * side, py = y + Math.cos(r) * side;
    placed.push(await actors.spawn({ model, origin: [px, py, floor(px, py)], yaw: yaw + 180 }));
  }
  let view = { position: [origin[0], origin[1], origin[2] + 60], yaw, pitch: -4 };
  const frame = () => {
    const y = view.yaw * Math.PI / 180, p = view.pitch * Math.PI / 180;
    renderer.render({ position: view.position, forward: [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)], fov: 65 });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  say(`Makin · ${world.surfaces.length} surfaces · ${world.surfaces.reduce((n, s) => n + s.triangleCount, 0)} triangles · ${ents.entityCount} entities · ${brushes.length} brush models · ${placed.length} WaW bodies`);
  window.__t4preview = { session, world, entities: ents, actors, placed, setView: (position, yawDeg, pitchDeg = 0) => { view = { position, yaw: yawDeg, pitch: pitchDeg }; }, origin, yaw, ready: true };
} catch (error) {
  console.error(error); say('Makin preview failed: ' + error.message);
  window.__t4preview = { error: error.message };
}
