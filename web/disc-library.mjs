// The one disc source this page uses (runtime/disk-source.mjs): the SD card picker loads
// into it and the game reads from it, so a disc picked once serves every channel.
import { createDiskSource, DISC_TITLES } from './runtime/disk-source.mjs';

export const discSource = createDiskSource();
export { DISC_TITLES };

// Offline modes a loaded disc can open. Multiplayer is left out on purpose: online play
// still needs an iLL sign-in even when the disc has the files.
export const OFFLINE_MODES = Object.freeze(['zombies', 'survival', 'coop']);
export const offlineModes = status => [...new Set(status.flatMap(disc => disc.modes))].filter(mode => OFFLINE_MODES.includes(mode));

const MODE_NAMES = { zombies: 'Zombies', survival: 'Survival', coop: 'Campaign', multiplayer: 'Multiplayer' };
export const modeNames = modes => modes.map(mode => MODE_NAMES[mode] ?? mode).join(', ');

// Show only files the player actually opened, not a wall of absent donor titles.
export function localFileEntries(status = [], packLoaded = false) {
  const entries = packLoaded ? [{ title: 'Game folder', status: 'Zombies & Survival preview', ready: true }] : [];
  for (const disc of status) {
    const modes = Array.isArray(disc.modes) ? disc.modes : [];
    entries.push({ title: DISC_TITLES[disc.discId]?.title ?? disc.title ?? 'Disc', status: modes.length ? modeNames(modes) : 'Files missing', ready: modes.length > 0 });
  }
  return entries;
}

// One line per picked disc or image for the picker's feedback.
export function describeLoad(result) {
  const name = result.title ?? (result.discId ? 'Unknown disc ' + result.discId : 'Unrecognised file');
  if (result.reason) return name + ': ' + result.reason;
  if (!result.recognised) return name + ': not a disc cod.city supports yet.';
  if (!result.modes.length) return name + ': loaded, but files needed to play are missing. Pick the whole extracted disc folder.';
  return name + ': ready for ' + modeNames(result.modes) + (result.cached ? ' (kept on this device).' : '.');
}
