// Runtime side of build/ai-zombie-motion.json/.bin (tools/ai-build-zombie-motion.mjs):
// poses sampled by the retail Wii evaluator for the zombie body skeleton,
// played back with slerp between samples and short crossfades, plus each
// clip's XAnimDeltaPart root motion and notifies (fire, board, end...).
export async function loadZombieMotion(fetcher = fetch, name = 'ai-zombie-motion') {
  const r = await fetcher(`/build/${name}.json`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`The ${name} pack is not built. Run node tools/ai-build-zombie-motion.mjs${name === 'ai-dog-motion' ? ' dog' : ''}.`);
  const report = await r.json();
  const b = await fetcher(report.data.route, { cache: 'no-store' });
  if (!b.ok) throw new Error('The zombie motion data is missing.');
  return createMotionLibrary(report, await b.arrayBuffer());
}

export function createMotionLibrary(report, buffer) {
  if (report?.status !== 'original-kino-zombie-motion' || buffer.byteLength !== report.data.bytes) throw new Error('Invalid zombie motion pack.');
  const N = report.bones, quats = new Int16Array(buffer, 0, report.data.quatBytes / 2), trans = new Float32Array(buffer.slice(report.data.quatBytes));
  const clips = new Map(report.clips.map(c => [c.name, c]));
  const get = name => { const c = clips.get(name); if (!c) throw new Error(`No zombie clip ${name}.`); return c; };

  // Sample index pair and blend for a time in seconds (clamped to the clip).
  function locate(c, time) {
    if (!c.frames || c.samples < 2) return [0, 0, 0];
    const frame = Math.min(c.frames, Math.max(0, time * c.framerate)), sf = c.sampleFrames;
    let i = Math.min(sf.length - 2, Math.floor(frame / report.sampleStep));
    while (i > 0 && sf[i] > frame) i--;
    while (i < sf.length - 2 && sf[i + 1] < frame) i++;
    const u = sf[i + 1] === sf[i] ? 0 : (frame - sf[i]) / (sf[i + 1] - sf[i]);
    return [i, i + 1, Math.min(1, Math.max(0, u))];
  }

  // Writes qx,qy,qz,qw,tx,ty,tz,1 per bone (actor setPose format).
  function samplePose(name, time, out, weight = 1) {
    const c = get(name), [a, b, u] = locate(c, time), base = c.offset / N;
    for (let k = 0; k < N; k++) {
      const ia = (base + a) * N + k, ib = (base + b) * N + k, o = k * 8;
      let ax = quats[ia * 4] / 32767, ay = quats[ia * 4 + 1] / 32767, az = quats[ia * 4 + 2] / 32767, aw = quats[ia * 4 + 3] / 32767;
      let bx = quats[ib * 4] / 32767, by = quats[ib * 4 + 1] / 32767, bz = quats[ib * 4 + 2] / 32767, bw = quats[ib * 4 + 3] / 32767;
      if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
      let qx = ax + (bx - ax) * u, qy = ay + (by - ay) * u, qz = az + (bz - az) * u, qw = aw + (bw - aw) * u;
      const tx = trans[ia * 3] + (trans[ib * 3] - trans[ia * 3]) * u, ty = trans[ia * 3 + 1] + (trans[ib * 3 + 1] - trans[ia * 3 + 1]) * u, tz = trans[ia * 3 + 2] + (trans[ib * 3 + 2] - trans[ia * 3 + 2]) * u;
      if (weight >= 1) { const n = Math.hypot(qx, qy, qz, qw) || 1; out[o] = qx / n; out[o + 1] = qy / n; out[o + 2] = qz / n; out[o + 3] = qw / n; out[o + 4] = tx; out[o + 5] = ty; out[o + 6] = tz; out[o + 7] = 1; continue; }
      // Crossfade onto what is already in out (nlerp + lerp).
      if (out[o] * qx + out[o + 1] * qy + out[o + 2] * qz + out[o + 3] * qw < 0) { qx = -qx; qy = -qy; qz = -qz; qw = -qw; }
      const w0 = 1 - weight; qx = out[o] * w0 + qx * weight; qy = out[o + 1] * w0 + qy * weight; qz = out[o + 2] * w0 + qz * weight; qw = out[o + 3] * w0 + qw * weight;
      const n = Math.hypot(qx, qy, qz, qw) || 1; out[o] = qx / n; out[o + 1] = qy / n; out[o + 2] = qz / n; out[o + 3] = qw / n;
      out[o + 4] = out[o + 4] * w0 + tx * weight; out[o + 5] = out[o + 5] * w0 + ty * weight; out[o + 6] = out[o + 6] * w0 + tz * weight; out[o + 7] = 1;
    }
    return out;
  }

  // Root delta [x, y, z, yaw] at a time (entity space, relative to frame 0).
  function rootAt(name, time) {
    const c = get(name), [a, b, u] = locate(c, time), ra = c.root[a], rb = c.root[b] ?? ra;
    return [0, 1, 2, 3].map(k => ra[k] + (rb[k] - ra[k]) * u);
  }
  // Notifies with time in (t0, t1] (normalized times in the pack).
  // Pass `into` to append without allocating. The anim player reuses one list.
  function notifiesBetween(name, t0, t1, into = null) {
    const out = into ?? [];
    if (!into) out.length = 0;
    const c = get(name);
    if (!c.duration) { if (t1 > t0) for (const n of c.notifies) out.push(n.name); return out; }
    const a = t0 / c.duration, b = t1 / c.duration;
    for (const n of c.notifies) if (n.time > a && n.time <= b) out.push(n.name);
    return out;
  }
  const notifyTime = (name, notify) => { const c = get(name), n = c.notifies.find(x => x.name === notify); return n ? n.time * c.duration : null; };

  return { report, bones: N, boneNames: report.boneNames, clips, has: n => clips.has(n), clip: get, samplePose, rootAt, notifiesBetween, notifyTime,
    duration: n => get(n).duration, speed: n => get(n).speed, bindPose: null };
}

