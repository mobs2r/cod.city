// Kino wall weapons (chalk buys) following maps/_zombiemode_weapons.gsc:
// weapon_spawn_think / weapon_give / ammo_give. Positions and costs come from
// build/kino-map.json (original MapEnts + GSC + mp/zombiemode.csv).
//  - not owned: pay cost, weapon_give (replaces the held gun when both slots
//    are full; grenades/claymore are offhand), GiveStartAmmo, switch to it;
//  - owned: pay ammo cost (4500 if the upgrade is held) only while the stock
//    is below WeaponStartAmmo, then GiveStartAmmo.
export const UPGRADED_AMMO_COST = 4500;
const OFFHAND = new Set(['frag_grenade_zm', 'claymore_zm']);
// Decoding a model does not implement its projectile or wonder-weapon
// combat. Keep these newly exported previews out of rolls until their
// distinct authoritative mechanics are wired, rather than firing bullets.
export function zombieWeaponEquippable(stats, id) {
  if (/^(thundergun|crossbow_explosive)(_|$)/.test(id)) return false;
  return !!stats[id] && (id === 'frag_grenade_zm' || id === 'zombie_cymbal_monkey' || stats[id].viewmodelRig === true);
}

export async function loadKinoMap(fetcher = fetch) {
  const response = await fetcher('/build/kino-map.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Original Kino buyables are not built. Run node tools/build-kino-map.mjs.');
  const map = await response.json();
  if (map?.schemaVersion !== 1 || map.status !== 'original-kino-buyables' || map.gameplayReady !== false || !Array.isArray(map.wallBuys)) throw new Error('Invalid original Kino buyables.');
  return map;
}

export function createOffhand(stats) {
  const counts = new Map();
  let awardedRound = 0;
  return {
    count(name) { return counts.get(name) ?? 0; },
    has(name) { return counts.has(name); },
    giveStart(name) { counts.set(name, stats[name]?.startRounds ?? stats[name]?.startAmmo ?? 0); },
    // _zombiemode.gsc round_start: equip frags at zero, then the first
    // award_grenades_for_survivors grants two. Network snapshots can repeat.
    equipFrags() { counts.set('frag_grenade_zm', 0); },
    awardRound(round, { survivor = true } = {}) {
      if (!survivor || !Number.isSafeInteger(round) || round <= awardedRound) return 0;
      awardedRound = round;
      // _zombiemode_claymore::give_claymores_after_rounds resets the
      // purchased equipment to two; it is not an ever-growing stockpile.
      if (counts.has('claymore_zm')) counts.set('claymore_zm', 2);
      const name = 'frag_grenade_zm', before = this.count(name);
      const maximum = stats[name]?.maxRounds ?? stats[name]?.maxAmmo ?? 4;
      const next = Math.min(maximum, before + 2);
      counts.set(name, next);
      return next - before;
    },
    belowMax(name) { return this.count(name) < (stats[name]?.maxRounds ?? stats[name]?.maxAmmo ?? 0); },
    // One throw: false when none is left (the weapon stays held at 0, as in the original).
    use(name) { const n = counts.get(name) ?? 0; if (n <= 0) return false; counts.set(name, n - 1); return true; },
    // GiveMaxAmmo on each held offhand (full_ammo_powerup walks GetWeaponsList).
    maxAmmo() { for (const name of counts.keys()) counts.set(name, stats[name]?.maxRounds ?? stats[name]?.maxAmmo ?? counts.get(name)); return [...counts.keys()]; },
    get all() { return Object.fromEntries(counts); },
  };
}

