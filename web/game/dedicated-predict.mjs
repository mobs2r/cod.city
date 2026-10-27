// Local copy of the dedicated movement step. It uses the same Pmove defaults,
// the same 60 Hz slice, the same weapon scale and the same clipped world as
// the server. The browser still does not decide hits or scores.

import { createKinoPmove } from './kino-pmove.mjs';
import { weaponMoveScale } from './weapon-speed.mjs';
import { createEntityCollision } from './kino-entity-collision.mjs';
import { ladderVolumesFromSession, withLadderVolumes } from './map-ladders.mjs';
import { brushAxis } from '../../runtime/dedicated/brush-bounds.mjs';
import { createNativeMovement } from '../runtime/native-movement.mjs';
import { verifiedNativeBytes } from '../runtime/native-kino-session.mjs';

async function importFactory(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); }
}

export async function startDedicatedMovement({ zombies, manifest, session, world, entities = [], mapId, brushEntities = [], origin, motion, speedScale }) {
  if (!manifest?.movement?.module || !manifest.movement.wasm) throw new Error('Dedicated movement subset is not in the manifest.');
  if (!origin || origin.length !== 3 || !origin.every(Number.isFinite)) throw new Error('Dedicated prediction needs the server spawn.');
  const moduleBytes = await verifiedNativeBytes(manifest.movement.module);
  const wasmBinary = await verifiedNativeBytes(manifest.movement.wasm);
  const relBytes = zombies ? session.executables?.rel : await verifiedNativeBytes(manifest.movement.rel);
  const dol = session.executables?.dol;
  if (!dol || !relBytes) throw new Error('Dedicated prediction needs the movement executable.');
  const factory = await importFactory(moduleBytes);
  const runtime = await factory({ wasmBinary, locateFile: () => manifest.movement.wasm.route });
  const nativeMovement = createNativeMovement(runtime, dol, relBytes);
  const clip = createEntityCollision({
    traceWorld: request => session.trace(request),
    traceModel: request => session.traceModel(request),
    brushModels: world?.brushModels ?? [],
    anglesToAxis: brushAxis,
  });
  for (const brush of brushEntities) {
    if (!Number.isInteger(brush.model) || brush.model <= 0) continue;
    clip.add('brush:' + brush.model, { model: brush.model, origin: brush.origin, angles: brush.angles ?? [0, 0, 0] });
  }
  const ladders = ladderVolumesFromSession({
    map: mapId, entities, staticModels: world?.staticModels ?? [], brushModels: world?.brushModels ?? [], database: session.database ?? null,
  });
  const pmove = createKinoPmove({
    trace: withLadderVolumes(request => clip.trace(request), ladders.volumes),
    accelerate: input => nativeMovement.accelerate(input),
    clipVelocity: (velocity, normal) => nativeMovement.clipVelocity(velocity, normal),
    spawn: { origin: origin.slice(), angles: [0, 0, 0] },
    weaponSpeedScale: ads => (speedScale ? speedScale(!!ads) : weaponMoveScale(null, ads)),
  });
  if (motion) pmove.restore(motion);
  else pmove.restore({ origin, velocity: [0, 0, 0], stance: 'stand', groundEntity: true });
  return {
    getState: () => pmove.getState(),
    step: (command, dt) => pmove.step(command, dt),
    restore: state => pmove.restore(state.motion ?? state),
    dispose() { nativeMovement.dispose(); },
  };
}
