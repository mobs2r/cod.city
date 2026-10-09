export const PRODUCT = Object.freeze({
  name: 'cod.city',
  label: 'cod.city',
  tagline: 'EVERY ERA · IN YOUR BROWSER',
  focus: 'Faithful browser Zombies with original source assets and reference-tested Black Ops mechanics',
  mechanicsBase: 'KisakBlack',
  catalogScope: 'all-maps-in-supplied-games',
  armoryPolicy: 'all-compatible-imported-weapons-in-every-mode',
  campaignPolicy: 'cooperative-campaign-for-every-supplied-game',
  cooperativePlayerTarget: 8,
});

// Product identity shown to players: "cod.city" with a version number; no
// other franchise name appears in user-facing text.
export const CODCITY_NAME = PRODUCT.name;
export const CODCITY_VERSION = '0.7.0';
export const CODCITY_LABEL = `${CODCITY_NAME} v${CODCITY_VERSION}`;
