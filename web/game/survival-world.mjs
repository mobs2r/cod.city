// Survival hooks for the AI module (web/game/ai/survival-ai.mjs, createAI(world),
// mode 'survival'); every member is optional and feature-detected by the AI.
// Until MW3 Underground (IW5) loads, Survival runs on a Black Ops multiplayer
// map stand-in with the multiplayer zones' own Wii models:
//   soldier    -> multiplayer player body + pb_* clips
//   juggernaut -> the armored multiplayer body (stand-in for the MW3 juggernaut)
//   dog        -> german_shepherd + german_shepherd_* clips
//   chopper    -> vehicle_cobra_helicopter_mp_dark (static; no rotor animation yet)
import { selectPlayerClip, DEATHS, createPoseMapper } from './mp-player-anim.mjs';
import {npcAppearance} from './npc-appearance.mjs';

// Interim: the Spetsnaz bodies use Wii skin block mode 1, which the XModel
// decoder does not handle yet (only the mode-4 fast path); the CIA bodies
// (mode 4) stand in until that skin path is ported.
export const INFANTRY_MODELS = Object.freeze({
  soldier: Object.freeze(['c_usa_cia_mp_body_standard']),
  juggernaut: Object.freeze(['c_usa_cia_mp_body_armor']),
  dog: Object.freeze(['german_shepherd']),
  chopper: Object.freeze(['vehicle_cobra_helicopter_mp_dark']),
});
// Per-map fallback chains: each multiplayer map's zones carry their own
// faction bodies (Nuketown/Launch: CIA + Spetsnaz; Firing Range: Cuban;
// Summit/Array: winter CIA + Spetsnaz). The first candidate the loaded map
// both carries and can decode wins; resolveInfantryModels() picks them.
export const SURVIVAL_BODY_CANDIDATES = Object.freeze({
  soldier: Object.freeze(['c_usa_cia_mp_body_standard', 'c_usa_ciawin_mp_body_standard', 'c_cub_tropas_mp_body_standard', 'c_rus_spet_mp_body_standard', 'c_rus_spetwin_mp_body_standard', 'c_cub_rebels_mp_body_standard',
    'c_usa_cia_mp_body_utility', 'c_usa_ciawin_mp_body_utility', 'c_cub_tropas_mp_body_utility']),
  juggernaut: Object.freeze(['c_usa_cia_mp_body_armor', 'c_usa_ciawin_mp_body_armor', 'c_cub_tropas_mp_body_armor', 'c_rus_spet_mp_body_armor', 'c_rus_spetwin_mp_body_armor', 'c_cub_rebels_mp_body_armor',
    'c_usa_cia_mp_body_flak', 'c_usa_ciawin_mp_body_flak', 'c_cub_tropas_mp_body_flak']),
  dog: Object.freeze(['german_shepherd', 'german_shepherd_black']),
  chopper: Object.freeze(['vehicle_cobra_helicopter_mp_dark', 'vehicle_cobra_helicopter_mp_light', 't5_veh_helo_hind_killstreak']),
});
// available(name) -> true when the loaded map carries a decodable model.
// Juggernauts fall back to the soldier body (a plain body beats an invisible one).
export function resolveInfantryModels(available, candidates = SURVIVAL_BODY_CANDIDATES) {
  const pick = list => list.find(name => { try { return !!available(name); } catch { return false; } }) ?? null;
  const out = {};
  for (const kind of Object.keys(candidates)) out[kind] = pick(candidates[kind]);
  if (!out.juggernaut) out.juggernaut = out.soldier;
  return { models: Object.freeze(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.freeze(v ? [v] : [])]))), missing: Object.entries(out).filter(([, v]) => !v).map(([k]) => k) };
}
export const SHOP_CATEGORIES = Object.freeze(['weapon', 'equipment', 'airsupport']);

// Damage-direction indicator: angle of the damage source around the
// crosshair, degrees clockwise from straight ahead (0 front, 90 right).
export function damageIndicatorAngle(playerPos, viewYawDeg, { point = null, direction = null } = {}) {
  let dx, dy;
  if (Array.isArray(point) && point.length >= 2) { dx = point[0] - playerPos[0]; dy = point[1] - playerPos[1]; }
  else if (Array.isArray(direction) && direction.length >= 2) { dx = -direction[0]; dy = -direction[1]; } // direction the damage travels
  else return null;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return null;
  const source = Math.atan2(dy, dx) * 180 / Math.PI;
  return ((viewYawDeg - source) % 360 + 540) % 360 - 180;
}