// One actor's animation player: a current clip (looping or one-shot) with a
// crossfade from the previous one.
export function createAnimPlayer(lib) {
  const pose = new Float32Array(lib.bones * 8);
  const fired = [];
  let cur = null, prev = null, fade = 0, fadeTime = .2;
  const p = {
    pose,
    get clip() { return cur?.name ?? null; }, get time() { return cur?.time ?? 0; }, get done() { return !!cur && !cur.loop && cur.time >= lib.duration(cur.name); },
    play(name, { loop = false, blend = .2, restart = false, speed = 1, start = 0 } = {}) {
      if (cur && cur.name === name && !restart) { cur.loop = loop; cur.speed = speed; return p; }
      prev = cur ? { ...cur } : null; fade = prev ? 0 : 1; fadeTime = Math.max(.001, blend);
      cur = { name, time: start, loop, speed }; return p;
    },
    // Advances time and returns the notifies crossed this step.
    // The same array is reused next tick. Read it before the next advance.
    advance(dt) {
      fired.length = 0;
      if (!cur) return fired;
      const d = lib.duration(cur.name), t0 = cur.time;
      cur.time += dt * cur.speed;
      if (cur.loop && d > 0 && cur.time >= d) { lib.notifiesBetween(cur.name, t0, d, fired); lib.notifiesBetween(cur.name, 0, cur.time - d, fired); cur.time %= d; }
      else { if (!cur.loop) cur.time = Math.min(cur.time, d); lib.notifiesBetween(cur.name, t0, cur.time, fired); }
      if (prev) { prev.time += dt * prev.speed; const pd = lib.duration(prev.name); if (prev.loop && pd > 0) prev.time %= pd; else prev.time = Math.min(prev.time, pd); }
      fade = Math.min(1, fade + dt / fadeTime); if (fade >= 1) prev = null;
      return fired;
    },
    evaluate() {
      if (!cur) return null;
      if (prev) { lib.samplePose(prev.name, prev.time, pose); lib.samplePose(cur.name, cur.time, pose, fade); }
      else lib.samplePose(cur.name, cur.time, pose);
      return pose;
    },
  };
  return p;
}