export function createWallBuys(map, { displayName = name => name, equippable = () => true } = {}) {
  return map.wallBuys.map(buy => {
    if (buy.kind === 'claymore') return {
      kind: 'wall-buy', weapon: buy.weapon, origin: buy.origin, radius: 72, minFacing: .35, label: `${displayName(buy.weapon)} wall buy`,
      hint({ offhand }) { return offhand.has(buy.weapon) ? 'Claymores owned · 4 to place · two each round' : `Press E to buy Claymores [Cost: ${buy.cost}]`; },
      use({ offhand, economy }) {
        if (offhand.has(buy.weapon)) return { bought: false, reason: 'already_owned' };
        if (!equippable(buy.weapon)) return { bought: false, reason: 'unavailable' };
        if (!economy.spend(buy.cost)) return { bought: false, reason: 'no_money' };
        offhand.giveStart(buy.weapon);
        return { bought: true, kind: 'weapon', cost: buy.cost };
      },
    };
    if (buy.kind === 'melee') return {
      kind: 'wall-buy', weapon: buy.weapon, origin: buy.origin, radius: 72, minFacing: .35, label: `${displayName(buy.weapon)} wall buy`,
      hint({ inventory }) { return inventory.meleeWeapon === buy.weapon ? `${displayName(buy.weapon)} equipped` : `Press E to buy ${displayName(buy.weapon)} [Cost: ${buy.cost}]`; },
      use({ inventory, economy }) {
        if (inventory.meleeWeapon === buy.weapon) return { bought: false, reason: 'already_owned' };
        if (!equippable(buy.weapon)) return { bought: false, reason: 'unavailable' };
        if (!economy.spend(buy.cost)) return { bought: false, reason: 'no_money' };
        inventory.setMeleeWeapon(buy.weapon);
        return { bought: true, kind: 'melee', cost: buy.cost };
      },
    };
    const info = map.weapons[buy.weapon], upgrade = info?.upgrade ?? null, name = displayName(buy.weapon);
    const offhand = OFFHAND.has(buy.weapon);
    const owned = ({ inventory, offhand: hands }) => offhand ? hands.has(buy.weapon) : inventory.has(buy.weapon) || (upgrade && inventory.has(upgrade));
    const ammoCost = ({ inventory }) => !offhand && upgrade && inventory.has(upgrade) ? UPGRADED_AMMO_COST : buy.ammoCost;
    return {
      kind: 'wall-buy', weapon: buy.weapon, origin: buy.origin, radius: 72, minFacing: .35, label: `${name} wall buy`,
      hint(ctx) {
        if (!equippable(buy.weapon)) return `${name} [Cost: ${buy.cost}] · original first-person model not decoded yet`;
        return owned(ctx) ? (offhand ? `Press E to buy ${name} [Cost: ${buy.ammoCost}]` : `Press E to buy ammo for ${name} [Cost: ${ammoCost(ctx)}]`) : `Press E to buy ${name} [Cost: ${buy.cost}]${offhand ? '' : ` · Ammo [Cost: ${buy.ammoCost}]`}`;
      },
      use(ctx) {
        const { inventory, economy, offhand: hands } = ctx;
        if (!equippable(buy.weapon)) return { bought: false, reason: 'unavailable' };
        if (!owned(ctx)) {
          if (!economy.spend(buy.cost)) return { bought: false, reason: 'no_money' };
          const acquired = offhand ? hands.giveStart(buy.weapon) : inventory.acquire ? inventory.acquire(buy.weapon, { grenade: ctx.grenade }) : inventory.give(buy.weapon);
          return { bought: true, kind: 'weapon', cost: buy.cost, ...(acquired?.carry ? { carry: acquired.carry } : {}) };
        }
        const cost = ammoCost(ctx), held = upgrade && inventory.has(upgrade) ? upgrade : buy.weapon;
        const wantsAmmo = offhand ? hands.belowMax(buy.weapon) : inventory.stockBelowStart(held);
        if (!wantsAmmo) return { bought: false, reason: 'ammo_full' };
        if (!economy.spend(cost)) return { bought: false, reason: 'no_money' };
        if (offhand) hands.giveStart(buy.weapon); else inventory.giveStartAmmo(held);
        return { bought: true, kind: 'ammo', cost };
      },
    };
  });
}