// Clip choice for an infantry handle's setAnim state.
export function infantryClip(kind, anim, yaw, dogClips = new Set()) {
  const vel = Array.isArray(anim.move) ? anim.move : [0, 0, 0], speed = Math.hypot(vel[0] ?? 0, vel[1] ?? 0);
  if (kind === 'dog') {
    const pick = (...names) => names.find(n => dogClips.has(n)) ?? null;
    if (anim.death) return { clip: [...dogClips].find(n => /death/.test(n)) ?? null, loop: false };
    if (anim.melee) return { clip: pick('german_shepherd_run_attack', 'german_shepherd_attackidle'), loop: true };
    if (anim.pain) return { clip: pick('german_shepherd_run_pain'), loop: false };
    if (speed > 150) return { clip: pick('german_shepherd_run'), loop: true };
    if (speed > 10) return { clip: pick('german_shepherd_walk', 'german_shepherd_run'), loop: true };
    return { clip: pick('german_shepherd_idle'), loop: true };
  }
  const stance = ['crouch', 'prone'].includes(anim.stance) ? anim.stance : 'stand';
  if (anim.death) { const list = DEATHS[speed > 150 && stance === 'stand' ? 'run' : stance]; return { clip: typeof anim.death === 'string' && anim.death.startsWith('pb_') ? anim.death : list[0], loop: false }; }
  return selectPlayerClip({ vel, yaw, stance, sprint: speed > 250, ads: !!anim.aim });
}

// Banner times (ms): wave intro, wave-complete summary, armory unlock.
export const BANNER_MS = Object.freeze({ wave: 3000, summary: 4000, unlock: 3000 });

