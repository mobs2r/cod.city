import {NUKETOWN_ZOMBIES} from './nuketown-zombies.mjs';
// Kino is the original Wii map; Nuketown is a clearly labelled custom remix.
export const ZOMBIES_MAPS = Object.freeze([
  Object.freeze({ id: 'SC7E52:zombie_theater', mapId: 'zombie_theater', source: 'SC7E52', name: 'Kino der Toten' }),
  NUKETOWN_ZOMBIES,
]);

// factories: { kino: () => adapter, nuketown: () => adapter }. Unknown maps fall back to Kino,
// whose initialize() rejects any map it does not run.
export function zombiesAdapterFor(map, factories) {
  return map?.mapId === 'zm_nuketown' && map?.source === 'SC7E52' ? factories.nuketown() : factories.kino();
}
