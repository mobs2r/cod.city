import { cityWordmark } from './brand.mjs';
import { HALLOWEEN_MARK } from './cosmetics/halloween/catalog.mjs';
// Flip this off after the season. The pumpkin mark is the only home-screen change.
export const HALLOWEEN_HOME = true;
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

function previewArt(mode, available) {
  const artwork = channelArtwork(mode, available);
  if (mode !== 'customize') return '<div class="tap-in-art">' + artwork + '</div>';
  return '<div class="tap-in-art customize-tile-art">' + artwork +
    '<canvas id="customize-tile-preview" aria-label="Your operator in a favorite map"></canvas>' +
    '<p id="customize-tile-caption" class="customize-tile-caption" role="status"></p></div>';
}

export function channelPreview(mode, available) {
  if (!CHANNEL_TITLES[mode]) throw new Error('Unknown channel preview.');
  const mark = HALLOWEEN_HOME ? `<img class="channel-halloween" src="${HALLOWEEN_MARK.route}" alt="" draggable="false" decoding="async"/>` : '';
  return '<div class="tap-in-screen' + (HALLOWEEN_HOME ? ' is-halloween' : '') + '">' + mark +
    '<span class="tap-in-tab">' + cityWordmark() + '</span>' +
    '<button class="tap-arrow previous" data-channel-step="-1" aria-label="Previous channel">‹</button>' +
    previewArt(mode, available) +
    '<button class="tap-arrow next" data-channel-step="1" aria-label="Next channel">›</button>' +
    '</div><div class="tap-in-actions"><button id="channel-back" class="city-button" data-sfx="back">Back</button>' +
    '<button id="channel-start" class="city-button primary">Start</button></div>';
}
