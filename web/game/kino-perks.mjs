// Kino perks following maps/_zombiemode_perks.gsc (Wii revision):
// vending_trigger_think (Juggernog 2500, Speed Cola 3000, Double Tap 2000,
// Quick Revive 1500 or 500 solo; deny when owned or short of points),
// turn_*_on (machines need power except solo Quick Revive, which is lit from
// the start; models swap to their _on versions one network frame apart),
// perk_give_bottle_begin/end (the gun drops, the bottle is raised, then the
// gun comes back; the perk is set afterwards), solo Quick Revive lives (one
// per purchase, trigger off while a life is held, the machine leaves after the
// third) and the perk effects that exist without zombies:
//  - specialty_armorvest: SetMaxHealth(zombie_perk_juggernaut_health = 160)
//  - specialty_fastreload: reload times x perk_weapReloadMultiplier (0.5) and
//    the perk path of replace_chunk for barrier boards
//  - specialty_rof: fire time x perk_weapRateMultiplier (0.75)
// The two multipliers are the retail Wii Dvar_RegisterFloat defaults read
// from the REL (constant block 0x80D11F78: +12 = 0.5, +16 = 0.75).
// Native bottle/viewhands and sound notifies are presented by the game adapter.

export const PERK_RELOAD_MULTIPLIER = 0.5;
export const PERK_RATE_MULTIPLIER = 0.75;
export const JUGGERNAUT_HEALTH = 160;
// Prone bonus (PLAYABLE-MILESTONE.md "Borrowed values"): not in the Wii
// scripts; the console/PC behaviour gives 100 points once per machine per game
// for going prone at a perk machine. Distance is our approximation.
export const PRONE_BONUS_POINTS = 100;
export const PRONE_BONUS_RADIUS = 64;
export const PERKS = Object.freeze({
  specialty_armorvest: { name: 'Juggernog', short: 'JUG', cost: 2500, machine: 'jugg', bottle: 'zombie_perk_bottle_jugg', order: 1 },
  specialty_quickrevive: { name: 'Quick Revive', short: 'QR', cost: 1500, soloCost: 500, machine: 'revive', bottle: 'zombie_perk_bottle_revive', order: 0 },
  specialty_fastreload: { name: 'Speed Cola', short: 'SPD', cost: 3000, machine: 'sleight', bottle: 'zombie_perk_bottle_sleight', order: 2 },
  specialty_rof: { name: 'Double Tap', short: 'DT', cost: 2000, machine: 'doubletap', bottle: 'zombie_perk_bottle_doubletap', order: 3 },
});

