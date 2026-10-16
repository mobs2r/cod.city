// Kino power switch and Pack-a-Punch.
// Power follows maps/zombie_theater.gsc electric_switch / wait_for_power:
// the handle rolls -90 over 0.3 s, then (Wii revision) revive, juggernog,
// sleight, doubletap and Pack_A_Punch_on are notified one network frame apart.
// Pack-a-Punch follows maps/_zombiemode_perks.gsc vending_weapon_upgrade,
// third_person_weapon_upgrade, wait_for_player_to_take and do_knuckle_crack:
// 5000 points, the held weapon is taken, the knuckle crack occupies the
// player, the gun slides in, the upgraded gun comes out after ~4.35 s and
// slides back over level.packapunch_timeout (15 s); if not taken it is lost.
// Sounds, FX, the wait flag and the jingle are not reproduced.
import { easedFraction, weaponIsDualWield } from './kino-box.mjs';

const NETWORK_FRAME = .05;
const KNUCKLE_CRACK = 'zombie_knuckle_crack';

function anglesToForward([pitch, yaw]) {
  const p = pitch * Math.PI / 180, y = yaw * Math.PI / 180;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
}

export function createKinoPower(map) {
  let on = false, t = 0, onAt = Infinity;
  const listeners = [];
  return {
    get on() { return on; },
    get packAPunchOn() { return t >= onAt + 5 * NETWORK_FRAME; },
    // Perk notifies in wait_for_power order (each one network frame later).
    perkOn(index) { return t >= onAt + (index + 1) * NETWORK_FRAME; },
    onPower(fn) { listeners.push(fn); },
    step(dt) { t += dt; },
    handleRoll() { return on ? -90 * easedFraction(t - (onAt - .3), .3) : 0; },
    interactable: {
      kind: 'power', label: 'Power switch', origin: map.power.origin, radius: 80, minFacing: .3,
      enabled: () => !on,
      hint: () => 'Press E to activate the power',
      use() { if (on) return { bought: false, reason: 'busy' }; on = true; onAt = t + .3; listeners.forEach(fn => fn()); return { bought: true, kind: 'power' }; },
    },
  };
}

export function createPackAPunch({ map, stats, power, equippable = () => true, displayName = n => n }) {
  const pap = map.packAPunch, machine = pap.machine;
  const includes = new Set(Object.keys(map.weapons));
  const upgrades = new Map(Object.entries(map.weapons).filter(([, w]) => w.upgrade).map(([n, w]) => [n, w.upgrade]));
  const upgraded = new Set(upgrades.values());
  // origin = perk_machine.origin + (0,0,35), angles = perk_machine.angles + (0,90,0).
  const origin = [machine.origin[0], machine.origin[1], machine.origin[2] + 35], angles = [machine.angles[0], machine.angles[1] + 90, machine.angles[2]];
  const forward = anglesToForward(angles), interact = origin.map((n, i) => n - forward[i] * 25);
  const crackSeconds = ((stats[KNUCKLE_CRACK]?.firstRaiseTime || stats[KNUCKLE_CRACK]?.raiseTime || 0) / 1000);
  let job = null;

  function step(dt) {
    if (!job) return;
    job.t += dt;
    if (job.phase === 'working' && job.t >= 4.35) { job.phase = 'offer'; job.offerStart = job.t; }
    else if (job.phase === 'offer' && job.t >= job.offerStart + pap.timeout) { job = null; } // pap_timeout: the weapon is lost
  }

  const interactable = {
    kind: 'pack-a-punch', label: 'Pack-a-Punch', origin: pap.origin, radius: 80, minFacing: .3,
    hint(ctx) {
      if (!power.packAPunchOn) return 'You must turn on the power first!';
      if (job?.phase === 'working') return '';
      if (job?.phase === 'offer') return `Press E to take ${displayName(job.upgrade)}`;
      const current = ctx.inventory.current?.name;
      if (current && upgrades.has(current) && !equippable(upgrades.get(current))) return `Pack-a-Punch [Cost: ${pap.cost}] · upgraded ${displayName(current)} model not decoded yet`;
      return `Press E to Pack-a-Punch [Cost: ${pap.cost}]`;
    },
    use(ctx) {
      if (!power.packAPunchOn) return { bought: false, reason: 'need_power' };
      if (job?.phase === 'offer') {
        // wait_for_player_to_take: weapon_give when two primaries are held,
        // otherwise GiveWeapon + GiveStartAmmo; then SwitchToWeapon.
        if (ctx.inventory.giveUpgrade) ctx.inventory.giveUpgrade(job.upgrade, job.slotsBefore); else ctx.inventory.give(job.upgrade);
        ctx.inventory.switchTo?.(job.upgrade);
        const weapon = job.upgrade; job = null; return { bought: true, kind: 'pap-weapon', weapon };
      }
      if (job) return { bought: false, reason: 'busy' };
      const current = ctx.inventory.current?.name, phase = ctx.inventory.state.phase;
      // can_buy_weapon / is_weapon_upgraded / zombie_include_weapons checks.
      if (!current || phase === 'occupied' || upgraded.has(current) || !includes.has(current) || !upgrades.has(current) || current === 'claymore_zm') return { bought: false, reason: 'cannot_upgrade' };
      const upgrade = upgrades.get(current);
      if (!equippable(upgrade) || !stats[upgrade]) return { bought: false, reason: 'unavailable' };
      if (!ctx.economy.spend(pap.cost)) return { bought: false, reason: 'no_money' };
      const slotsBefore = ctx.inventory.weapons?.length;
      ctx.inventory.take(current); ctx.inventory.occupy(crackSeconds);
      job = { weapon: current, upgrade, slotsBefore, t: 0, phase: 'working' };
      return { bought: true, kind: 'pap', cost: pap.cost, weapon: current };
    },
  };

  // third_person_weapon_upgrade presentation.
  function view() {
    const machineModel = power.packAPunchOn ? 'zombie_vending_packapunch_on' : 'zombie_vending_packapunch';
    if (!job) return { machine: { model: machineModel, origin: machine.origin, angles: machine.angles }, gun: null };
    const t = job.t, lerp = (a, b, f) => a.map((n, i) => n + (b[i] - n) * f);
    let gun = null;
    const out = [angles[0], angles[1] + 90, angles[2]];
    if (t < .85) {
      // Spawned with the player's angles (approximated as 0,0,0 here), RotateTo(angles+(0,90,0), .35),
      // then MoveTo(origin, .5) after .5 s; deleted at .85 s.
      gun = { weapon: job.weapon, origin: t < .5 ? interact : lerp(interact, origin, Math.min(1, (t - .5) / .5)), angles: lerp([0, 0, 0], out, Math.min(1, t / .35)) };
    } else if (t >= 3.85) {
      const at = job.phase === 'offer' ? lerp(interact, origin, easedFraction(t - job.offerStart, pap.timeout)) : lerp(origin, interact, Math.min(1, (t - 3.85) / .5));
      gun = { weapon: job.upgrade, origin: at, angles: out };
    }
    if (gun) gun.dualWield = weaponIsDualWield(gun.weapon);
    return { machine: { model: machineModel, origin: machine.origin, angles: machine.angles }, gun };
  }

  return { interactable, step, view, get currentWeapon() { return job?.weapon ?? null; }, get state() { return job ? { phase: job.phase, weapon: job.weapon, upgrade: job.upgrade, t: job.t } : { phase: 'idle' }; }, crackSeconds };
}
