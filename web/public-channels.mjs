import { cityWordmark } from './brand.mjs';
import { REQUIRED_TITLES } from './access-policy.mjs';
import { SOURCES } from './model.mjs';

// Player-facing names for the five discs the access policy already requires.
// Disc IDs match web/model.mjs. These are not download links.
const DISC_IDS = Object.freeze({
  cod3: 'RCDE52',
  cod4: 'RJAE52',
  waw: 'RVYE52',
  'black-ops': 'SC7E52',
  mw3: 'SM8E52',
});
const DISC_NAMES = Object.freeze({
  cod3: 'CoD 3',
  cod4: 'cod4: Modern Warfare — Reflex',
  waw: 'World at War',
  'black-ops': 'Black Ops',
  mw3: 'Modern Warfare 3',
});

export const REQUIRED_DISCS = Object.freeze(REQUIRED_TITLES.map(id => {
  const discId = DISC_IDS[id];
  const source = SOURCES.find(entry => entry.discId === discId);
  return Object.freeze({ id, discId, title: DISC_NAMES[id] ?? source?.title ?? id });
}));

export const OPEN_SOURCE_LICENSES = Object.freeze([
  Object.freeze({ name: 'three.js', license: 'MIT', path: 'web/vendor/three/LICENSE', note: 'Browser rendering library.' }),
  Object.freeze({ name: 'KisakBlack movement adaptation', license: 'GPL-3.0-only', path: 'web/vendor/kisakblack/LICENSE', note: 'Source-level movement mechanics adapted in web/game/cod-mechanics.mjs. Not a game client and not retail assets.' }),
  Object.freeze({ name: 'Mesh2Motion emote clips', license: 'CC0-1.0', path: 'web/motion/LICENSE-Mesh2Motion.txt', note: 'Operator emote animation data.' }),
  Object.freeze({ name: 'Quaternius emote clips', license: 'CC0-1.0', path: 'web/motion/LICENSE-Quaternius.txt', note: 'Extra operator emotes. Animations by Quaternius.' }),
  Object.freeze({ name: 'KayKit emote clips', license: 'CC0-1.0', path: 'web/motion/LICENSE-KayKit.txt', note: 'Extra operator emotes. KayKit Character Animations by Kay Lousberg.' }),
  Object.freeze({ name: 'CMU Graphics Lab Motion Capture Database', license: 'CMU-mocap', path: 'web/motion/CMU-ACKNOWLEDGEMENT.txt', note: 'The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.' }),
  Object.freeze({ name: 'The 100STYLE Dataset - Ian Mason (CC-BY 4.0), modified', license: 'CC-BY-4.0', path: 'web/motion/100style/LICENSE-100style.txt', note: 'Walking emotes. The 100STYLE Dataset - Ian Mason (CC-BY 4.0), modified.' }),
  Object.freeze({ name: 'Kenney game icons, prompts, crosshairs and graveyard kit', license: 'CC0-1.0', path: 'web/emblem/LICENSE-Kenney.txt', note: 'Emblem icons, controller glyphs, crosshairs and backpack charms. Also web/ui/prompts/LICENSE-Kenney.txt, web/ui/crosshairs/LICENSE-Kenney.txt and web/cosmetics/halloween/LICENSE-Kenney.txt.' }),
  Object.freeze({ name: 'Kenney UI and game audio', license: 'CC0-1.0', path: 'web/audio/kenney/LICENSE-Kenney.txt', note: 'Menu clicks, placeholder effects, announcer, jingles, and prototype footsteps by Kenney (kenney.nl).' }),
  Object.freeze({ name: 'OpenGameArt gun and reload placeholders', license: 'CC0-1.0', path: 'web/audio/cc0-guns/LICENSE-OpenGameArt.txt', note: 'Placeholder weapon shots and reloads when a disc bank has no alias. Native disc audio still wins.' }),
  Object.freeze({ name: 'Still North Media weapon impacts', license: 'CC0-1.0', path: 'web/audio/cc0-impacts/LICENSE-OpenGameArt.txt', note: 'Placeholder melee, knife and bullet impacts when a disc bank has no alias. Still North Media (Ben Jaszczak, Brian Nelson) via OpenGameArt, CC0. Native disc audio still wins.' }),
  Object.freeze({ name: 'ambientCG, cgbookcase and Poly Haven finishes', license: 'CC0-1.0', path: 'web/finishes/LICENSE-ambientCG.txt', note: 'Weapon finish maps, including Metal041B, PaintedMetal004, PaintedMetal013, Fabric066, Leather026, Leather030 and Paint004. Graffiti tags: web/emblem/graffiti/LICENSE-ambientCG.txt. Also web/finishes/LICENSE-cgbookcase.txt and web/finishes/LICENSE-PolyHaven.txt.' }),
  Object.freeze({ name: 'Poly Pizza charms', license: 'CC0-1.0', path: 'web/cosmetics/halloween/LICENSE-PolyPizza.txt', note: 'Backpack charms credited per model URL.' }),
  Object.freeze({ name: 'KayKit Halloween Bits and Skeletons', license: 'CC0-1.0', path: 'web/cosmetics/halloween/LICENSE-KayKit.txt', note: 'Pumpkin, candle, bone and skull charms. KayKit, kaylousberg.com.' }),
  Object.freeze({ name: 'Teh_Bucket hats', license: 'CC0-1.0', path: 'web/cosmetics/heads/LICENSE-TehBucket.txt', note: 'Rare head cosmetics, including cloche, construction helmet, graduation cap, snapback and top hat. Pumpkin basket charm: web/cosmetics/halloween/LICENSE-TehBucket.txt.' }),
  Object.freeze({ name: 'Quaternius hair', license: 'CC0-1.0', path: 'web/cosmetics/heads/LICENSE-Quaternius.txt', note: 'Head cosmetics. Neutral grey, tinted in CUSTOMiZE.' }),
  Object.freeze({ name: 'KayKit Adventurers', license: 'CC0-1.0', path: 'web/cosmetics/kaykit/LICENSE-KayKit.txt', note: 'Optional character skins and backpack charms. The default player stays the CIA operative.' }),
  Object.freeze({ name: 'Kenney emote bubbles and particles', license: 'CC0-1.0', path: 'web/ui/emotes/LICENSE-Kenney.txt', note: 'Speech bubbles and muzzle, smoke, spark and dust sprites. Also web/fx/particles/LICENSE-Kenney.txt.' }),
]);

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export function publicChannelMarkup(id) {
  const back = '<div class="tap-in-actions"><button id="channel-back" class="city-button" data-sfx="back">Back</button></div>';
  if (id === 'info') {
    return `<article class="public-channel"><p class="public-brand">${cityWordmark()}</p><h1>iNFO</h1>
      <p>cod.city is a browser-based, fan-made, golden-age FPS. It is not published by the makers of those games, and it does not ship their discs.</p>
      <p>iNFO and LiCENSES are the only channels open without a verified sign-in. Multiplayer, Zombies, Survival, Campaign, DiRECTOR, and Customize stay locked until the five required discs are verified on the signed-in account, or a cod.city developer grant is active.</p>
      <p>Loading a disc in this browser does not unlock a channel and does not publish its models.</p>
      ${back}</article>`;
  }
  if (id === 'licenses') {
    const discs = REQUIRED_DISCS.map(disc => `<li><strong>${escape(disc.title)}</strong> <span>Wii disc ${escape(disc.discId)}</span></li>`).join('');
    const licenses = OPEN_SOURCE_LICENSES.map(entry => `<li><strong>${escape(entry.name)}</strong> <span>${escape(entry.license)}</span><p>${escape(entry.note)} File: ${escape(entry.path)}</p></li>`).join('');
    return `<article class="public-channel"><p class="public-brand">${cityWordmark()}</p><h1>LiCENSES</h1>
      <h2>Required discs</h2>
      <p>These five discs are required before any other channel opens. cod.city does not distribute them.</p>
      <ul>${discs}</ul>
      <h2>Open-source licenses</h2>
      <ul class="license-list">${licenses}</ul>
      ${back}</article>`;
  }
  return '';
}
