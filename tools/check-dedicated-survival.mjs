import { fileURLToPath } from 'node:url';
import { loadDedicatedNativeArena } from '../runtime/dedicated/native-arena.mjs';
import { createDedicatedMatch, readDedicatedReceipt } from '../runtime/dedicated/match.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const mounted = await loadDedicatedNativeArena({ root, mode: 'zombies', mapId: 'zombie_theater' });
let seed = 7;
const fight = process.env.DEDICATED_FIGHT === '1';
const match = await createDedicatedMatch({ ...mounted, random: () => ((seed = seed * 16807 % 2147483647) / 2147483647), mode: 'zombies', mapId: 'zombie_theater', players: [{ id: 'qa', accountId: 'qa', name: 'QA' }] });
try {
  for (let tick = 0; tick < 60 * 180; tick++) {
    if (fight) {
      const s = match.snapshot(), p = s.players[0], eye = p.position.map((n, i) => n + (i === 2 ? p.eyeHeight : 0));
      const target = s.completedRounds ? null : s.zombies.actors.filter(z => !z.dead && !z.hidden).map(z => ({ z, head: z.pos.map((n, i) => n + (i === 2 ? 62 : 0)), distance: Math.hypot(...z.pos.map((n, i) => n - p.position[i])) })).sort((a, b) => a.distance - b.distance).find(t => mounted.arena.trace({ start: eye, end: t.head, mask: 0x2802831 }).fraction >= .99);
      const d = target?.head.map((n, i) => n - eye[i]);
      // Test bot sends the same controls as a browser, never health/damage or
      // kill commands. Stop fighting after a completed wave to test settlement.
      match.input('qa', { seq: tick, yaw: d ? Math.atan2(d[1], d[0]) : 0, pitch: d ? -Math.atan2(d[2], Math.hypot(d[0], d[1])) : 0,
        moveY: target && target.distance < 180 ? -1 : 0,
        ads: true, fire: !!target && tick % 12 === 0, melee: !!target && target.distance < 100 && tick % 36 === 0, reload: p.weapon.clip === 0 });
    } else if (tick < 65) match.input('qa', { seq: tick, moveY: tick < 60 ? 1 : 0, yaw: 0 });
    match.step();
    if (tick % 1800 === 0) { const s = match.snapshot(); console.log(JSON.stringify({ tick: s.tick, phase: s.phase, player: s.players.map(p => ({ health: p.health, pos: p.position })), zombies: s.zombies.actors })); }
    if (tick % 60 === 0 && match.snapshot().phase !== 'active') break;
  }
  const s = match.snapshot();
  console.log(JSON.stringify({ tick: s.tick, phase: s.phase, reason: s.reason, events: match.takeEvents().slice(-15) }));
  if (s.phase !== 'ended' || s.reason !== 'defeated') throw Error('Unattended survivor was not reached and defeated.');
  const receipt = readDedicatedReceipt(match.receipt());
  if (receipt.eligible || receipt.players[0].deaths !== 1 || receipt.ticks !== s.tick) throw Error('Native result receipt differs from the finished simulation.');
  if (fight && receipt.completedRounds < 1) throw Error('Test bot did not complete a native round.');
  if (fight && s.players[0].offhand.frag_grenade_zm !== 4) throw Error('Round two did not award the surviving player two grenades.');
  console.log(JSON.stringify({ receipt }));
} finally { match.dispose(); mounted.arena.dispose(); }
