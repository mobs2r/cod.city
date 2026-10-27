// Pure combat-feel decisions. Camera kick and viewmodel pitch live here as
// render offsets. They are never written back onto yaw, pitch, or the shot cone.

// Metal, wood, glass and hard ground use the OpenGameArt impact clips.
// Dirt and carpet have no bullet impact in that set, so they stay on the
// Kenney footstep recordings.
export const IMPACT_CLIPS = Object.freeze({
  metal: Object.freeze(['metal_clang_heavy_1', 'metal_clang_heavy_2', 'metal_clang_heavy_3', 'metal_clang_bright', 'metal_clang_mid', 'metal_knock']),
  wood: Object.freeze(['wood_clack_1', 'wood_clack_2', 'chop_metal_on_wood_1', 'chop_metal_on_wood_2', 'melee_heavy_on_wood']),
  glass: Object.freeze(['metal_clang_bright', 'metal_clang_mid', 'metal_knock']),
  concrete: Object.freeze(['metal_knock']),
  dirt: Object.freeze(['foot-grass-a', 'foot-grass-b']),
  soft: Object.freeze(['foot-carpet-a', 'foot-carpet-b']),
});

export const FOOT_CLIPS = Object.freeze({
  metal: Object.freeze(['foot-concrete-a', 'foot-concrete-b']),
  wood: Object.freeze(['foot-wood-a', 'foot-wood-b']),
  glass: Object.freeze(['foot-concrete-a', 'foot-concrete-b']),
  dirt: Object.freeze(['foot-grass-a', 'foot-grass-b']),
  soft: Object.freeze(['foot-carpet-a', 'foot-carpet-b']),
  concrete: Object.freeze(['foot-concrete-a', 'foot-concrete-b']),
  ladder: Object.freeze(['shot']),
});

export const GROUND_MASK = 0x2810011;

const SPARK = Object.freeze(['spark_01', 'spark_04', 'spark_05', 'spark_02']);
const CHIP = Object.freeze(['dirt_02', 'dirt_03', 'dirt_01']);
const DUST = Object.freeze(['dirt_01', 'dirt_03', 'smoke_07']);

export function impactStyle(hit = {}) {
  if (hit.actor) return null;
  const kind = typeof hit.surface === 'string' ? hit.surface : (hit.surface?.kind ?? '');
  const name = `${hit.material || ''} ${hit.surface?.name || ''} ${kind}`.toLowerCase();
  if (kind === 'flesh' || /\bflesh\b|\bskin\b/.test(name)) return null;
  if (/sheet-metal|paintedmetal|\bmetal\b|sheetmetal|\btin\b|grate|chain/.test(name)) {
    return { sound: 'metal', particle: 'spark', frames: SPARK, decal: 'scorch_01', tint: 0xffe1a4, decalTint: 0x2c3034, gravity: 30, count: 6, additive: true };
  }
  if (/wood|bark|plank|timber/.test(name)) {
    return { sound: 'wood', particle: 'chip', frames: CHIP, decal: 'scorch_01', tint: 0xc4894a, decalTint: 0x4a3424, gravity: 520, count: 5, additive: false };
  }
  if (/glass/.test(name)) {
    return { sound: 'glass', particle: 'spark', frames: SPARK, decal: 'scorch_01', tint: 0xd8fbff, decalTint: 0xd5eef2, gravity: 180, count: 6, additive: true };
  }
  if (/carpet|cloth|fabric/.test(name)) {
    return { sound: 'soft', particle: 'dust', frames: DUST, decal: null, tint: 0xb7aea4, decalTint: 0x000000, gravity: 260, count: 3, additive: false };
  }
  if (/grass|foliage|dirt|sand|mud|snow|gravel/.test(name)) {
    return { sound: 'dirt', particle: 'dust', frames: DUST, decal: null, tint: 0xcbb892, decalTint: 0x000000, gravity: 340, count: 5, additive: false };
  }
  return { sound: 'concrete', particle: 'dust', frames: DUST, decal: 'scorch_01', tint: 0xd2cdc4, decalTint: 0x1c1916, gravity: 400, count: 4, additive: false };
}