export function createSurvivalWorld({ actors, motions = {}, economy = null, random = Math.random, onHud = () => {}, effects = null, onGunshot = () => {}, now = () => Date.now(), models: infantryModels = INFANTRY_MODELS, teamModels = null,appearance=null,arsenal=null }) {
  const live = new Map(), locked = new Set(SHOP_CATEGORIES);
  // hud.banner is the banner showing now; banners queue so a wave-complete
  // summary and an armory unlock that arrive together are both readable
  // (summary first, then the unlock).
  const hud = { wave: 0, banner: null, banners: [], countdown: null, summary: null, intermission: null, gameOver: null, unlocked: [] };
  let bannerSince = 0;
  // Advance the queue: each banner shows for its full duration, in order.
  function currentBanner(t = now()) {
    while (hud.banners.length && t - bannerSince >= hud.banners[0].duration) { bannerSince += hud.banners[0].duration; hud.banners.shift(); }
    hud.banner = hud.banners[0] ?? null;
    return hud.banner;
  }
  function enqueue(kind, text, detail = '') {
    const t = now();
    currentBanner(t);
    if (!hud.banners.length) bannerSince = t;
    hud.banners.push({ kind, text, detail, at: t, duration: BANNER_MS[kind] ?? 3000 });
    currentBanner(t);
  }
  const push = () => { hud.unlocked = SHOP_CATEGORIES.filter(c => !locked.has(c)); currentBanner(); onHud({ ...hud, unlocked: hud.unlocked.slice(), banners: hud.banners.slice() }); };
  const dogClips = new Set(motions.dog?.clips.keys() ?? []);
  const infantry = {
    // team / name: multiplayer bots (mp-bot-match.mjs) wear their side's body when teamModels has one.
    async spawn({ kind = 'soldier', classname = '', weapon = '', origin = [0, 0, 0], yaw = 0, team = null, name = '',appearance:look=null,cosmetic=null } = {}) {
      const models = kind === 'soldier' && teamModels?.[team]?.length ? teamModels[team] : infantryModels[kind]; if (!models) throw new Error(`Unknown infantry kind ${kind}.`);
      if (!models.length) throw new Error(`This map carries no decodable ${kind} body.`);
      if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite)) throw new Error('Infantry origin must be three finite numbers.');
      const model = models[Math.floor(random() * models.length)];
      const rawLook=look??appearance?.(),selectedLook=rawLook?npcAppearance(rawLook):null,h = await actors.spawn({ model, origin, yaw,appearance:selectedLook });
      const motion = kind === 'dog' ? motions.dog : kind === 'chopper' ? null : motions.player;
      const entry = { h, kind, motion, map: motion ? createPoseMapper(motion.boneNames, h.skeleton) : null, anim: {}, clip: null, time: 0 };
      live.set(h.id, entry);
      const selectedWeapon=['soldier','juggernaut','friendly'].includes(kind)?(cosmetic?arsenal?.validate(cosmetic):arsenal?.choose(weapon)):null;
      if(selectedWeapon)void arsenal.load(selectedWeapon).then(item=>{if(live.has(h.id)&&!entry.anim.death)h.setWeapon?.(item);else item.dispose();}).catch(error=>console.warn('NPC gun preview unavailable:',error.message));
      const handle = {
        // Every kind is a Black Ops multiplayer model standing in for MW3 Wii assets.
        id: h.id, kind, classname, weapon, model, team,appearance:selectedLook,cosmetic:selectedWeapon, name: String(name ?? '').slice(0, 24), standIn: true,
        setTransform(o, yawDeg) { h.setTransform(o, yawDeg); },
        setAnim(state = {}) { entry.anim = { ...entry.anim, ...state };if(state.death)h.setWeapon?.(null); },
        eye() { return h.boneWorld('j_head') ?? [h.origin[0], h.origin[1], h.origin[2] + (kind === 'dog' ? 20 : 60)]; },
        muzzle() { return h.boneWorld('j_wrist_ri') ?? h.boneWorld('tag_flash') ?? this.eye(); },
        setVisible(v) { h.setVisible(!!v); },
        setRendered(v) { h.setRendered?.(v); },
        remove() { h.remove(); live.delete(h.id); },
      };
      return handle;
    },
    get count() { return live.size; },
  };
  const shop = {
    unlock(category) { if (!SHOP_CATEGORIES.includes(category)) return false; const was = locked.delete(category); if (was) { enqueue('unlock', { weapon: 'Armory unlocked', equipment: 'Equipment armory unlocked', airsupport: 'Air support armory unlocked' }[category]); push(); } return was; },
    isLocked(category) { return locked.has(category); },
  };
  const waves = {
    // Counts may arrive as numbers or as lists of entries.
    show(wave, { squads = 0, specials = 0, bosses = 0 } = {}) {
      const n = v => Array.isArray(v) ? v.length : Number.isFinite(v) ? v : 0;
      // A new wave ends the intermission countdown ("WAVE 6 · 30" carried over).
      hud.wave = wave; hud.intermission = null; hud.summary = null; hud.countdown = null;
      enqueue('wave', `Wave ${wave}`, [[n(squads), 'squads'], [n(specials), 'specials'], [n(bosses), 'bosses']].filter(([c]) => c > 0).map(([c, l]) => `${c} ${l}`).join(' · ')); push();
    },
    countdown(seconds) { hud.countdown = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : null; push(); },
    complete(wave, { kills = 0, headshots = 0, reward = 0 } = {}) { hud.summary = { wave, kills, headshots, reward }; enqueue('summary', `Wave ${wave} complete`, `${kills} kills · ${headshots} headshots · +$${reward}`); push(); },
  };
  function onEvent(event, data = {}) {
    if (event === 'wave_start') { hud.wave = data.wave ?? hud.wave + 1; hud.intermission = null; hud.countdown = null; push(); }
    else if (event === 'wave_end') { push(); }
    else if (event === 'intermission') { hud.intermission = Number.isFinite(data.seconds) ? Math.max(0, data.seconds) : 0; push(); }
    else if (event === 'game_over') { hud.gameOver = { wave: data.wave ?? hud.wave }; push(); }
    else if (event === 'ai_fire') {
      const ok = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
      if (ok(data.start) && ok(data.end)) { effects?.tracer?.(data.start, data.end); onGunshot(data); }
    }
  }
  return {
    infantry, shop, waves, onEvent, hud, currentBanner,
    handleOf: id => live.get(id) ?? null,
    // Animate infantry from their setAnim state each frame.
    render(dt) {
      for (const e of live.values()) {
        if (!e.motion) continue;
        const pick = infantryClip(e.kind, e.anim, e.h.yaw, dogClips); if (!pick.clip) continue;
        if (e.clip !== pick.clip) { e.clip = pick.clip; e.time = 0; }
        e.time += dt; e.h.setPose(e.map(e.motion.sample(pick.clip, e.time, { loop: pick.loop })));
      }
    },
    dispose() { for (const e of live.values()) e.h.remove(); live.clear(); },
  };
}
