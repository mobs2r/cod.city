// Slice route ids for the World at War multiplayer (T4 MP) files: shared by the server's
// route table and tools/verify-native-t4mp.mjs, so the manifest and the routes agree.
export const t4mpZoneId = name => `waw-mp-${name.replace(/_/g, '-')}`;
export const t4mpStreamId = (map, file) => `waw-mp-${map.replace(/_/g, '-')}-${file.replace(/\.sgm$/i, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