export function ejectsShell(weapon = '') {
  return !/ray_gun|thundergun|crossbow|knife|melee/.test(String(weapon).toLowerCase());
}

export function kickImpulse(weapon = '') {
  const id = String(weapon).toLowerCase();
  if (/ray_gun|thundergun/.test(id)) return { view: 0.018, cam: 0.0035 };
  if (/ithaca|spas|hs10|rottweil|olympia|shotgun|stakeout|masterkey/.test(id)) return { view: 0.068, cam: 0.009 };
  if (/l96|dragunov|barrett|intervention|m40|dsr|ballista/.test(id)) return { view: 0.052, cam: 0.0075 };
  return { view: 0.032, cam: 0.005 };
}

export function addKick(state = {}, impulse = {}) {
  return {
    view: Math.min(0.09, (state.view || 0) + (impulse.view || 0)),
    cam: Math.min(0.014, (state.cam || 0) + (impulse.cam || 0)),
  };
}

export function stepKick(state = {}, dt = 0) {
  const t = Number.isFinite(dt) && dt > 0 ? dt : 0;
  return { view: (state.view || 0) * Math.exp(-t * 14), cam: (state.cam || 0) * Math.exp(-t * 20) };
}

export function tracerSegment(shot, { fallbackStart = null, fallbackDir = null, range = 1400 } = {}) {
  const origin = shot?.origin?.length >= 3 ? shot.origin : fallbackStart;
  const dir = shot?.dir?.length >= 3 ? shot.dir : fallbackDir;
  const hits = Array.isArray(shot?.hits) ? shot.hits.filter(hit => hit?.point?.length >= 3 && !hit.cosmetic) : [];
  if (!origin || (!dir && !hits.length)) return null;
  const end = hits.length ? hits[hits.length - 1].point : [origin[0] + dir[0] * range, origin[1] + dir[1] * range, origin[2] + dir[2] * range];
  const start = dir ? [origin[0] + dir[0] * 32, origin[1] + dir[1] * 32, origin[2] + dir[2] * 32] : origin.slice(0, 3);
  const weapon = String(shot?.weapon || '');
  const color = /ray_gun/.test(weapon) ? (/upgraded/.test(weapon) ? 0xff6644 : 0x84ff66) : 0xffe3b0;
  return { start, end, color };
}

export function tailMix(distance, local) {
  const far = local ? 0 : Math.max(0, Math.min(1, (Number(distance) || 0) / 2200));
  return {
    dry: local ? 0.03 : 0.05 + far * 0.1,
    lowpass: Math.round(15000 - far * 12500),
    wet: local ? 0.035 : 0.07 + far * 0.38,
    delay: 0.026 + far * 0.07,
  };
}

export function groundSurface(trace, position) {
  if (typeof trace !== 'function' || !position || position.length < 3) return null;
  try {
    const hit = trace({
      start: [position[0], position[1], position[2] + 8],
      end: [position[0], position[1], position[2] - 72],
      mask: GROUND_MASK,
      skipActors: true,
    });
    if (!hit || hit.startSolid || !(hit.fraction < 1)) return null;
    return impactStyle(hit)?.sound ?? 'concrete';
  } catch {
    return null;
  }
}

const rightOf = forward => {
  const x = forward[1];
  const y = -forward[0];
  const len = Math.hypot(x, y) || 1;
  return [x / len, y / len, 0];
};

export function shellSpawn(basis, random = Math.random) {
  const forward = basis?.forward;
  const position = basis?.position;
  if (!forward || !position) return null;
  const right = rightOf(forward);
  const origin = [
    position[0] + forward[0] * 28 + right[0] * 9,
    position[1] + forward[1] * 28 + right[1] * 9,
    position[2] + forward[2] * 28 - 6,
  ];
  const speed = 70 + random() * 50;
  const velocity = [
    right[0] * speed + forward[0] * 25,
    right[1] * speed + forward[1] * 25,
    80 + random() * 40,
  ];
  return { origin, velocity, spin: (random() - 0.5) * 18 };
}
