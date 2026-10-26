import { cityWordmark } from './brand.mjs';
// Reuse shipped scenery rather than requesting nonexistent director/customize files.
// iNFO and LiCENSES are public and must not request Wii-disc channel art.
const backgrounds = { multiplayer: 'nuketown', zombies: 'kino', survival: 'underground', coop: 'campaign', director: 'nuketown', customize: 'campaign' };
const PUBLIC_TITLES = Object.freeze({ info: 'iNFO', licenses: 'LiCENSES' });
export const CHANNEL_TITLES = Object.freeze({ multiplayer: 'MULTiPLAYER', zombies: 'ZOMBiES', survival: 'SURViVAL', coop: 'CAMPAiGN', director: 'DiRECTOR', customize: 'CUSTOMiZE' });
export function channelArtwork(mode, available = new Set()) {
  if (PUBLIC_TITLES[mode]) {
    return `<span class="original-channel-art" data-art-mode="${mode}" aria-hidden="true"><span class="channel-placeholder"></span><span class="channel-title">${PUBLIC_TITLES[mode]}</span></span>`;
  }
  const background = backgrounds[mode];
  if (!background) throw new Error('Unknown channel artwork.');
  return `<span class="original-channel-art" data-art-mode="${mode}" aria-hidden="true">` +
    '<span class="channel-placeholder"></span>' +
    (available.has(background) ? `<img class="channel-scene" src="/api/channel-art/${background}" alt="" draggable="false" decoding="async"/>` : '') +
    `<span class="channel-title">${CHANNEL_TITLES[mode]}</span></span>`;
}

export function channelPreview(mode, available) {
  if (!CHANNEL_TITLES[mode]) throw new Error('Unknown channel preview.');
  return '<div class="tap-in-screen">' +
    '<span class="tap-in-tab">' + cityWordmark() + '</span>' +
    '<button class="tap-arrow previous" data-channel-step="-1" aria-label="Previous channel">‹</button>' +
    '<div class="tap-in-art">' + channelArtwork(mode, available) + '</div>' +
    '<button class="tap-arrow next" data-channel-step="1" aria-label="Next channel">›</button>' +
    '</div><div class="tap-in-actions"><button id="channel-back" class="city-button" data-sfx="back">Back</button>' +
    '<button id="channel-start" class="city-button primary">Start</button></div>';
}
