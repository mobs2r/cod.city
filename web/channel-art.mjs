import { cityWordmark } from './brand.mjs';
// Reuse shipped scenery rather than requesting nonexistent director/customize files.
const backgrounds = { multiplayer: 'nuketown', zombies: 'kino', survival: 'underground', coop: 'campaign', director: 'nuketown', customize: 'campaign' };
// Original vector landmarks remain visible even if private map art is unavailable.
// These are menu symbols, not claims that a map or mode is ready to launch.
const landmarks = Object.freeze({
  multiplayer: '<path d="M14 48 48 23l34 25M23 44v33h50V44M42 77V57h13v20M30 49h5m27 0h5M48 12v7M10 64h8m60 0h8"/>',
  zombies: '<path d="M17 77V30h62v47M12 30h72L48 15ZM29 77V44h38v33M37 44v22m22-22v22M24 36h48M35 23h26"/><path d="m42 70 6-5 6 5v7H42Z"/>',
  survival: '<path d="M15 77V44a33 33 0 0 1 66 0v33M27 77V45a21 21 0 0 1 42 0v32M40 77l5-35m11 35-5-35M12 77h72M17 55h10m42 0h10M20 34l10 5m36 0 10-5"/>',
  coop: '<path d="m10 71 22-39 16 25 13-39 25 53ZM32 32l-5 20 9-5 7 6M61 18l-6 27 9-7 8 7M18 80h60"/><path d="M18 28V12h20l-5 7 5 7H18"/>',
  director: '<path d="m48 12 36 20-36 20-36-20ZM12 47l36 20 36-20M12 62l36 20 36-20M48 52v30M31 22l35 20M65 22 30 42"/>',
  customize: '<path d="M33 39V30a15 15 0 0 1 30 0v9M33 34h30v9c0 12-7 19-15 19s-15-7-15-19ZM23 81v-8c0-8 11-12 17-13m16 0c6 1 17 5 17 13v8M40 73h16M19 26h8m42 0h8"/>',
});
// Existing BO3 map-selection scenery, not the Kino comic or a title poster.
// Source: the fandom wiki page for The Giant (Spanish edition), map-selection image.
export const GIANT_ART = 'https://vignette.wikia.nocookie.net/cod/images/4/4d/The_Giant_Menu_Selection_BO3.png/revision/latest?cb=20181027155736&path-prefix=es';
export const CHANNEL_TITLES = Object.freeze({ multiplayer: 'MULTiPLAYER', zombies: 'ZOMBiES', survival: 'SURViVAL', coop: 'CAMPAiGN', director: 'DiRECTOR', customize: 'CUSTOMiZE' });
export function channelArtwork(mode, available = new Set()) {
  const background = backgrounds[mode];
  if (!background) throw new Error('Unknown channel artwork.');
  return `<span class="original-channel-art" data-art-mode="${mode}" aria-hidden="true">` +
    '<span class="channel-placeholder"></span>' +
    (mode === 'zombies' ? `<img class="channel-scene" src="${GIANT_ART}" crossorigin="anonymous" referrerpolicy="no-referrer" alt="" draggable="false" decoding="async"/>` :
      available.has(background) ? `<img class="channel-scene" src="/api/channel-art/${background}" alt="" draggable="false" decoding="async"/>` : '') +
    `<svg class="channel-map-icon" viewBox="0 0 96 96" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">${landmarks[mode]}</svg>` +
    `<span class="channel-title">${CHANNEL_TITLES[mode]}</span></span>`;
}

export function channelPreview(mode, available) {
  if (!CHANNEL_TITLES[mode]) throw new Error('Unknown channel preview.');
  return '<div class="tap-in-screen">' +
    '<span class="tap-in-tab">' + cityWordmark() + '</span>' +
    '<button class="tap-arrow previous" data-channel-step="-1" aria-label="Previous channel">‹</button>' +
    '<div class="tap-in-art">' + channelArtwork(mode, available) + '</div>' +
    '<button class="tap-arrow next" data-channel-step="1" aria-label="Next channel">›</button>' +
    '</div><div class="tap-in-actions"><button id="channel-back" class="city-button">Back</button>' +
    '<button id="channel-start" class="city-button primary">Start</button></div>';
}
