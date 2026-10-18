import { MAX_RANK } from './profile.mjs';
// A single career, ordered by the original release (Reflex belongs to CoD4).
// Native artwork is resolved only from the player's mounted catalog. Missing
// art is explicitly labelled; it must not be replaced with another game's badge.
export const PRESTIGE_ERAS = Object.freeze([
  { id: 'cod3', title: 'CoD 3', year: 2006, source: 'RCDE52', prestiges: 0 },
  { id: 'cod4', title: 'CoD4: Modern Warfare', year: 2007, source: 'RJAE52', prestiges: 10 },
  { id: 'waw', title: 'World at War', year: 2008, source: 'RVYE52', prestiges: 10 },
  { id: 'mw2', title: 'Modern Warfare 2', year: 2009, source: 'MW2', prestiges: 10 },
  { id: 'bo', title: 'Black Ops', year: 2010, source: 'SC7E52', prestiges: 15 },
  { id: 'mw3', title: 'Modern Warfare 3', year: 2011, source: 'SM8E52', prestiges: 20 },
  { id: 'bo2', title: 'Black Ops II', year: 2012, source: 'BO2', prestiges: 10 },
  { id: 'ghosts', title: 'Ghosts', year: 2013, source: 'GHOSTS', prestiges: 10 },
].map(Object.freeze));
export function prestigeStage(prestige = 0) {
  let remaining = Math.max(0, Number.isSafeInteger(prestige) ? prestige : 0);
  for (const era of PRESTIGE_ERAS) {
    if (remaining <= era.prestiges) return { ...era, icon: remaining, label: era.title + (remaining ? ` · Prestige ${remaining}` : ' · Rank insignia') };
    remaining -= era.prestiges + 1;
  }
  return { id: 'legacy-master', title: 'Legacy Master', icon: remaining, label: 'Legacy Master · Additional eras awaiting asset support' };
}
export function prestigeArtwork(images, prestige, rank = 1) {
  const stage = prestigeStage(prestige), eligible = (images ?? []).filter(i => i.source?.toUpperCase() === stage.source && /^\/api\/customization\/files\/[a-z0-9_-]+$/i.test(i.route));
  const image = stage.icon ? eligible.find(i => new RegExp(`^(?:rank_)?prestige_${stage.icon}$`, 'i').test(i.name)) : eligible.filter(i => /^rank_(?!prestige)/i.test(i.name)).sort((a,b) => a.name.localeCompare(b.name, undefined, { numeric: true }))[Math.max(0, Math.min(MAX_RANK - 1, rank - 1))];
  return { ...stage, route: image?.route ?? null };
}
