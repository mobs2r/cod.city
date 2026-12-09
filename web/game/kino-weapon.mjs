// Kino weapons driven by the original WeaponFullDef values (build/kino-weapons.json,
// read through the retail field table). This is a browser state machine, not
// a port of bg_weapons.cpp: fire cadence, burst counts, pellets, damage
// falloff, clip/stock, shell-by-shell reloads and raise/drop timings use the
// original numbers. The cone does not: hip fire is a tight constant, and
// aiming down sights only tightens it a little.
// Hit traces run original CM_BoxTrace on Kino's clipMap.
import { tracePenetratingShot } from './bullet-penetration.mjs';

// IW-engine MASK_SHOT: solid | glass | water | sky | clipshot | 0x800000 |
// body (CoD2rev surfaceflags.h). The Wii constant is not separately recovered.
export const MASK_SHOT = 0x2802831;
export const SHOT_RANGE = 8192;
// _zombiemode.gsc level.pistol_values (lowest to highest).
export const LASTSTAND_PISTOL_VALUES = Object.freeze(['m1911_zm', 'knife_ballistic_zm', 'knife_ballistic_upgraded_zm', 'knife_ballistic_bowie_zm', 'knife_ballistic_bowie_upgraded_zm', 'cz75_zm', 'cz75dw_zm', 'python_zm', 'python_upgraded_zm', 'cz75_upgraded_zm', 'cz75dw_upgraded_zm', 'm1911_upgraded_zm', 'ray_gun_zm', 'freezegun_zm', 'ray_gun_upgraded_zm', 'freezegun_upgraded_zm']);
export const INVENTORY_SLOTS = 2; // Kino starts without Mule Kick (not on this map)
export const AUG_PRIMARY = 'aug_acog_mk_upgraded_zm', AUG_MASTERKEY = 'mk_aug_upgraded_zm';
export const cookingFrag = grenade => grenade?.name === 'frag_grenade_zm' && ['prepare', 'hold'].includes(grenade.phase) && !grenade.released;

// Hip fire stays on the crosshair while moving, crouched, prone, or holding
// full-auto. Retail hipSpreadStandMin / adsSpread are not used — that standing
// cone was the spray, and nothing here opens it for speed, stance, or follow-up
// shots. ADS is a small tightening of the same cone. Shotguns keep a
// pellet pattern; it does not grow. Viewmodel fire clips are the recoil.
export const HIP_SPREAD_DEGREES = 0.22;
export const ADS_SPREAD_DEGREES = 0.16;
export const SHOTGUN_HIP_SPREAD_DEGREES = 2;
export const SHOTGUN_ADS_SPREAD_DEGREES = 1.6;
const SHOTGUN_NAME = /ithaca|spas|hs10|rottweil|olympia|stakeout|shotgun|masterkey/;
export function accuracySpread(weapon, stats = {}, ads = false) {
  const pellets = Math.max(1, Number(stats?.shotCount) || 1);
  const shotgun = pellets >= 4 || SHOTGUN_NAME.test(String(weapon || ''));
  if (shotgun) return ads ? SHOTGUN_ADS_SPREAD_DEGREES : SHOTGUN_HIP_SPREAD_DEGREES;
  return ads ? ADS_SPREAD_DEGREES : HIP_SPREAD_DEGREES;
}

export function viewForward(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [cp * Math.cos(yaw), cp * Math.sin(yaw), -Math.sin(pitch)];
}

// Damage within maxDamageRange, minDamage beyond minDamageRange, linear between.
export function damageAtDistance(stats, distance) {
  const { damage, minDamage = damage, maxDamageRange = Infinity, minDamageRange = Infinity } = stats;
  if (!(distance > maxDamageRange)) return damage;
  if (distance >= minDamageRange || minDamageRange <= maxDamageRange) return minDamage;
  return damage + (minDamage - damage) * (distance - maxDamageRange) / (minDamageRange - maxDamageRange);
}

