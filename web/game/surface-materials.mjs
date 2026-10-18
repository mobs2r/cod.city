// Bullet surfaces. Names come from the trace material string (wc/wood_plank,
// sheet_metal, concrete…). Generic "metal" is structure. Sheet metal and thin
// wood are the penetrable set. SURF_NOPENETRATE blocks even those.

// IW surfaceflags.h: do not penetrate this brush.
export const SURF_NOPENETRATE = 0x100;

// Treyarch surface-type order. Used only when a trace already exposes
// surfaceType. Raw surfaceFlags are bitflags, not this index.
export const SURFACE_TYPES = Object.freeze(['none', 'bark', 'brick', 'carpet', 'cloth', 'concrete', 'dirt', 'flesh', 'foliage', 'glass', 'grass', 'gravel', 'ice', 'metal', 'mud', 'paper', 'plaster', 'rock', 'sand', 'snow', 'water', 'wood', 'asphalt', 'ceramic', 'plastic', 'rubber', 'cushion', 'fruit', 'paintedmetal', 'riotshield']);

const SHEET = /sheet.?metal|corrugat|paintedmetal|metal_thin|sheetmetal|\btin\b|tin_|siding|chain.?link|\bgrate\b|fence_metal|metal_sheet/;
const WOOD = /plywood|plank|fence.?wood|(^|[^a-z])wood([^a-z]|$)|wood_|_wood|timber|woodpanel|bark/;
const GLASS = /\bglass\b|windowpane|window_glass/;

function typeName(value) {
  if (typeof value === 'string') return value.toLowerCase();
  if (Number.isInteger(value) && SURFACE_TYPES[value]) return SURFACE_TYPES[value];
  return '';
}

export function classifySurface(hit = {}) {
  if (hit.actor) return { kind: 'flesh', penetrable: false, budget: 0, name: 'flesh' };
  const flags = Number.isFinite(hit.surfaceFlags) ? hit.surfaceFlags >>> 0 : 0;
  if (flags & SURF_NOPENETRATE) return { kind: 'blocked', penetrable: false, budget: 0, name: 'nopenetrate' };
  const named = String(hit.material || hit.surface || hit.surfaceName || '').toLowerCase();
  const typed = typeName(hit.surfaceType);
  const text = `${named} ${typed}`.trim();
  if (!text) return { kind: 'unknown', penetrable: false, budget: 0, name: '' };
  if (SHEET.test(text) || typed === 'paintedmetal') return { kind: 'sheet-metal', penetrable: true, budget: 6, name: named || typed };
  if (WOOD.test(text) || typed === 'wood' || typed === 'bark') return { kind: 'wood', penetrable: true, budget: 12, name: named || typed };
  if (GLASS.test(text) || typed === 'glass') return { kind: 'glass', penetrable: true, budget: 3, name: named || typed };
  return { kind: 'solid', penetrable: false, budget: 0, name: named || typed || 'solid' };
}

const NONE = /thundergun|ray_gun|crossbow|knife|ithaca|spas|hs10|rottweil|olympia|stakeout|shotgun|m1911|cz75|python|asp|makarov/;
const SMG = /ak74u|mp5|mp40|mpl_|pm63|uzi|spectre|ppsh|mp7|p90|skorpion|kiparis/;
const LMG = /hk21|rpd|m60|stoner|mg42|hamr/;
const RIFLE = /ak47|m16|m14|commando|galil|famas|aug|g11|fnfal|scar|l96|dragunov|wa2000|psg1|barrett|intervention/;

// Rifles and LMGs punch thin wood and sheet metal. SMGs punch thin wood only.
// Pistols, shotguns and wonder weapons do not wallbang.
export function penetrationPower(weapon, stats = {}) {
  const id = String(weapon || stats?.id || '').toLowerCase();
  const kind = stats?.kind;
  if (NONE.test(id) || kind === 'pistol' || kind === 'shotgun' || kind === 'ray' || kind === 'thunder' || kind === 'special') return 0;
  if (kind === 'lmg' || LMG.test(id)) return 1.35;
  if (kind === 'smg' || SMG.test(id)) return 0.7;
  if (kind === 'rifle' || kind === 'sniper' || stats?.rifleBullet || stats?.bRifleBullet || RIFLE.test(id)) return 1.15;
  if (Number.isFinite(stats?.penetrateMultiplier) && stats.penetrateMultiplier > 0) return stats.penetrateMultiplier;
  return 0;
}

export function allowsSurface(power, surface) {
  if (!surface?.penetrable || !(power > 0)) return false;
  if (surface.kind === 'sheet-metal') return power >= 1;
  if (surface.kind === 'wood' || surface.kind === 'glass') return power >= 0.5;
  return false;
}
