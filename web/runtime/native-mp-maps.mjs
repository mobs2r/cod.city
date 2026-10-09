// Multiplayer maps loaded through the multiplayer REL's own DB lifecycle
// (native-database-core.mjs + the generated multiplayer profile). Route ids
// match server.mjs sliceFiles. Order is the rotation order for bring-up.
export const MP_SHARED_ZONES = Object.freeze([
  { id: 'code-post-gfx-mp', file: 'code_post_gfx_mp.ff' },
  { id: 'common-mp', file: 'common_mp.ff' },
]);
export const MP_MAPS = Object.freeze([
  { map: 'mp_nuked', slug: 'nuketown', title: 'Nuketown', disc: 'SC7E52' },
  { map: 'mp_firingrange', slug: 'firingrange', title: 'Firing Range', disc: 'SC7E52' },
  { map: 'mp_mountain', slug: 'summit', title: 'Summit', disc: 'SC7E52' },
  { map: 'mp_array', slug: 'array', title: 'Array', disc: 'SC7E52' },
  { map: 'mp_cosmodrome', slug: 'launch', title: 'Launch', disc: 'SC7E52' },
]);
// The original zone order the multiplayer REL loads a map with.
export function mpZoneChain(entry) {
  return [
    ...MP_SHARED_ZONES,
    { id: `${entry.slug}-loose`, file: `${entry.map}_loose.ff` },
    { id: 'common-level-temp-mp', file: 'common_level_temp_mp.ff' },
    { id: `${entry.slug}-load`, file: `${entry.map}_load.ff` },
    { id: `${entry.slug}-zone`, file: `${entry.map}.ff` },
  ];
}
export const mpMap = name => MP_MAPS.find(m => m.map === name || m.slug === name) ?? null;
