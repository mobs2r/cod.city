// Player gun drops. The dedicated server owns this list. On the matchmaking
// relay the host runs the same rules, with the limits noted on createPlayerGunDrops.
// Physics, ammo and paint are ours: a tossed rigid body, not a port of another game's drop code.

export const GUN_DROP_CAP = 24;
export const GUN_DROP_TTL = 60;
export const GUN_DROP_FADE = 1.5;
export const GUN_WALK_RADIUS = 44;
export const GUN_AIM_RADIUS = 96;
export const GUN_AIM_DOT = 0.72;
export const GUN_REST = 8;
const GRAVITY = 800;
const BOUNCE = 0.34;
const FRICTION = 0.62;
const STOP_SPEED = 36;
const ROUND_MODES = new Set(['sd', 'zombies', 'survival', 'survival_coop', 'director']);
const WEAPON_ID = /^[a-z0-9_]{1,48}$/i;
const GUN_ID = /^g[1-9][0-9]{0,8}$/;

const finite = n => typeof n === 'number' && Number.isFinite(n);
const vec3 = value => Array.isArray(value) && value.length >= 3 && [0, 1, 2].every(i => finite(value[i])) ? [value[0], value[1], value[2]] : null;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const add = (a, b, s = 1) => a.map((n, i) => n + b[i] * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = v => Math.hypot(v[0], v[1], v[2]);
const norm = v => { const l = len(v) || 1; return v.map(n => n / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function normalizeCosmetic(value, fallback = 'standard') {
  const finish = typeof value?.finish === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value.finish) ? value.finish : fallback;
  const seed = finite(value?.seed) ? clamp(Math.round(value.seed), 0, 1000) : 0;
  const wear = finite(value?.wear) ? clamp(value.wear, 0, 1) : 0;
  return { finish, seed, wear };
}

// Full hands, or a gun you already carry, needs the Use prompt. An open slot
// takes the gun by walking over it, so it stays quiet.
export function gunAimPrompt(records, eye, forward, heldNames = [], slotCount = 2) {
  const look = lookAtGun(records, eye, forward);
  if (!look) return '';
  const held = Array.isArray(heldNames) ? heldNames : [];
  if (held.length < slotCount && !held.includes(look.weapon)) return '';
  return `Swap for ${gunDropLabel(look.weapon)}`;
}

export function gunDropLabel(weapon) {
  const name = String(weapon ?? 'gun').replace(/_(mp|zm)$/i, '').replace(/_/g, ' ');
  return name.replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

// Per-mode rule. New modes pass dropDespawn and timerSeconds themselves.
export function dropDespawnPolicy(mode, override = null) {
  const chosen = override?.dropDespawn === 'roundEnd' || override?.dropDespawn === 'timer'
    ? override.dropDespawn
    : ROUND_MODES.has(mode) ? 'roundEnd' : 'timer';
  const timerSeconds = finite(override?.timerSeconds) ? clamp(override.timerSeconds, 1, 600) : GUN_DROP_TTL;
  return { dropDespawn: chosen, timerSeconds };
}

export function viewForward(yaw = 0, pitch = 0) {
  const cp = Math.cos(pitch);
  return [cp * Math.cos(yaw), cp * Math.sin(yaw), -Math.sin(pitch)];
}

export function eyeThrow(pose, { speed = 160, lift = 70, offset = 18 } = {}) {
  const forward = vec3(pose?.forward) ?? viewForward(pose?.yaw ?? 0, pose?.pitch ?? 0);
  const position = vec3(pose?.position) ?? [0, 0, 0];
  const eye = [position[0], position[1], position[2] + (finite(pose?.eyeHeight) ? pose.eyeHeight : 60)];
  return {
    origin: add(eye, forward, offset),
    velocity: [forward[0] * speed, forward[1] * speed, forward[2] * speed + lift],
    yaw: Math.atan2(forward[1], forward[0]),
    forward,
  };
}

// Same toss as a manual drop, starting at the hands instead of the camera.
export function handsThrow(pose, index = 0) {
  const forward = vec3(pose?.forward) ?? viewForward(pose?.yaw ?? 0, pose?.pitch ?? 0);
  const position = vec3(pose?.position) ?? [0, 0, 0];
  const yaw = Math.atan2(forward[1], forward[0]);
  const right = [Math.sin(yaw), -Math.cos(yaw), 0];
  const height = Math.min(46, (finite(pose?.eyeHeight) ? pose.eyeHeight : 60) * 0.62);
  const side = (index - 0.5) * 10;
  return {
    origin: [position[0] + forward[0] * 12 + right[0] * side, position[1] + forward[1] * 12 + right[1] * side, position[2] + height],
    velocity: [forward[0] * 55 + right[0] * 18, forward[1] * 55 + right[1] * 18, 48],
    yaw, forward,
  };
}

function layFlat(normal, yaw) {
  const up = norm(normal ?? [0, 0, 1]);
  const tilt = Math.atan2(Math.hypot(up[0], up[1]), up[2]);
  return [Math.PI / 2 - tilt, yaw, 0];
}

function roundVec(v) {
  return v.map(n => Math.round(n * 100) / 100);
}

export function normalizeGunRecord(value) {
  if (!value || typeof value !== 'object') return null;
  if (!WEAPON_ID.test(value.weapon ?? '')) return null;
  const clip = Number(value.clip), stock = Number(value.stock);
  if (!Number.isInteger(clip) || clip < 0 || clip > 999 || !Number.isInteger(stock) || stock < 0 || stock > 9999) return null;
  const cosmetic = normalizeCosmetic(value.cosmetic ?? value);
  return { weapon: value.weapon, clip, stock, cosmetic };
}

function miss() { return { fraction: 1, startSolid: false, normal: [0, 0, 1] }; }

function integrate(body, dt, trace) {
  if (body.settled) return;
  body.velocity[2] -= GRAVITY * dt;
  const end = add(body.origin, body.velocity, dt);
  let hit = miss();
  try { hit = trace?.({ start: body.origin.slice(), end, mins: [-3, -3, -3], maxs: [3, 3, 3], mask: 1 }) ?? miss(); }
  catch { hit = miss(); }
  const normal = vec3(hit?.normal) ?? [0, 0, 1];
  if (hit?.startSolid) {
    body.origin[2] += 8;
    if (body.velocity[2] < 0) body.velocity[2] *= -0.2;
    return;
  }
  const fraction = finite(hit?.fraction) ? clamp(hit.fraction, 0, 1) : 1;
  if (fraction < 1) {
    body.origin = add(body.origin, body.velocity, dt * fraction).map((n, i) => n + normal[i] * 0.35);
    const approach = dot(body.velocity, normal);
    if (approach < 0) body.velocity = body.velocity.map((v, i) => v - (1 + BOUNCE) * approach * normal[i]);
    if (normal[2] > 0.55) {
      body.velocity[0] *= 1 - FRICTION;
      body.velocity[1] *= 1 - FRICTION;
      if (len(body.velocity) < STOP_SPEED) {
        body.velocity = [0, 0, 0];
        body.origin = add(body.origin, normal, GUN_REST);
        body.angles = layFlat(normal, body.yaw);
        body.settled = true;
        return;
      }
    }
  } else body.origin = end;
  body.spin += dt;
  body.angles = [body.spin * 7, body.yaw, body.spin * 5];
}

export function createGunDropWorld({ policy = dropDespawnPolicy('tdm'), trace = () => miss(), cap = GUN_DROP_CAP, random = Math.random } = {}) {
  const rule = dropDespawnPolicy(policy.dropDespawn === 'roundEnd' ? 'sd' : 'tdm', policy);
  const live = new Map();
  let next = 0, time = 0;
  const record = body => ({
    id: body.id, weapon: body.gun.weapon, clip: body.gun.clip, stock: body.gun.stock,
    finish: body.gun.cosmetic.finish, seed: body.gun.cosmetic.seed, wear: body.gun.cosmetic.wear,
    cosmetic: { ...body.gun.cosmetic }, origin: roundVec(body.origin), angles: roundVec(body.angles),
    velocity: roundVec(body.velocity), fade: body.fade, settled: body.settled, owner: body.owner,
    quiet: time < (body.quietUntil ?? 0),
  });
  function evict() { while (live.size >= cap) live.delete(live.keys().next().value); }
  function fadeOf(body) {
    if (rule.dropDespawn !== 'timer') return 0;
    const remain = rule.timerSeconds - (time - body.born);
    const window = Math.min(GUN_DROP_FADE, rule.timerSeconds * 0.25);
    return remain < window ? clamp(1 - remain / window, 0, 1) : 0;
  }
  return {
    get policy() { return { ...rule }; },
    get time() { return time; },
    snapshot() { return [...live.values()].map(record); },
    launch(spec, gun, { owner = null, quiet = 0.45 } = {}) {
      const payload = normalizeGunRecord(gun);
      const origin = vec3(spec?.origin), velocity = vec3(spec?.velocity);
      if (!payload || !origin || !velocity) return null;
      evict();
      const id = `g${++next}`;
      const yaw = finite(spec?.yaw) ? spec.yaw : Math.atan2(velocity[1], velocity[0]);
      const spin = (random() * 2 - 1) * 0.8;
      live.set(id, {
        id, gun: payload, owner, origin: origin.slice(), velocity: velocity.slice(), yaw, spin,
        angles: [spin, yaw, spin * 0.6], settled: false, born: time, fade: 0, quietUntil: time + Math.max(0, quiet),
      });
      return id;
    },
    nearby(position) {
      const p = vec3(position);
      if (!p) return [];
      return [...live.values()].filter(body => Math.hypot(body.origin[0] - p[0], body.origin[1] - p[1]) <= GUN_WALK_RADIUS && Math.abs(body.origin[2] - p[2]) <= 64).map(record);
    },
    aimed(eye, forward, { radius = GUN_AIM_RADIUS, dotMin = GUN_AIM_DOT } = {}) {
      const start = vec3(eye), dir = vec3(forward);
      if (!start || !dir) return null;
      const facing = norm(dir);
      let best = null, score = dotMin;
      for (const body of live.values()) {
        const to = add(body.origin, start, -1);
        const dist = len(to);
        if (dist > radius || dist < 1) continue;
        const aim = dot(norm(to), facing);
        if (aim <= score) continue;
        let blocked = false;
        try {
          const sight = trace({ start, end: body.origin.slice(), mask: 1 });
          blocked = !!(sight && (sight.startSolid || (finite(sight.fraction) && sight.fraction < 0.92)));
        } catch { blocked = false; }
        if (blocked) continue;
        score = aim; best = body;
      }
      return best ? record(best) : null;
    },
    take(id) {
      if (!GUN_ID.test(id ?? '') || !live.has(id)) return null;
      const body = live.get(id);
      live.delete(id);
      return record(body);
    },
    restore(dropped) {
      const payload = normalizeGunRecord(dropped);
      const origin = vec3(dropped?.origin);
      if (!payload || !origin || !GUN_ID.test(dropped?.id ?? '') || live.has(dropped.id)) return false;
      evict();
      live.set(dropped.id, {
        id: dropped.id, gun: payload, owner: dropped.owner ?? null, origin,
        velocity: vec3(dropped.velocity) ?? [0, 0, 0],
        yaw: dropped.angles?.[1] ?? 0, spin: 0, angles: vec3(dropped.angles) ?? layFlat([0, 0, 1], 0),
        settled: dropped.settled !== false, born: time, fade: finite(dropped.fade) ? clamp(dropped.fade, 0, 1) : 0,
      });
      return true;
    },
    clearRound() { live.clear(); },
    step(dt) {
      if (!finite(dt) || dt <= 0) return;
      const step = Math.min(dt, 0.05);
      let left = Math.min(dt, 1);
      while (left > 1e-6) {
        const h = Math.min(step, left);
        time += h; left -= h;
        for (const body of [...live.values()]) {
          integrate(body, h, trace);
          body.fade = fadeOf(body);
          if (body.origin[2] < -2048 || Math.hypot(body.origin[0], body.origin[1]) > 20000) live.delete(body.id);
          else if (rule.dropDespawn === 'timer' && time - body.born >= rule.timerSeconds) live.delete(body.id);
        }
      }
    },
  };
}

// Outline strength for the local camera. 0 means "do not draw the glow".
// The mesh itself is still depth-tested; this only decides whether the glow is on.
export function gunOutlineStrength({ eye, forward, fov = 75, aspect = 16 / 9, target, trace = null, blockers = [], maxDistance = 1100, fadeStart = 480 } = {}) {
  const start = vec3(eye), dir = vec3(forward), point = vec3(target);
  if (!start || !dir || !point) return 0;
  const to = add(point, start, -1);
  const dist = len(to);
  if (dist < 1 || dist > maxDistance) return 0;
  const facing = norm(dir), aim = norm(to);
  const ahead = dot(aim, facing);
  if (ahead <= 0.02) return 0;
  let upRef = Math.abs(facing[2]) > 0.96 ? [0, 1, 0] : [0, 0, 1];
  const right = norm(cross(facing, upRef));
  const up = cross(right, facing);
  const hx = dot(aim, right) / ahead;
  const hy = dot(aim, up) / ahead;
  const limitH = Math.tan(clamp(fov, 40, 140) * Math.PI / 360);
  const limitV = limitH / Math.max(0.2, aspect);
  if (Math.abs(hx) > limitH || Math.abs(hy) > limitV) return 0;
  if (trace) {
    try {
      const sight = trace({ start, end: point, mask: 1 });
      if (sight && (sight.startSolid || (finite(sight.fraction) && sight.fraction < 0.92))) return 0;
    } catch { /* a missing trace does not turn the glow into a wallhack; depth test still holds */ }
  }
  for (const box of blockers) {
    const mins = vec3(box?.mins), maxs = vec3(box?.maxs);
    if (mins && maxs && segmentHitsAabb(start, point, mins, maxs)) return 0;
  }
  if (dist <= fadeStart) return 1;
  return clamp(1 - (dist - fadeStart) / (maxDistance - fadeStart), 0, 1);
}

// Client-side look test against a snapshot list. The server still checks range and traces.
export function lookAtGun(records, eye, forward, { radius = GUN_AIM_RADIUS, dotMin = GUN_AIM_DOT } = {}) {
  const start = vec3(eye), dir = vec3(forward);
  if (!start || !dir || !Array.isArray(records)) return null;
  const facing = norm(dir);
  let best = null, score = dotMin;
  for (const item of records) {
    const origin = vec3(item?.origin);
    if (!origin) continue;
    const to = add(origin, start, -1);
    const dist = len(to);
    if (dist > radius || dist < 1) continue;
    const aim = dot(norm(to), facing);
    if (aim <= score) continue;
    score = aim; best = item;
  }
  return best;
}

export function segmentHitsAabb(start, end, mins, maxs) {
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = end[i] - start[i];
    if (Math.abs(d) < 1e-8) { if (start[i] < mins[i] || start[i] > maxs[i]) return false; continue; }
    let a = (mins[i] - start[i]) / d, b = (maxs[i] - start[i]) / d;
    if (a > b) { const swap = a; a = b; b = swap; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return t1 >= 0 && t0 <= 1;
}

// Relay host: same world rules, but this path is not authoritative.
// Limits: the host is trusted; ammo and paint are whatever the dropping client
// reports, because the host does not simulate other inventories; pickup range
// uses the last relayed position; there is no lag compensation. Only the host
// may grant a gun, and only once. The dedicated server does not use this path.
export function createPlayerGunDrops({ mode = 'tdm', policy = null, trace = () => miss(), net = null, localId = 'local', inventory, pose = () => null, players = () => [], random = Math.random } = {}) {
  const rule = () => dropDespawnPolicy(typeof mode === 'function' ? mode() : mode, typeof policy === 'function' ? policy() : policy);
  const world = createGunDropWorld({ policy: rule(), trace, random });
  let hint = '', seq = 0, seen = 0, disposed = false, lastSend = 0;
  const pending = new Map();
  const isHost = () => !net || (net.players?.find(p => p.host)?.id ?? localId) === localId;
  const known = id => {
    if (id === localId) return pose();
    return players().find(p => p.id === id) ?? null;
  };
  function publish(force = false) {
    if (!isHost() || !net || disposed) return;
    const at = world.time;
    if (!force && at - lastSend < 0.25) return;
    lastSend = at; seq += 1;
    try { net.relay('gun', { e: 'snap', seq, policy: world.policy, drops: world.snapshot() }); } catch { /* relay optional */ }
  }
  function grant(id, to, modeName) {
    const taken = world.take(id);
    if (!taken) return false;
    if (to === localId) inventory?.applyGunDrop?.(taken, modeName);
    try { net?.relay('gun', { e: 'grant', id, to, mode: modeName, weapon: taken.weapon, clip: taken.clip, stock: taken.stock, finish: taken.finish, seed: taken.seed, wear: taken.wear }); } catch { /* local */ }
    publish(true);
    return true;
  }
  function hostDrop(from, guns, kind) {
    const who = known(from);
    if (!who?.position || who.alive === false) return;
    const forward = viewForward(who.yaw ?? 0, who.pitch ?? 0);
    const base = { ...who, forward };
    guns.forEach((gun, index) => {
      const spec = kind === 'death' ? handsThrow(base, index) : eyeThrow(base);
      world.launch(spec, gun, { owner: from });
    });
    publish(true);
  }
  function hostTake(from, data) {
    const who = known(from);
    if (!who?.position || who.alive === false) return;
    const drop = world.snapshot().find(item => item.id === data.id);
    if (!drop) return;
    const place = who.position;
    const reach = data.mode === 'swap' ? GUN_AIM_RADIUS : GUN_WALK_RADIUS;
    if (Math.hypot(drop.origin[0] - place[0], drop.origin[1] - place[1]) > reach || Math.abs(drop.origin[2] - place[2]) > 80) return;
    if (data.mode !== 'swap' && drop.quiet && drop.owner === from) return;
    if (data.mode === 'swap') {
      const forward = viewForward(finite(data.yaw) ? data.yaw : who.yaw ?? 0, finite(data.pitch) ? data.pitch : who.pitch ?? 0);
      const eye = [place[0], place[1], place[2] + (who.eyeHeight ?? 60)];
      const aimed = world.aimed(eye, forward);
      if (!aimed || aimed.id !== drop.id) return;
    }
    grant(drop.id, from, data.mode === 'swap' ? 'swap' : 'auto');
  }
  function send(data) { if (net && !isHost()) try { net.relay('gun', data); } catch { /* local */ } }
  const off = net?.onRelay?.(message => {
    if (disposed || message?.kind !== 'gun') return;
    const data = message.data ?? {};
    if (!isHost()) {
      if (message.from !== (net.players?.find(p => p.host)?.id ?? '') && message.from !== net.you) return;
      if (data.e === 'snap' && Number.isInteger(data.seq) && data.seq > seen && Array.isArray(data.drops)) {
        seen = data.seq;
        world.clearRound();
        for (const item of data.drops.slice(0, GUN_DROP_CAP)) world.restore({ ...item, cosmetic: { finish: item.finish, seed: item.seed, wear: item.wear } });
      } else if (data.e === 'grant' && data.to === localId && GUN_ID.test(data.id ?? '')) {
        const expected = pending.get(data.id);
        pending.delete(data.id);
        if (!expected) return;
        const result = inventory?.applyGunDrop?.({ ...data, cosmetic: { finish: data.finish, seed: data.seed, wear: data.wear } }, data.mode);
        if (result?.took) touch();
        if (result?.dropped) send({ e: 'drop', kind: 'throw', guns: [result.dropped] });
      } else if (data.e === 'clear') world.clearRound();
      return;
    }
    if (message.from === localId) return;
    if (data.e === 'drop') hostDrop(message.from, Array.isArray(data.guns) ? data.guns.map(normalizeGunRecord).filter(Boolean).slice(0, 4) : [], data.kind === 'death' ? 'death' : 'throw');
    else if (data.e === 'take') hostTake(message.from, data);
  });
  let revision = 0;
  const touch = () => { revision += 1; };
  function localPose() {
    const now = pose() ?? {};
    const forward = vec3(now.forward) ?? viewForward(now.yaw ?? 0, now.pitch ?? 0);
    return { ...now, forward, alive: now.alive !== false };
  }
  return {
    get hint() { return hint; },
    get revision() { return revision; },
    get world() { return world; },
    get isHost() { return isHost(); },
    snapshot: () => world.snapshot(),
    onDeath() {
      const guns = inventory?.releaseEveryGun?.() ?? [];
      if (!guns.length) return;
      const here = localPose();
      if (isHost()) guns.forEach((gun, index) => world.launch(handsThrow(here, index), gun, { owner: localId, quiet: 0 }));
      else send({ e: 'drop', kind: 'death', guns });
      touch(); publish(true);
    },
    onRoundStart() {
      if (world.policy.dropDespawn !== 'roundEnd') return;
      if (isHost()) { world.clearRound(); try { net?.relay('gun', { e: 'clear' }); } catch { /* local */ } publish(true); }
    },
    step(packet, dt) {
      if (disposed) return false;
      const here = localPose();
      let consumed = false;
      if (packet?.pressed?.drop && here.alive !== false && !here.downed) {
        const gun = inventory?.releaseHeld?.();
        if (gun) {
          if (isHost()) world.launch(eyeThrow(here), gun, { owner: localId });
          else send({ e: 'drop', kind: 'throw', guns: [gun] });
          touch(); publish(true);
        }
      }
      if (isHost()) {
        world.step(dt);
        if (here.position && here.alive !== false && !here.downed && inventory?.canAutoTake) {
          const near = world.nearby(here.position).find(drop => !(drop.quiet && drop.owner === localId) && inventory.canAutoTake(drop));
          if (near) { if (grant(near.id, localId, 'auto')) touch(); }
        }
      }
      const eye = here.position ? [here.position[0], here.position[1], here.position[2] + (here.eyeHeight ?? 60)] : null;
      const look = eye ? world.aimed(eye, here.forward) : null;
      const swap = !!(look && inventory && !inventory.canAutoTake?.(look));
      hint = swap ? `Swap for ${gunDropLabel(look.weapon)}` : '';
      if (packet?.pressed?.use && swap && here.alive !== false) {
        consumed = true;
        if (packet.pressed) packet.pressed.use = false;
        if (isHost()) {
          const exchanged = inventory.exchangeHeld?.(look);
          if (exchanged?.took) {
            world.take(look.id);
            if (exchanged.dropped) world.launch(eyeThrow(here), exchanged.dropped, { owner: localId });
            touch(); publish(true);
          }
        } else if (!pending.has(look.id)) {
          pending.set(look.id, world.time);
          send({ e: 'take', id: look.id, mode: 'swap', yaw: here.yaw ?? 0, pitch: here.pitch ?? 0 });
        }
      } else if (packet?.pressed?.use && look && inventory?.canAutoTake?.(look)) {
        consumed = true;
        if (packet.pressed) packet.pressed.use = false;
        if (isHost()) { if (grant(look.id, localId, 'auto')) touch(); }
        else if (!pending.has(look.id)) { pending.set(look.id, world.time); send({ e: 'take', id: look.id, mode: 'auto', yaw: here.yaw ?? 0, pitch: here.pitch ?? 0 }); }
      }
      if (!isHost() && inventory?.canAutoTake) {
        const near = world.nearby(here.position).find(drop => !(drop.quiet && drop.owner === localId) && inventory.canAutoTake(drop));
        if (near && !pending.has(near.id)) { pending.set(near.id, world.time); send({ e: 'take', id: near.id, mode: 'auto' }); }
      }
      for (const [id, at] of pending) if (world.time - at > 2) pending.delete(id);
      if (isHost()) publish(false);
      return consumed;
    },
    dispose() { disposed = true; off?.(); world.clearRound(); },
  };
}