// Melee (g_weapon.cpp FireWeaponMelee / Melee_Trace): nine traces from the
// eye pulled back 10 units, out to player_meleeRange with the end offset by
// player_meleeWidth/Height along right/up; first sentient hit wins; damage is
// the melee weapon's meleeDamage + G_rand() % 5, MOD_MELEE.
// Borrowed PC defaults (bg_misc.cpp): the Wii dvar values are not recovered yet.
export const MELEE_RANGE = 64, MELEE_WIDTH = 10, MELEE_HEIGHT = 10;
export const MELEE_TRACE_OFFSETS = Object.freeze([[0, 0], [.5, 0], [-.5, 0], [0, .5], [0, -.5], [1, 1], [-1, 1], [1, -1], [-1, -1]]);
export function viewAxes(yaw, pitch) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  return { forward: [cp * cy, cp * sy, -sp], right: [sy, -cy, 0], up: [sp * cy, sp * sy, cp] };
}
export function meleeTrace({ trace, eye, yaw, pitch, range = MELEE_RANGE, width = MELEE_WIDTH, height = MELEE_HEIGHT }) {
  const { forward, right, up } = viewAxes(yaw, pitch), start = eye.map((n, i) => n - 10 * forward[i]);
  let world = null;
  for (const [ox, oy] of MELEE_TRACE_OFFSETS) {
    const end = eye.map((n, i) => n + range * forward[i] + width * ox * right[i] + height * oy * up[i]);
    const r = trace({ start, end, mask: MASK_SHOT });
    if (r.fraction >= 1 || r.startSolid) continue;
    const hit = { point: start.map((n, i) => n + (end[i] - n) * r.fraction), normal: r.normal.slice(), contents: r.contents, surfaceFlags: r.surfaceFlags, distance: Math.hypot(...end.map((n, i) => n - start[i])) * r.fraction, actor: r.actor ?? null };
    if (hit.actor) return hit;
    world ??= hit;
  }
  return world;
}

// Method of death the engine assigns (bullet.cpp: bRifleBullet + 1; missiles
// and grenades by weapType). Values from the retail field table.
export function methodOfDeath(stats, { splash = false, melee = false } = {}) {
  if (melee || stats?.weaponType === 7) return 'MOD_MELEE';
  if (stats?.weaponType === 1) return splash ? 'MOD_GRENADE_SPLASH' : 'MOD_GRENADE';
  if (stats?.weaponType === 2) return splash ? 'MOD_PROJECTILE_SPLASH' : 'MOD_PROJECTILE';
  if (typeof stats?.rifleBullet === 'boolean') return stats.rifleBullet ? 'MOD_RIFLE_BULLET' : 'MOD_PISTOL_BULLET';
  return stats?.weaponClass === 4 ? 'MOD_PISTOL_BULLET' : 'MOD_RIFLE_BULLET';
}

const BURSTS = { 2: 2, 3: 3, 4: 4 };
const validStats = s => s && Number.isInteger(s.clipSize) && s.clipSize >= 0 && Number.isFinite(s.fireTime) && Number.isFinite(s.damage);
const DEFAULT_COSMETIC = Object.freeze({ finish: 'standard', seed: 0, wear: 0 });
export function cosmeticOf(value) {
  const finish = typeof value?.finish === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value.finish) ? value.finish : DEFAULT_COSMETIC.finish;
  const seed = Number.isFinite(value?.seed) ? Math.min(1000, Math.max(0, Math.round(value.seed))) : 0;
  const wear = Number.isFinite(value?.wear) ? Math.min(1, Math.max(0, value.wear)) : 0;
  return { finish, seed, wear };
}

export function createWeapon(name, stats, { random = Math.random, cosmetic = null, ammo = null } = {}) {
  if (!validStats(stats)) throw new Error(`Original stats for ${name} are missing.`);
  const clipSize = stats.clipSize, maxStock = stats.maxRounds ?? stats.maxAmmo;
  const w = { name, stats, clip: clipSize, stock: Math.min(maxStock, stats.startRounds ?? stats.startAmmo), burstLeft: 0, cooldown: 0, triggerHeld: false, raisedOnce: false, cosmetic: cosmeticOf(cosmetic) };
  if (ammo && Number.isFinite(ammo.clip)) w.clip = Math.min(clipSize, Math.max(0, Math.floor(ammo.clip)));
  if (ammo && Number.isFinite(ammo.stock)) w.stock = Math.min(maxStock, Math.max(0, Math.floor(ammo.stock)));
  return {
    name, stats,
    get clip() { return w.clip; }, get stock() { return w.stock; },
    get maxStock() { return maxStock; },
    get cosmetic() { return { ...w.cosmetic }; },
    setCosmetic(value) { w.cosmetic = cosmeticOf(value); return { ...w.cosmetic }; },
    setAmmo(clip, stock) {
      if (Number.isFinite(clip)) w.clip = Math.min(clipSize, Math.max(0, Math.floor(clip)));
      if (Number.isFinite(stock)) w.stock = Math.min(maxStock, Math.max(0, Math.floor(stock)));
    },
    get raisedOnce() { return w.raisedOnce; }, markRaised() { w.raisedOnce = true; },
    refill() { w.stock = maxStock; },
    ammoFull() { return w.stock >= maxStock && w.clip >= clipSize; },
    spreadDegrees(ads) { return accuracySpread(name, stats, !!ads); },
    state: w, random,
  };
}