export function createPerks({ map, stats, power, solo = true, bottleReady = () => true, player = { health: 100, maxHealth: 100, lives: 0 } }) {
  const owned = new Set();
  let soloLivesGiven = 0, drinking = null, t = 0, reviveLeaving = null;
  const machines = map.perks.map(p => ({ ...p, info: PERKS[p.perk] })).filter(m => m.info);
  const bottleSeconds = name => (stats[name]?.firstRaiseTime || stats[name]?.raiseTime || 0) / 1000;
  const powered = m => m.perk === 'specialty_quickrevive' && solo ? true : power.on && power.perkOn(m.info.order);
  const cost = m => m.perk === 'specialty_quickrevive' && solo ? m.info.soloCost : m.info.cost;
  const reviveGone = () => reviveLeaving && t >= reviveLeaving.at + 2 + 3;

  const proneClaimed = new Set();
  function step(dt, ctx) {
    t += dt;
    const p = ctx.player;
    if (p?.stance === 'prone' && ctx.economy) for (const m of machines) {
      if (proneClaimed.has(m.perk) || (m.perk === 'specialty_quickrevive' && reviveGone())) continue;
      const o = m.machine.origin;
      if (Math.hypot(p.position[0] - o[0], p.position[1] - o[1]) <= PRONE_BONUS_RADIUS && Math.abs(p.position[2] - o[2]) <= 48) {
        proneClaimed.add(m.perk); ctx.economy.add(PRONE_BONUS_POINTS); ctx.onProneBonus?.(m.perk);
      }
    }
    if (drinking && !ctx.inventory.drinking && ctx.inventory.state.phase !== 'raising') {
      // perk_give_bottle_end has raised the gun again: SetPerk and its effect.
      const perk = drinking.perk; drinking = null; owned.add(perk);
      if (perk === 'specialty_armorvest') { player.maxHealth = JUGGERNAUT_HEALTH; player.health = Math.min(player.health, player.maxHealth); }
      if (perk === 'specialty_quickrevive' && solo) { player.lives = 1; soloLivesGiven++; if (soloLivesGiven >= 3) reviveLeaving = { at: t }; }
      ctx.inventory.setPerkScales({ reload: owned.has('specialty_fastreload') ? PERK_RELOAD_MULTIPLIER : 1, rate: owned.has('specialty_rof') ? PERK_RATE_MULTIPLIER : 1 });
    }
  }

  const interactables = machines.map(m => ({
    kind: 'perk', perk: m.perk, label: m.info.name, origin: m.origin, radius: 128, minFacing: .5,
    // check_player_has_perk / solo_revive_buy_trigger_move hide the trigger.
    enabled: () => !owned.has(m.perk) && !(m.perk === 'specialty_quickrevive' && solo && (player.lives > 0 || soloLivesGiven >= 3)),
    hint() { return powered(m) ? `Press E to buy ${m.info.name} [Cost: ${cost(m)}]` : 'You must turn on the power first!'; },
    use(ctx) {
      if (!powered(m)) return { bought: false, reason: 'need_power' };
      if (drinking || ctx.inventory.drinking) return { bought: false, reason: 'busy' };
      if (owned.has(m.perk)) return { bought: false, reason: 'owned' };
      const seconds = bottleSeconds(m.info.bottle);
      if (!Number.isFinite(seconds) || seconds <= 0) return { bought: false, reason: 'unavailable' };
      // Never charge points for an invisible/failed bottle asset.
      if (!bottleReady(m.info.bottle)) return { bought: false, reason: 'bottle_loading' };
      if (!ctx.economy.spend(cost(m))) return { bought: false, reason: 'no_money' };
      drinking = { perk: m.perk }; ctx.inventory.drink(seconds, { weapon: m.info.bottle });
      return { bought: true, kind: 'perk', perk: m.perk, cost: cost(m) };
    },
  }));

  function view() {
    return machines.map(m => {
      let origin = m.machine.origin, visible = true;
      if (m.perk === 'specialty_quickrevive' && reviveLeaving) {
        // revive_solo_fx: wait 2 s, MoveTo(+40, 3 s) with vibrate, then deleted.
        const k = Math.min(1, Math.max(0, (t - reviveLeaving.at - 2) / 3));
        origin = [origin[0], origin[1], origin[2] + 40 * k]; visible = !reviveGone();
      }
      return { perk: m.perk, model: `zombie_vending_${m.info.machine}${powered(m) ? '_on' : ''}`, origin, angles: m.machine.angles, visible };
    });
  }
  function grant(perk) {
    if (!PERKS[perk] || owned.has(perk)) return false;
    owned.add(perk);
    if (perk === 'specialty_armorvest') { player.maxHealth = JUGGERNAUT_HEALTH; player.health = player.maxHealth; }
    if (perk === 'specialty_quickrevive' && solo && player.lives < 1) player.lives = 1;
    return true;
  }

  return {
    interactables, step, view, player,
    has: perk => owned.has(perk),
    // Instant PiLL rewards intentionally bypass a cabinet purchase and bottle
    // animation, but use this same ownership/max-health state.
    grantAll() { let count = 0; for (const perk of Object.keys(PERKS)) if (grant(perk)) count++; return count; },
    grantRandom(random = Math.random) { const choices = Object.keys(PERKS).filter(perk => !owned.has(perk)); if (!choices.length) return null; const perk = choices[Math.floor(random() * choices.length)]; return grant(perk) ? perk : null; },
    // perk_think on player_downed: UnsetPerk for every perk, maxhealth 100;
    // in solo a held Quick Revive life is spent on the self revive.
    playerDowned(ctx) {
      const selfRevive = solo && player.lives > 0;
      drinking = null;
      ctx?.inventory.cancelDrink?.();
      owned.clear(); player.maxHealth = 100; player.health = Math.min(player.health, 100); if (selfRevive) player.lives = 0;
      ctx?.inventory.setPerkScales({ reload: 1, rate: 1 });
      return { selfRevive };
    },
    get owned() { return [...owned].sort((a, b) => PERKS[a].order - PERKS[b].order); },
    get reviveMachineGone() { return reviveGone(); },
    get state() { return { owned: [...owned], drinking: drinking?.perk ?? null, health: player.health, maxHealth: player.maxHealth, lives: player.lives, soloLivesGiven, proneBonus: [...proneClaimed] }; },
  };
}
