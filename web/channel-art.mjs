import { cityWordmark } from './brand.mjs';
// Reuse shipped scenery rather than requesting nonexistent director/customize files.
const backgrounds = { multiplayer: 'nuketown', zombies: 'kino', survival: 'underground', coop: 'campaign', director: 'nuketown', customize: 'campaign' };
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