// Two-slot inventory + current weapon state machine. Phases: raising,
// ready, firing (cooldown), reloading (full or per-shell), dropping.
export function createInventory({ stats, trace, onShot = () => {}, onMelee = () => {}, onProjectile = null, random = Math.random, slots = INVENTORY_SLOTS, wiiCarry = false, meleeWeapon = stats.knife_zm ? 'knife_zm' : null }) {
  const weapons = [], hits = [];
  let melee = null; // { t, struck, time, delay, weapon, resume }
  let current = -1, phase = 'idle', timer = 0, pendingSwitch = null, reload = null, shots = 0, sprintRecovery = 0, wasSprinting = false, occupied = 0, returnTo = null, lastStandSaved = null;
  let bottle = null;
  const attachments = new Map();
  let alternate = false;
  // Perk scales (Speed Cola: perk_weapReloadMultiplier, Double Tap:
  // perk_weapRateMultiplier); 1 without the perk.
  let reloadScale = 1, rateScale = 1, switchScale = 1, meleeScale = 1, meleeDamageScale = 1, pillUnlimitedAmmo = false, pillFireWhileSprint = false, pillStockFire = false;
  const statsFor = name => { const s = stats[name]; if (!s) throw new Error(`Unknown original weapon ${name}.`); return s; };
  const firearm = name => { try { const s = statsFor(name); return s.weaponType !== 1 && s.weaponType !== 7 && s.clipSize > 0; } catch { return false; } };
  const payloadOf = wpn => ({ weapon: wpn.name, clip: wpn.clip, stock: wpn.stock, cosmetic: wpn.cosmetic });
  function detach(wpn) {
    const i = weapons.indexOf(wpn);
    if (i >= 0) {
      attachments.delete(wpn);
      weapons.splice(i, 1);
      if (i === current) { current = weapons.length ? Math.min(i, weapons.length - 1) : -1; alternate = false; reload = null; pendingSwitch = null; if (current >= 0) startRaise(); else phase = 'idle'; }
      else if (i < current) current--;
    }
    if (lastStandSaved) { const j = lastStandSaved.weapons.indexOf(wpn); if (j >= 0) lastStandSaved.weapons.splice(j, 1); }
  }
  const primary = () => weapons[current] ?? null;
  const cur = () => alternate ? attachments.get(primary()) ?? primary() : primary();
  const startRaise = () => { const wpn = cur(); if (!wpn) { phase = 'idle'; return; } timer = (!wpn.raisedOnce && wpn.stats.firstRaiseTime ? wpn.stats.firstRaiseTime : wpn.stats.raiseTime) / 1000; wpn.markRaised(); phase = 'raising'; };
  function give(name, { carry = null } = {}) {
    const existing = weapons.findIndex(w => w.name === name);
    if (existing >= 0) { const w = weapons[existing]; w.state.stock = Math.min(w.maxStock, w.stats.startRounds ?? w.stats.startAmmo); w.state.clip = w.stats.clipSize; return { refilled: true, slot: existing }; }
    const wpn = createWeapon(name, statsFor(name), { random });
    if (wiiCarry && name === AUG_PRIMARY && stats[AUG_MASTERKEY]) attachments.set(wpn, createWeapon(AUG_MASTERKEY, statsFor(AUG_MASTERKEY), { random }));
    if (weapons.length < slots || carry) weapons.push(wpn);
    else { attachments.delete(primary()); weapons[Math.max(0, current)] = wpn; }
    const slot = weapons.indexOf(wpn); current = slot; alternate = false; reload = null; pendingSwitch = null; startRaise();
    return { refilled: false, slot, ...(carry ? { carry } : {}) };
  }
  function toggleUnderbarrel() {
    if (!wiiCarry || lastStandSaved || !attachments.has(primary()) || !['ready','firing'].includes(phase)) return false;
    cur().state.burstLeft = 0; alternate = !alternate; reload = null; startRaise(); return true;
  }
  function fireOnce(packet, player) {
    const wpn = cur(), s = wpn.stats, pellets = Math.max(1, s.shotCount || 1), spread = wpn.spreadDegrees(packet.ads) * Math.PI / 180;
    if (!pillUnlimitedAmmo && !pillStockFire) wpn.state.clip--;
    else if (pillStockFire && !pillUnlimitedAmmo && wpn.state.stock > 0) wpn.state.stock--;
    shots++;
    // The ray starts at the eye. A third-person camera is not a muzzle.
    const eye = [player.position[0], player.position[1], player.position[2] + player.eyeHeight], results = [];
    for (let p = 0; p < pellets; p++) {
      // Constant cone around the crosshair or Wii pointer. Movement, stance and
      // how long the trigger has been held do not open it.
      const yaw = packet.yaw - (packet.aimYaw ?? 0) + (random() * 2 - 1) * spread, pitch = packet.pitch + (packet.aimPitch ?? 0) + (random() * 2 - 1) * spread;
      const dir = viewForward(yaw, pitch);
      if(onProjectile && s.weaponType===2 && s.projectileSpeed>0){onProjectile({weapon:wpn.name,origin:eye,dir,stats:s});continue;}
      const impacts = tracePenetratingShot({ trace, start: eye, dir, range: SHOT_RANGE, mask: MASK_SHOT, weapon: wpn.name, stats: s });
      for (const r of impacts) {
        const hit = { weapon: wpn.name, point: r.point, normal: (r.normal ?? [0, 0, 1]).slice(), contents: r.contents ?? 0, surfaceFlags: r.surfaceFlags ?? 0, distance: r.distance, damage: r.cosmetic ? 0 : damageAtDistance(s, r.distance) * r.damageScale, shot: shots, actor: r.cosmetic ? null : (r.actor ?? null), entity: r.entity ?? null, mod: methodOfDeath(s), penetrated: !!r.penetrated, surface: r.surface?.kind ?? null, material: r.material ?? r.surface?.name ?? '', cosmetic: !!r.cosmetic };
        hits.push(hit); results.push(hit);
      }
    }
    while (hits.length > 64) hits.shift();
    onShot({ weapon: wpn.name, shot: shots, pellets, hits: results, origin: eye, dir: viewForward(packet.yaw - (packet.aimYaw ?? 0), packet.pitch + (packet.aimPitch ?? 0)) });
  }
  const reloadNeeded = wpn => wpn.state.clip < wpn.stats.clipSize && (wpn.state.stock > 0 || wpn.stats.unlimitedAmmo);
  function beginReload(wpn) {
    const s = wpn.stats, empty = wpn.state.clip === 0;
    if (s.reloadAmmoAdd > 0 && !s.clipOnly) reload = { shellByShell: true, empty, time: ((s.reloadStartAddTime || 0) / 1000 + s.reloadTime / 1000) * reloadScale };
    else reload = { shellByShell: false, empty, time: (empty && s.reloadEmptyTime ? s.reloadEmptyTime : s.reloadTime) / 1000 * reloadScale };
    phase = 'reloading'; timer = reload.time;
  }
  function completeReload(wpn) {
    const s = wpn.stats, need = s.clipSize - wpn.state.clip;
    const add = reload.shellByShell ? Math.min(need, s.reloadAmmoAdd) : need;
    const take = (s.unlimitedAmmo || pillUnlimitedAmmo) ? add : Math.min(add, wpn.state.stock);
    wpn.state.clip += take; if (!s.unlimitedAmmo && !pillUnlimitedAmmo) wpn.state.stock -= take;
    if (reload.shellByShell && reloadNeeded(wpn)) { timer = s.reloadTime / 1000 * reloadScale; return false; }
    reload = null; return true;
  }
  return {
    // Only wall/box acquisition calls this path. PaP, debug grants and ammo
    // refills retain ordinary inventory rules. These are deliberate Wii quirks.
    give(name, cosmetic = null) { const result = give(name); if (cosmetic) weapons.find(w => w.name === name)?.setCosmetic(cosmetic); return result; },
    paint(name, cosmetic) { const owned = weapons.find(w => w.name === name); return owned ? owned.setCosmetic(cosmetic) : null; },
    giveUpgrade: (name, slotsBefore = slots) => give(name, { carry: weapons.length < slotsBefore ? 'pap-return' : null }),
    acquire(name, { grenade = null } = {}) {
      if (!wiiCarry || lastStandSaved || this.drinking || weapons.some(w => w.name === name)) return give(name);
      const attachment = alternate && primary()?.name === AUG_PRIMARY && attachments.has(primary());
      const carry = attachment ? 'masterkey-swap' : cookingFrag(grenade) ? 'cooked-frag' : null;
      // Validate before sacrificing the attachment; failed purchases never lose it.
      statsFor(name);
      if (attachment) attachments.delete(primary());
      return give(name, { carry });
    },
    toggleUnderbarrel,
    get underbarrel() { return { available: attachments.has(primary()), active: alternate && attachments.has(primary()) }; },
    takeHits() { return hits.splice(0); },
    get weapons() { return weapons.map(w => ({ name: w.name, clip: w.clip, stock: w.stock, maxStock: w.maxStock, cosmetic: w.cosmetic })); },
    get current() { return cur(); },
    // Presentation only: bottles never occupy a primary weapon/inventory slot.
    get bottle() { return phase === 'occupied' && bottle ? { ...bottle, elapsed: Math.max(0, Math.min(bottle.duration, bottle.duration - occupied)) } : null; },
    get state() { const w = cur(); return { weapon: w?.name ?? null, clip: w?.clip ?? 0, clipSize: w?.stats.clipSize ?? 0, stock: w?.stock ?? 0, phase, shots, empty: !!w && w.clip === 0, slots: weapons.map(x => x.name), cosmetic: w ? w.cosmetic : { ...DEFAULT_COSMETIC } }; },
    refillAll() { for (const w of [...weapons,...attachments.values()]) { w.refill(); w.state.clip = w.stats.clipSize; } },
    // full_ammo_powerup: GiveMaxAmmo(weapon) for every weapon held: reserve to
    // max, clips unchanged. Returns the weapons refilled.
    maxAmmo() { for (const w of [...weapons,...attachments.values()]) w.refill(); return weapons.map(w => w.name); },
    // Alchemical Antithesis awards small reserve increments without refilling a
    // magazine or bypassing the original weapon's maximum stock.
    addReserve(amount) { const n = Math.max(0, Math.floor(amount)); if (!n) return 0; let added = 0; for (const w of [...weapons,...attachments.values()]) { const before = w.state.stock; w.state.stock = Math.min(w.maxStock, w.state.stock + n); added += w.state.stock - before; } return added; },
    has(name) { return weapons.some(w => w.name === name); },
    // TakeWeapon: removes a weapon outright (no drop animation).
    take(name) {
      const i = weapons.findIndex(w => w.name === name); if (i < 0) return false;
      attachments.delete(weapons[i]);
      weapons.splice(i, 1);
      if (i === current) { current = -1; alternate = false; phase = 'idle'; reload = null; pendingSwitch = null; } else if (i < current) current--;
      return true;
    },
    // SwitchToWeapon for an owned weapon: drop the held one, then raise it.
    switchTo(name) {
      const i = weapons.findIndex(w => w.name === name); if (i < 0 || i === current) return false;
      if (current < 0) { current = i; startRaise(); return true; }
      pendingSwitch = i; reload = null; phase = 'dropping'; timer = (cur().stats.dropTime || 0) / 1000 * switchScale; return true;
    },
    // Original knuckle crack / perk bottle: no usable weapon for the given
    // time, then SwitchToWeapon(primaries[0]).
    occupy(seconds) { bottle = null; occupied = seconds; current = -1; phase = 'occupied'; reload = null; pendingSwitch = null; returnTo = null; },
    // Perk bottle (perk_give_bottle_begin/end): the held gun drops, the bottle
    // occupies the hands, then SwitchToWeapon(gun) raises it again.
    drink(seconds, { weapon = null } = {}) {
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 60 || weapon !== null && !stats[weapon]) throw new Error('Invalid perk bottle.');
      bottle = weapon ? { weapon, duration: seconds } : null;
      const w = cur(); returnTo = primary()?.name ?? null; alternate = false; reload = null; pendingSwitch = null;
      if (w) { phase = 'dropping-to-drink'; timer = (w.stats.dropTime || 0) / 1000; occupied = seconds; }
      else { phase = 'occupied'; occupied = seconds; current = -1; }
    },
    cancelDrink() {
      if (!bottle && phase !== 'dropping-to-drink') return false;
      const back = returnTo === null ? -1 : weapons.findIndex(w => w.name === returnTo);
      bottle = null; occupied = 0; returnTo = null; reload = null; pendingSwitch = null;
      current = back >= 0 ? back : weapons.length ? 0 : -1; startRaise(); return true;
    },
    // _laststand.gsc laststand_take_player_weapons + _zombiemode.gsc
    // last_stand_best_pistol / last_stand_pistol_swap: while downed the player
    // holds only the best owned pistol by level.pistol_values (co-op), else
    // level.laststandpistol (m1911_zm), with stock = clip x 2 (ray gun: clip, no
    // stock); last_stand_restore_pistol_ammo / giveback on revival.
    lastStand({ fallback = 'm1911_zm', values = LASTSTAND_PISTOL_VALUES } = {}) {
      if (lastStandSaved) return false;
      const rank = w => values.indexOf(w.name);
      const owned = weapons.filter(w => w.stats.weaponClass === 4 || rank(w) >= 0).sort((a, b) => rank(b) - rank(a))[0] ?? null;
      lastStandSaved = { weapons: weapons.slice(), current, pistolAmmo: owned ? { clip: owned.state.clip, stock: owned.state.stock } : null, pistol: owned }; alternate = false;
      const pistol = owned ?? createWeapon(fallback, statsFor(fallback), { random }), clipSize = pistol.stats.clipSize;
      if (/^ray_gun/.test(pistol.name)) { pistol.state.clip = clipSize; pistol.state.stock = 0; } else { if (!owned) pistol.state.clip = clipSize; pistol.state.stock = clipSize * 2; }
      weapons.length = 0; weapons.push(pistol); current = 0; reload = null; pendingSwitch = null; melee = null; returnTo = null; occupied = 0; bottle = null; startRaise();
      return pistol.name;
    },
    // The held firearm leaves with its mag, reserve and paint. Grenades, the knife and a perk bottle stay put.
    releaseHeld() {
      if (this.drinking || lastStandSaved) return null;
      const wpn = primary();
      if (!wpn || !firearm(wpn.name)) return null;
      const payload = payloadOf(wpn);
      detach(wpn);
      return payload;
    },
    releaseEveryGun() {
      const loose = [], seen = new Set();
      for (const wpn of [...weapons, ...(lastStandSaved?.weapons ?? []), ...attachments.values()]) {
        if (seen.has(wpn) || !firearm(wpn.name)) continue;
        seen.add(wpn); loose.push(payloadOf(wpn));
      }
      weapons.length = 0; attachments.clear(); lastStandSaved = null; current = -1; alternate = false;
      phase = 'idle'; reload = null; pendingSwitch = null; melee = null; bottle = null; occupied = 0; returnTo = null;
      return loose;
    },
    canAutoTake(drop) {
      if (!drop || this.drinking || lastStandSaved || weapons.length >= slots || !firearm(drop.weapon)) return false;
      return !weapons.some(w => w.name === drop.weapon);
    },
    receiveGun(drop, { switchNow = false } = {}) {
      if (!this.canAutoTake(drop)) return null;
      const wpn = createWeapon(drop.weapon, statsFor(drop.weapon), { random, cosmetic: drop.cosmetic, ammo: { clip: drop.clip, stock: drop.stock } });
      weapons.push(wpn);
      if (switchNow || current < 0) { current = weapons.indexOf(wpn); alternate = false; reload = null; pendingSwitch = null; startRaise(); }
      return wpn;
    },
    exchangeHeld(drop) {
      if (!drop || !firearm(drop.weapon) || this.drinking || lastStandSaved) return null;
      const owned = weapons.find(w => w.name === drop.weapon);
      if (owned) {
        const next = cosmeticOf(drop.cosmetic);
        const same = owned.clip === Math.floor(drop.clip) && owned.stock === Math.floor(drop.stock) && owned.cosmetic.finish === next.finish && owned.cosmetic.seed === next.seed && owned.cosmetic.wear === next.wear;
        if (same) return { took: false, dropped: null };
        const dropped = payloadOf(owned);
        owned.setAmmo(drop.clip, drop.stock); owned.setCosmetic(next);
        current = weapons.indexOf(owned); alternate = false; startRaise();
        return { took: true, dropped, weapon: owned };
      }
      if (weapons.length < slots) { const weapon = this.receiveGun(drop, { switchNow: current < 0 }); return weapon ? { took: true, dropped: null, weapon } : null; }
      const dropped = this.releaseHeld();
      if (!dropped) return null;
      const weapon = this.receiveGun(drop, { switchNow: true });
      return weapon ? { took: true, dropped, weapon } : { took: false, dropped: null };
    },
    applyGunDrop(drop, mode = 'auto') {
      if (mode === 'swap') return this.exchangeHeld(drop);
      if (!this.canAutoTake(drop)) return null;
      const weapon = this.receiveGun(drop, { switchNow: current < 0 });
      return weapon ? { took: true, dropped: null, weapon } : null;
    },
    endLastStand() {
      if (!lastStandSaved) return false;
      const s = lastStandSaved;
      if (s.pistol && s.pistolAmmo) { s.pistol.state.clip = s.pistolAmmo.clip; s.pistol.state.stock = s.pistolAmmo.stock; }
      weapons.length = 0; weapons.push(...s.weapons); current = weapons.length ? Math.max(0, Math.min(s.current, weapons.length - 1)) : -1;
      lastStandSaved = null; reload = null; pendingSwitch = null; melee = null; if (current >= 0) startRaise(); else phase = 'idle';
      return true;
    },
    get inLastStand() { return !!lastStandSaved; },
    setPerkScales({ reload = 1, rate = 1, switchSpeed = 1, meleeSpeed = 1, meleeDamage = 1, unlimitedAmmo = false, fireWhileSprint = false, stockFire = false } = {}) { reloadScale = reload; rateScale = rate; switchScale = switchSpeed; meleeScale = meleeSpeed; meleeDamageScale = meleeDamage; pillUnlimitedAmmo = !!unlimitedAmmo; pillFireWhileSprint = !!fireWhileSprint; pillStockFire = !!stockFire; },
    // ps.meleeWeapon: knife_zm until a melee-class weapon is bought (Bowie).
    setMeleeWeapon(name) { if (!stats[name]) throw new Error(`Unknown original weapon ${name}.`); meleeWeapon = name; },
    get meleeWeapon() { return meleeWeapon; },
    get meleeing() { return !!melee; },
    get drinking() { return phase === 'occupied' || phase === 'dropping-to-drink'; },
    // ammo_give: refill only while stock < WeaponStartAmmo; GiveStartAmmo
    // restores the start stock and a full clip.
    stockBelowStart(name) { const w = weapons.find(x => x.name === name); return !!w && w.stock < (w.stats.startRounds ?? w.stats.startAmmo); },
    giveStartAmmo(name) { const w = weapons.find(x => x.name === name); if (!w) return false; w.state.stock = Math.min(w.maxStock, w.stats.startRounds ?? w.stats.startAmmo); w.state.clip = w.stats.clipSize; return true; },
    step(packet, dt, player) {
      let fireAccepted = false, reloadAccepted = false, switchStarted = false, raiseStarted = false;
      if (packet.pressed?.underbarrel && !player.weaponBlocked && !player.mantling && !player.sprint && player.dive === 'none' && toggleUnderbarrel()) return { fireAccepted, reloadAccepted, raiseStarted: true, empty: cur().clip === 0, adsAllowed: false };
      if (phase === 'dropping-to-drink') {
        if (timer > 0) { timer -= dt; if (timer < 1e-6) timer = 0; }
        if (timer > 0) return { fireAccepted, reloadAccepted, empty: false, adsAllowed: false };
        current = -1; phase = 'occupied';
      }
      if (phase === 'occupied') {
        occupied -= dt;
        if (occupied > 1e-6) return { fireAccepted, reloadAccepted, empty: false, adsAllowed: false };
        const back = returnTo !== null ? weapons.findIndex(w => w.name === returnTo) : -1;
        occupied = 0; bottle = null; returnTo = null; current = back >= 0 ? back : weapons.length ? 0 : -1; startRaise(); raiseStarted = true;
      }
      const wpn = cur();
      if (!wpn) return { fireAccepted, reloadAccepted, empty: false, adsAllowed: false };
      if (player.weaponBlocked || player.mantling || player.dive && player.dive !== 'none') {
        wpn.state.burstLeft = 0;
        return { fireAccepted: false, reloadAccepted: false, empty: wpn.clip === 0, adsAllowed: false };
      }
      // Melee: interrupts a reload; the strike lands at meleeDelay, the gun is
      // usable again after meleeTime (timings from the melee weapon, or the
      // held weapon when it is useAsMelee).
      if (!melee && packet.pressed?.melee && meleeWeapon && ['ready', 'firing', 'reloading'].includes(phase) && !player.sprint) {
        const m = wpn.stats.useAsMelee ? wpn.stats : stats[meleeWeapon], name = wpn.stats.useAsMelee ? wpn.name : meleeWeapon;
        if (phase === 'reloading') reload = null;
        melee = { t: 0, struck: false, time: (m.meleeTime || 500) / 1000 * meleeScale, delay: (m.meleeDelay || 0) / 1000 * meleeScale, weapon: name, damage: Math.round((m.meleeDamage | 0) * meleeDamageScale) };
        phase = 'melee'; wpn.state.burstLeft = 0;
      }
      if (melee) {
        melee.t += dt;
        if (!melee.struck && melee.t >= melee.delay) {
          melee.struck = true;
          const eye = [player.position[0], player.position[1], player.position[2] + player.eyeHeight];
          const h = meleeTrace({ trace, eye, yaw: packet.yaw - (packet.aimYaw ?? 0), pitch: packet.pitch + (packet.aimPitch ?? 0) });
          const result = h ? { ...h, weapon: melee.weapon, damage: h.actor ? melee.damage + Math.floor(random() * 5) : 0, mod: 'MOD_MELEE', melee: true } : null;
          if (result) { hits.push(result); while (hits.length > 64) hits.shift(); }
          onMelee({ weapon: melee.weapon, hit: result });
        }
        if (melee.t >= melee.time) { melee = null; phase = 'ready'; timer = 0; }
        else return { fireAccepted, reloadAccepted, meleeing: true, empty: wpn.clip === 0, adsAllowed: false };
      }
      if (timer > 0) { timer -= dt; if (timer < 1e-6) timer = 0; } // ms timings vs 1/60 s ticks
      // Sprinting lowers the weapon; firing waits for the original sprint-out time.
      // A ladder keeps the gun raised, so a sprint into the rungs can still fire.
      if (player.ladder) { wasSprinting = false; sprintRecovery = 0; }
      else if (player.sprint) { wasSprinting = true; } else if (wasSprinting) { wasSprinting = false; sprintRecovery = (wpn.stats.sprintOutTime || 0) / 1000; }
      if (sprintRecovery > 0) sprintRecovery = Math.max(0, sprintRecovery - dt);
      if (phase === 'raising' && timer === 0) phase = 'ready';
      if (phase === 'dropping' && timer === 0) { current = pendingSwitch; alternate = false; pendingSwitch = null; startRaise(); raiseStarted = true; }
      if (phase === 'reloading' && timer === 0) { if (completeReload(wpn)) phase = 'ready'; else reloadAccepted = true; /* next shell */ }
      if (phase === 'firing' && timer === 0) phase = wpn.state.burstLeft > 0 ? 'firing' : 'ready';
      const trigger = !!packet.fire, pressed = !!packet.pressed?.fire;
      if (!trigger) wpn.state.triggerHeld = false;
      // Switching (two slots): drop, then raise the other weapon.
      if (packet.pressed?.switchWeapon && weapons.length > 1 && phase !== 'dropping') {
        pendingSwitch = (current + 1) % weapons.length; reload = null; wpn.state.burstLeft = 0;
        phase = 'dropping'; timer = (wpn.stats.dropTime || 0) / 1000 * switchScale; switchStarted = true;
      }
      const blocked = (player.sprint && !pillFireWhileSprint) || player.dive !== 'none' || sprintRecovery > 0;
      // Shell-by-shell reloads can be interrupted by firing, as in CoD.
      if (phase === 'reloading' && reload?.shellByShell && pressed && wpn.state.clip > 0 && !blocked) { reload = null; phase = 'ready'; timer = 0; }
      const hasShot = wpn.state.clip > 0 || pillUnlimitedAmmo || pillStockFire && wpn.state.stock > 0;
      if (phase === 'firing' && wpn.state.burstLeft > 0 && timer === 0 && hasShot && !blocked) {
        fireOnce(packet, player); fireAccepted = true; wpn.state.burstLeft--; timer = wpn.stats.fireTime / 1000 * rateScale;
      } else if (phase === 'ready' && !blocked) {
        const fireType = wpn.stats.fireType, auto = fireType === 0 || fireType === 6;
        const wants = auto ? trigger : pressed && !wpn.state.triggerHeld;
        if (wants && hasShot) {
          wpn.state.triggerHeld = true; fireOnce(packet, player); fireAccepted = true;
          wpn.state.burstLeft = BURSTS[fireType] ? Math.min(BURSTS[fireType], Math.max(1, wpn.state.clip + (pillStockFire ? wpn.state.stock : 0))) - 1 : 0;
          const last = wpn.state.clip === 0 && wpn.stats.lastFireTime ? wpn.stats.lastFireTime : 0;
          timer = Math.max(wpn.stats.fireTime * rateScale, last, wpn.stats.boltAction ? wpn.stats.rechamberTime || 0 : 0) / 1000; phase = 'firing';
        } else if ((packet.pressed?.reload || wants && wpn.state.clip === 0) && reloadNeeded(wpn)) { beginReload(wpn); reloadAccepted = true; }
      }
      const held = cur();
      return { fireAccepted, reloadAccepted, reloadDuration: reloadAccepted ? timer : null, switchStarted, raiseStarted, empty: !!held && held.clip === 0, adsAllowed: phase !== 'reloading' && phase !== 'dropping' && phase !== 'raising' };
    },
  };
}
