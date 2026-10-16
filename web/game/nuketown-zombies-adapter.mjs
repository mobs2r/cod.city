import {createAsylumAdapter} from './asylum-adapter.mjs';
// Reuses the existing cross-map Zombies plumbing; no World at War data loads.
export const createNuketownZombiesAdapter=options=>createAsylumAdapter({...options,remix:'nuketown'});
