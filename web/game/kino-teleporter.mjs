// Kino teleporter following zombie_theater_teleporter.gsc (Wii revision),
// data in build/kino-map.json teleporter:
//  - after power: use the stage core (ZOMBIE_THEATER_START_CORE ->
//    core_linked), then the foyer link pad (teleporter_linked, cable on);
//  - using the core while linked: teleport_cost 0, SetTransported(1.8),
//    teleport_nuke(300) at the pad, then the projection room
//    (projroom_teleport_player*) for wait(30);
//  - randomint(100) > 24: the bonus room (ee_teleport_player*) for 4 s;
//  - then back to the foyer (theater_teleport_player*), ZOMBIE_TELEPORT_COOLDOWN
//    wait(90) and both link flags cleared (a relink is needed every time).
// teleport_start / teleport_end go to the AI (POIs + pad nuke on its side).
export function createTeleporter({ map, power, random = Math.random }) {
  const T = map.teleporter;
  if (!T) throw new Error('Original Kino teleporter data is missing (rebuild build/kino-map.json).');
  let coreLinked = false, padLinked = false, phase = 'idle', timer = 0, time = 0, route = null;
  const events = [];
  const emit = (name, data = {}) => events.push({ name, data });
  const at = (list, i = 0) => list[i % list.length];

  const core = {
    kind: 'teleporter', label: 'Teleporter core', origin: T.core.origin, radius: 110, minFacing: .3,
    enabled: () => phase === 'idle' || phase === 'cooldown' || !coreLinked || !padLinked,
    hint() {
      if (!power.on) return 'You must turn on the power first!';
      if (phase === 'cooldown') return 'The teleporter is cooling down';
      if (phase !== 'idle') return '';
      if (!coreLinked) return 'Press E to start the teleporter core';
      if (!padLinked) return 'Link the teleporter pad in the foyer';
      return 'Press E to use the teleporter';
    },
    use() {
      if (!power.on) return { bought: false, reason: 'need_power' };
      if (phase !== 'idle') return { bought: false, reason: 'busy' };
      if (!coreLinked) { coreLinked = true; emit('teleporter_core_linked'); return { bought: true, kind: 'teleporter', step: 'core' }; }
      if (!padLinked) return { bought: false, reason: 'unavailable' };
      phase = 'transport'; timer = T.delay; emit('teleport_start', { pad: T.core.origin.slice() });
      return { bought: true, kind: 'teleporter', step: 'teleport', cost: T.cost };
    },
  };
  const pad = {
    kind: 'teleporter-pad', label: 'Teleporter pad', origin: T.linkPad.origin, radius: 96, minFacing: .3,
    enabled: () => power.on && coreLinked && !padLinked && phase === 'idle',
    hint() { return 'Press E to link the teleporter pad'; },
    use() {
      if (!power.on || !coreLinked || padLinked || phase !== 'idle') return { bought: false, reason: 'unavailable' };
      padLinked = true; emit('teleporter_linked'); return { bought: true, kind: 'teleporter', step: 'link' };
    },
  };

  // teleportPlayer(origin, angles) moves the local player; called once per stage.
  function step(dt, { teleportPlayer = () => {} } = {}) {
    time += dt;
    if (phase === 'idle') return drain();
    timer -= dt;
    if (timer > 0) return drain();
    if (phase === 'transport') { const d = at(T.projection); teleportPlayer(d.origin, d.angles); phase = 'projection'; timer = T.projectionSeconds; route = random() * 100 > 100 - T.bonusChance ? 'bonus' : 'theater'; }
    else if (phase === 'projection' && route === 'bonus' && T.bonus.length) { const d = at(T.bonus); teleportPlayer(d.origin, d.angles); phase = 'bonus'; timer = T.bonusSeconds; emit('teleport_bonus_room', { origin: d.origin.slice() }); }
    else if (phase === 'projection' || phase === 'bonus') { const d = at(T.theater); teleportPlayer(d.origin, d.angles); phase = 'cooldown'; timer = T.cooldown; emit('teleport_end', {}); }
    else if (phase === 'cooldown') { phase = 'idle'; timer = 0; coreLinked = false; padLinked = false; emit('teleporter_ready', {}); }
    return drain();
  }
  function drain() { return events.splice(0); }

  return {
    interactables: [core, pad], step,
    get teleporting() { return phase === 'transport' || phase === 'projection' || phase === 'bonus'; },
    get state() { return { phase, timer: +timer.toFixed(2), coreLinked, padLinked, route }; },
  };
}
