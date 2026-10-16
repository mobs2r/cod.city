// Kino Mystery Box following maps/_zombiemode_weapons.gsc (Wii revision):
// treasure_chest_init / init_starting_chest_location (random start, foyer
// excluded), treasure_chest_think (950, 12 s grab window, 3 s re-arm),
// treasure_chest_weapon_spawn (4 display weapons, 40 model cycles at the
// original waits, +40 float over 3 s), the joker/teddy chance by chest_accessed
// and chest_moves, treasure_chest_move (fly away, 5 s rise + vibrate, poof,
// 5 s wait, next chest) and treasure_chest_give_weapon. Kino's Wii script
// passes no weighting funcs, so every eligible weapon weighs 1.
// Chest pieces, angles and costs come from build/kino-map.json (MapEnts).
// Sounds, FX and the minimap objective are not reproduced.

export const BOX_CYCLES = 40;
export const BOX_FLOAT_HEIGHT = 40;
export const BOX_GRAB_SECONDS = 12;
const NETWORK_FRAME = .05;
const OFFHAND_GIFTS = new Set(['frag_grenade_zm', 'claymore_zm', 'zombie_cymbal_monkey']);
const DUAL_WIELD = new Set(['cz75dw_zm', 'cz75dw_upgraded_zm', 'm1911_upgraded_zm', 'hs10_upgraded_zm', 'pm63_upgraded_zm']);
export const weaponIsDualWield = name => DUAL_WIELD.has(name);

// Model swap times of the 40-cycle loop (waits .05 x20, .1 x10, .2 x5, .3 x3, 0 x2).
export function boxCycleTimes() {
  const times = []; let t = 0;
  for (let i = 0; i < BOX_CYCLES; i++) { t += i < 20 ? .05 : i < 30 ? .1 : i < 35 ? .2 : i < 38 ? .3 : 0; times.push(Math.round(t * 1000) / 1000); }
  return times;
}

// Engine MoveTo/RotateTo with acceleration/deceleration: a trapezoidal
// velocity profile over `total` seconds.
export function easedFraction(t, total, accel = 0, decel = 0) {
  if (total <= 0 || t >= total) return 1;
  if (t <= 0) return 0;
  const a = Math.min(accel, total), d = Math.min(decel, total - a), cruise = total - a - d, v = 1 / (cruise + a / 2 + d / 2);
  if (t < a) return v * t * t / (2 * a);
  if (t < a + cruise) return v * (a / 2 + (t - a));
  const r = total - t; return 1 - v * r * r / (2 * d);
}

// common_scripts array_randomize: swap each slot with a random one.
export function arrayRandomize(list, random) {
  const out = list.slice();
  for (let i = 0; i < out.length; i++) { const j = Math.floor(random() * out.length), t = out[i]; out[i] = out[j]; out[j] = t; }
  return out;
}

