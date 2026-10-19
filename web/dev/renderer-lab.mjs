import * as THREE from '../vendor/three/three.module.js';
import { loadNativeMpSession } from '../runtime/native-mp-session.mjs';
import { createKinoRenderer } from '../game/kino-renderer.mjs';
import { placeNativeSkybox, placeNativeStaticModels, placeNativeDecorations } from '../game/native-scene-props.mjs';
import { createMapSnow, snowProfile } from '../game/map-snow.mjs';

const status = document.querySelector('#status'), canvas = document.querySelector('canvas'), load = document.querySelector('#load');
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
let session = null, renderer = null, snow = null, frame = 0, previous = 0, origin = [0, 0, 60], yaw = 0, samples = [], map = '', nextReport = 0;
let shaderError = '';
let spawns = [], spawnIndex = 0;
let vehicles = [], vehicleIndex = 0;
document.querySelector('#vehicle').onclick = () => {
  const at = vehicles[vehicleIndex++ % vehicles.length]; if (!at) return;
  origin = [at[0] + 180, at[1] - 180, at[2] + 80]; yaw = Math.PI * .75;
  samples = []; previous = 0;
};
function selectSpawn(index) {
  const spawn = spawns[index]; if (!spawn) return;
  spawnIndex = index; origin = spawn.origin.slice(); origin[2] += 60; yaw = (spawn.angles?.[1] ?? 0) * Math.PI / 180;
  samples = []; previous = 0;
}
document.querySelector('#spawn').onclick = () => selectSpawn((spawnIndex + 1) % spawns.length);
const error = console.error.bind(console);
console.error = (...args) => { if (args.some(arg => /Shader Error|VALIDATE_STATUS|shader.*compile/i.test(String(arg)))) shaderError = args.map(String).join(' ').slice(0, 800); error(...args); };

document.querySelector('#left').onclick = () => { yaw += Math.PI / 4; };
document.querySelector('#right').onclick = () => { yaw -= Math.PI / 4; };
document.querySelector('#move').onclick = () => {
  if (!session) return;
  const next = [origin[0] + Math.cos(yaw) * 90, origin[1] + Math.sin(yaw) * 90, origin[2]];
  const hit = session.trace({ start: origin, end: next, mask: 1, mins: [-15, -15, -50], maxs: [15, 15, 10] });
  if (!hit.startSolid) origin = origin.map((n, i) => n + (next[i] - n) * Math.max(0, hit.fraction - .02));
};
function render(now) {
  const ms = previous ? now - previous : 0; previous = now;
  snow?.step(ms / 1000, origin);
  renderer.render({ position: origin, forward: [Math.cos(yaw), Math.sin(yaw), -.1], fov: 80, hideViewmodel: true });
  if (ms > 0 && ms < 250) { samples.push(ms); if (samples.length > 240) samples.shift(); }
  if (now >= nextReport) {
    nextReport = now + 500;
    const sorted = samples.slice().sort((a, b) => a - b), p = renderer.stats.performance;
    const average = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
    status.textContent = `${map} · ${renderer.stats.atmosphere}\n${canvas.clientWidth} × ${canvas.clientHeight} · render ratio ${p.pixelRatio.toFixed(3)}\nFPS ${average ? (1000 / average).toFixed(1) : 'warming'} · p95 ${(sorted[Math.floor(sorted.length * .95)] ?? 0).toFixed(1)} ms\nDraw calls ${p.drawCalls ?? 0} · triangles ${p.submittedTriangles ?? 0}\nProps ${renderer.stats.staticModelPlacements ?? 0} static + ${renderer.stats.decorations ?? 0} scripted · missing ${renderer.stats.pendingDecorations ?? 0}\nCPU submit ${(p.renderCpuMs ?? 0).toFixed(2)} ms · snow traces ${snow?.stats.traces ?? 0}/${snow?.stats.traceBudget ?? 0}\n${shaderError || 'No shader errors observed'}`;
  }
  frame = requestAnimationFrame(render);
}
load.onclick = async () => {
  if (!local) { status.textContent = 'Renderer lab is local-only.'; return; }
  load.disabled = true; cancelAnimationFrame(frame); snow?.dispose(); renderer?.dispose(); session?.dispose();
  document.querySelector('#spawn').disabled = true; spawns = [];
  document.querySelector('#vehicle').disabled = true; vehicles = []; vehicleIndex = 0;
  snow = renderer = session = null; samples = []; previous = nextReport = 0; shaderError = '';
  try {
    map = document.querySelector('#map').value;
    status.textContent = 'Verifying native map inputs…';
    const response = await fetch('/api/native-mp'); if (!response.ok) throw Error('Verified native multiplayer data is unavailable.');
    session = await loadNativeMpSession(await response.json(), map, { onProgress: p => { status.textContent = `Loading ${map}: ${p.stage}`; } });
    const [world, entities] = await Promise.all([session.loadWorld(), session.loadEntities()]);
    renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn });
    await placeNativeSkybox({ renderer, session, worldspawn: entities.worldspawn });
    await placeNativeStaticModels({ renderer, session, world });
    const decorations = await placeNativeDecorations({ renderer, session, entities: entities.entities });
    vehicles = entities.entities.filter(e => e.classname === 'script_model' && e.destructibledef && /veh/.test(e.model ?? '')).map(e => String(e.origin).trim().split(/\s+/).map(Number)).filter(v => v.length === 3 && v.every(Number.isFinite));
    document.querySelector('#vehicle').disabled = vehicles.length === 0;
    renderer.stats.pendingDecorations = decorations.missing.length;
    if (decorations.missing.length) console.warn('Native scripted props unavailable:', decorations.missing.join(', '));
    const start = entities.spawns.tdm.start[0]?.[0] ?? entities.spawns.tdm.respawn[0] ?? entities.spawns.ffa.respawn[0]; if (!start) throw Error('Native player spawn is missing.');
    spawns = [start, ...entities.spawns.ffa.respawn.filter(s => s !== start)]; selectSpawn(0);
    document.querySelector('#spawn').disabled = false;
    if (['mp_array', 'mp_mountain'].includes(map)) snow = createMapSnow({ THREE, scene: renderer.scene, trace: q => session.trace(q), ceiling: renderer.stats.bounds.maxs[2], ...snowProfile(map) });
    frame = requestAnimationFrame(render);
  } catch (e) { status.textContent = 'Renderer check failed: ' + e.message; console.error(e); }
  finally { load.disabled = false; }
};
if (!local) { load.disabled = true; status.textContent = 'Renderer lab is local-only.'; }
