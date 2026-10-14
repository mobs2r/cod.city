// Zombies channel maps and the adapter that runs each one. Kino der Toten is the
// Black Ops Wii map; Asylum is the World at War Wii multiplayer map mp_asylum
// (Verrückt's base) with the Kino zombie rules, a labelled single-player preview.
export const ZOMBIES_MAPS = Object.freeze([
  Object.freeze({ id: 'SC7E52:zombie_theater', mapId: 'zombie_theater', source: 'SC7E52', name: 'Kino der Toten' }),
  Object.freeze({ id: 'RVYE52:zm_asylum', mapId: 'zm_asylum', source: 'RVYE52', name: 'Asylum' }),
]);

// factories: { kino: () => adapter, asylum: () => adapter }. Unknown maps fall back to Kino,
// whose initialize() rejects any map it does not run.
export function zombiesAdapterFor(map, factories) {
  return map?.mapId === 'zm_asylum' && map?.source === 'RVYE52' ? factories.asylum() : factories.kino();
}