export function createMysteryBox({ map, random = Math.random, movable = true, equippable = () => true, displayName = n => n }) {
  const weapons = map.weapons, limited = map.box?.limited ?? {};
  const boxPool = Object.keys(weapons).filter(n => weapons[n].inBox&&equippable(n));
  const upgradeOf = n => weapons[n]?.upgrade ?? null;
  // level.chests = array_randomize(...); random start skips start_exclude.
  let chests = arrayRandomize(map.chests.map(c => ({ ...c, hidden: true, rubbleHidden: false })), random);
  let index = 0;
  for (let i = 0; i < chests.length; i++) {
    const randomStart = map.box?.randomStart !== false;
    const eligible = randomStart ? !chests[i].startExclude : chests[i].name.includes('start_chest');
    if (eligible) { index = i; break; }
  }
  chests[index].hidden = false; chests[index].rubbleHidden = true;
  const level = { chestAccessed: 0, chestMoves: 0, pullsSinceLastRayGun: undefined, moving: false };
  let session = null, now = 0, papWeapon = () => null;
  // _zombiemode_powerups.gsc start_fire_sale / toggle_fire_sale_on: every
  // chest shows at zombie_cost 10 (temp chests are was_temp) until the timer
  // ends; then remove_temp_chest waits for any user before hiding it.
  let fireSale = null; // { until, temp: Set<chest>, removing: Set<chest> }
  const FIRE_SALE_COST = 10;
  const costOf = chest => fireSale ? FIRE_SALE_COST : chest.cost;
  const isOpenChest = chest => chests[index] === chest || !!fireSale?.temp.has(chest) || !!fireSale?.removing.has(chest);

  const hasWeaponOrUpgrade = (ctx, name) => {
    let has = OFFHAND_GIFTS.has(name) ? ctx.offhand.has(name) : ctx.inventory.has(name) || (!!upgradeOf(name) && ctx.inventory.has(upgradeOf(name)));
    if (!has && name === 'knife_ballistic_zm') has = ctx.inventory.has('knife_ballistic_bowie_zm') || ctx.inventory.has('knife_ballistic_bowie_upgraded_zm');
    return has;
  };
  const limitedCount = (ctx, name, includeChests) => {
    let count = hasWeaponOrUpgrade(ctx, name) ? 1 : 0;
    if (papWeapon() === name) count++;
    if (includeChests && session?.weaponString === name) count++;
    return count;
  };
  const filteredPool = (ctx, includeChests) => {
    let pool = boxPool.filter(n => !hasWeaponOrUpgrade(ctx, n));
    for (const [name, max] of Object.entries(limited)) if (limitedCount(ctx, name, includeChests) >= max) pool = pool.filter(n => n !== name);
    return pool;
  };
  // treasure_chest_ChooseWeightedRandomWeapon (weight 1 each) / ChooseRandomWeapon.
  const chooseWeighted = ctx => { const pool = arrayRandomize(filteredPool(ctx, true), random); return pool[Math.floor(random() * pool.length)]; };
  const chooseDisplay = ctx => { const pool = filteredPool(ctx, false); return pool[Math.floor(random() * pool.length)]; };

  function jokerRoll() {
    // treasure_chest_weapon_spawn magic_chest_movable branch.
    const roll = Math.floor(random() * 100); let chance;
    if (fireSale) return false; // zombie_powerup_fire_sale_on: chance_of_joker = -1
    if (level.chestAccessed < 4) chance = -1;
    else {
      chance = level.chestAccessed + 20;
      if (level.chestMoves === 0 && level.chestAccessed >= 8) chance = 100;
      if (level.chestAccessed >= 4 && level.chestAccessed < 8) chance = roll < 15 ? 100 : -1;
      if (level.chestMoves > 0) {
        if (level.chestAccessed >= 8 && level.chestAccessed < 13) chance = roll < 30 ? 100 : -1;
        if (level.chestAccessed >= 13) chance = roll < 50 ? 100 : -1;
      }
    }
    return chance > roll;
  }

  // The joker roll and the next chest are decided when the box opens (the
  // inputs - chest_accessed, chest_moves - cannot change during the spin), so
  // co-op peers replay the identical spin from its description.
  function open(chest, ctx) {
    const final = chooseWeighted(ctx), names = [];
    for (let i = 0; i < 4; i++) {
      let pick = chooseDisplay(ctx), guard = 0;
      while (names.includes(pick) && guard++ < 64) pick = chooseDisplay(ctx); // original re-rolls until distinct
      names.push(pick);
    }
    const joker = movable && jokerRoll();
    start(chest, { final, names, joker, next: joker ? planNext() : null, cost: costOf(chest) });
  }
  function start(chest, { final, names, joker, next, cost = 0, remote = false }) {
    session = { chest, t: 0, phase: 'cycling', final, names, cycleTimes: boxCycleTimes(), shown: null, weaponString: undefined, joker: false, jokerPlanned: !!joker, next, cost, refunded: false, remote };
  }
  const spinOf = s => ({ chest: s.chest.name, final: s.final, names: s.names.slice(), joker: s.jokerPlanned, next: s.next });

  // treasure_chest_move: next "move<n>" chest (none on Kino), else index++,
  // wrap -> re-randomize avoiding the same chest. Returns { order, index }.
  function planNext() {
    let order = chests, next = chests.findIndex((c, i) => c.name.includes('move' + (level.chestMoves + 1)) && i !== index);
    if (next === -1) next = index + 1;
    if (next >= chests.length) {
      const previous = chests[next - 1].name;
      order = arrayRandomize(chests, random); next = 0;
      if (order[next].name === previous) next++;
    }
    return { order: order.map(c => c.name), index: next };
  }
  function nextChest(plan) {
    const byName = new Map(chests.map(c => [c.name, c]));
    chests = plan.order.map(n => byName.get(n)).filter(Boolean); index = plan.index;
    chests[index].hidden = false; chests[index].rubbleHidden = true;
  }

  function step(dt, ctx) {
    now += dt;
    if (fireSale && now >= fireSale.until) { for (const c of fireSale.temp) fireSale.removing.add(c); fireSale.temp.clear(); fireSale.ended = true; }
    if (fireSale?.ended) {
      for (const c of [...fireSale.removing]) if (session?.chest !== c) { c.hidden = true; c.rubbleHidden = false; fireSale.removing.delete(c); }
      if (!fireSale.removing.size) fireSale = null;
    }
    if (!session) return;
    const s = session; s.t += dt;
    if (s.phase === 'cycling') {
      let i = 0; while (i < BOX_CYCLES && s.t >= s.cycleTimes[i]) i++;
      if (i > 0) s.shown = i === BOX_CYCLES ? s.final : s.names[(i - 1) % 4];
      if (s.t >= s.cycleTimes[BOX_CYCLES - 1] + NETWORK_FRAME) {
        s.weaponString = s.final; s.decidedAt = s.t;
        if (s.jokerPlanned) { s.joker = true; s.weaponString = undefined; s.shown = 'zombie_teddybear'; s.phase = 'joker'; }
        else { s.phase = 'offer'; s.offerStart = s.t; trackRayGun(s.final); }
      }
    } else if (s.phase === 'joker' && s.t >= s.decidedAt + 1) {
      level.moving = true; level.chestAccessed = 0; level.chestMoves++; s.phase = 'flyaway'; s.flyStart = s.t + .5 + 2;
    } else if (s.phase === 'flyaway' && s.t >= s.flyStart + 4) {
      // weapon_fly_away_end: refund, close lid, hide chest, fake pieces rise.
      if (!s.remote) ctx.economy.add(s.cost); s.refunded = true; s.phase = 'moving'; s.moveStart = s.t; s.chest.hidden = true;
    } else if (s.phase === 'moving' && s.t >= s.moveStart + 5) {
      s.chest.rubbleHidden = false; s.phase = 'relocating'; s.relocateStart = s.t;
    } else if (s.phase === 'relocating' && s.t >= s.relocateStart + .1 + 5 + .01) {
      nextChest(s.next ?? planNext()); level.moving = false; session = null;
    } else if (s.phase === 'offer' && s.t >= s.offerStart + BOX_GRAB_SECONDS) {
      finishPull(false);
    } else if (s.phase === 'closing' && s.t >= s.closeStart + 3) {
      session = null;
    }
  }
  function trackRayGun(name) { if (name === 'ray_gun_zm') level.pullsSinceLastRayGun = 0; }
  function finishPull(grabbed) {
    const s = session;
    s.timedOut = !grabbed; level.chestAccessed++;
    if (level.chestMoves > 0 && level.pullsSinceLastRayGun !== undefined) level.pullsSinceLastRayGun++;
    s.phase = 'closing'; s.closeStart = s.t; s.grabbed = grabbed; s.weaponString = undefined;
  }

  // treasure_chest_give_weapon.
  function giveWeapon(ctx, name) {
    if (name === 'zombie_cymbal_monkey') { ctx.offhand.giveStart(name); return; }
    if (ctx.inventory.has(name)) { ctx.inventory.giveStartAmmo(name); ctx.inventory.switchTo?.(name); return; }
    return ctx.inventory.acquire ? ctx.inventory.acquire(name, { grenade: ctx.grenade }) : ctx.inventory.give(name);
  }

  const chestInteractable = chest => ({
    kind: 'mystery-box', label: `Mystery Box (${chest.name})`, origin: chest.origin, radius: 80, minFacing: .3,
    enabled: () => isOpenChest(chest) && !chest.hidden && !level.moving,
    hint(ctx) {
      if (session?.chest === chest) {
        if (session.phase !== 'offer' || session.remote) return '';
        const n = session.weaponString;
        return equippable(n) ? `Press E to take ${displayName(n)}` : `${displayName(n)} · original first-person model not decoded yet`;
      }
      if (fireSale?.ended && fireSale.removing.has(chest)) return '';
      return `Press E for Random Weapon [Cost: ${costOf(chest)}]`;
    },
    use(ctx) {
      if (session?.chest === chest) {
        if (session.phase !== 'offer' || session.remote) return { bought: false, reason: 'busy' };
        if (!equippable(session.weaponString)) return { bought: false, reason: 'unavailable' };
        const acquired = giveWeapon(ctx, session.weaponString); const weapon = session.weaponString; finishPull(true);
        return { bought: true, kind: 'box-weapon', weapon, ...(acquired?.carry ? { carry: acquired.carry } : {}) };
      }
      if (session) return { bought: false, reason: 'busy' };
      if (fireSale?.ended && fireSale.removing.has(chest)) return { bought: false, reason: 'busy' };
      if(!filteredPool(ctx,true).length)return {bought:false,reason:'unavailable'};
      const cost = costOf(chest);
      if (!ctx.economy.spend(cost)) return { bought: false, reason: 'no_money' };
      open(chest, ctx);
      return { bought: true, kind: 'box', cost, spin: spinOf(session) };
    },
  });
  // Chest objects keep their identity across array_randomize reshuffles.
  const interactables = chests.map(chestInteractable);

  // Presentation state for the renderer (MapEnts origins/angles + script motion).
  function view() {
    const s = session, list = chests.map(c => {
      const active = s?.chest === c;
      let lidRoll = 0, rise = 0, vibrate = 0;
      if (active) {
        const openT = s.t, closeT = s.phase === 'closing' ? s.t - s.closeStart : (s.phase === 'moving' || s.phase === 'relocating') ? s.t - s.moveStart : -1;
        lidRoll = 105 * easedFraction(openT, .5, .25) - (closeT >= 0 ? 105 * easedFraction(closeT, .5, .25) : 0);
        if (s.phase === 'moving') { const m = s.t - s.moveStart; rise = 50 * easedFraction(m, 5); vibrate = Math.sin(m * Math.PI * 2 / .5) * 10 * (1 - m / 5); }
      }
      return { name: c.name, lid: c.lid, box: c.box, org: c.org, rubble: c.rubble, lidRoll, rise, vibrate, piecesVisible: !c.hidden || (active && s.phase === 'moving'), rubbleVisible: !c.rubbleHidden };
    });
    let floating = null;
    if (s && s.shown && ['cycling', 'joker', 'flyaway', 'offer'].includes(s.phase)) {
      const o = s.chest.org, up = BOX_FLOAT_HEIGHT * easedFraction(s.t, 3, 2, .9);
      let z = o.origin[2] + up;
      if (s.phase === 'offer') z -= BOX_FLOAT_HEIGHT * easedFraction(s.t - s.offerStart, BOX_GRAB_SECONDS, BOX_GRAB_SECONDS * .5);
      if (s.phase === 'flyaway' && s.t > s.flyStart) z += 500 * easedFraction(s.t - s.flyStart, 4, 3);
      const teddy = s.shown === 'zombie_teddybear';
      floating = { weapon: s.shown, origin: [o.origin[0], o.origin[1], z], angles: teddy ? o.angles.slice() : [o.angles[0], o.angles[1] + 90, o.angles[2]], dualWield: !teddy && weaponIsDualWield(s.shown) };
    }
    return { chests: list, floating, activeChest: chests[index].name, phase: s?.phase ?? 'idle' };
  }

  return {
    pool: boxPool, interactables, view, step,
    setPackAPunchWeapon(fn) { papWeapon = fn; },
    // Co-op: another player's spin, replayed from its description (only they can take it).
    replay(spin) {
      const chest = chests.find(c => c.name === spin?.chest); if (!chest || !Array.isArray(spin.names) || typeof spin.final !== 'string') return false;
      start(chest, { final: spin.final, names: spin.names.slice(0, 4), joker: !!spin.joker, next: spin.next && Array.isArray(spin.next.order) ? { order: spin.next.order.slice(), index: spin.next.index | 0 } : null, remote: true });
      return true;
    },
    // Co-op: the spinning player took the weapon.
    remoteTaken() { if (session?.remote && session.phase === 'offer') { finishPull(true); return true; } return false; },
    // Co-op: the host's chest order and active chest (array_randomize differs per peer).
    get order() { return { order: chests.map(c => c.name), active: chests[index].name, moves: level.chestMoves, accessed: level.chestAccessed }; },
    syncOrder({ order, active, moves, accessed } = {}) {
      if (session || !Array.isArray(order)) return false;
      const byName = new Map(chests.map(c => [c.name, c])), list = order.map(n => byName.get(n)).filter(Boolean);
      if (list.length !== chests.length) return false;
      for (const c of chests) { c.hidden = true; c.rubbleHidden = false; }
      chests = list; index = Math.max(0, chests.findIndex(c => c.name === active));
      chests[index].hidden = false; chests[index].rubbleHidden = true;
      if (Number.isInteger(moves)) level.chestMoves = moves; if (Number.isInteger(accessed)) level.chestAccessed = accessed;
      return true;
    },
    get state() { return { activeChest: chests[index].name, order: chests.map(c => c.name), chestAccessed: level.chestAccessed, chestMoves: level.chestMoves, moving: level.moving, phase: session?.phase ?? 'idle', shown: session?.shown ?? null, weaponString: session?.weaponString ?? null, final: session?.final ?? null, joker: session?.joker ?? false, fireSale: fireSale && !fireSale.ended ? Math.max(0, fireSale.until - now) : 0 }; },
    // level.chest_moves (the powerup script reads it, e.g. Fire Sale drops).
    get moves() { return level.chestMoves; },
    get fireSaleActive() { return !!fireSale && !fireSale.ended; },
    // start_fire_sale(seconds): show every other chest (was_temp) at 10 points.
    // A repeat restarts the timer ("powerup fire sale" endon), keeping temps.
    fireSale(seconds = 30) {
      if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Fire Sale needs a positive duration.');
      if (level.moving) return false;
      const temp = fireSale && !fireSale.ended ? fireSale.temp : new Set(), removing = fireSale?.removing ?? new Set();
      for (const c of chests) if (c !== chests[index] && (c.hidden || removing.has(c))) { removing.delete(c); temp.add(c); c.hidden = false; c.rubbleHidden = true; }
      fireSale = { until: now + seconds, temp, removing, ended: false };
      return true;
    },
    // Pool the weighted chooser would draw from for this player right now.
    eligible(ctx) { return filteredPool(ctx, true); },
  };
}
