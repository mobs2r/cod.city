// Presentation of AI events that have no decoded Wii FX yet:
//  - shellshock: the original shock/*.shock values (build/kino-shock.json):
//    screenType blurred -> view blur ramping in over screenBlurBlendTime and
//    out over screenBlurBlendFadeTime, desaturation with it, and the shock's
//    movement scale while active. (No game audio exists yet to muffle.)
//  - quad_explode: the Wii gas FX is not decoded; a tinted translucent volume
//    of the original gasRadius that fades over gasTime stands in.
//  - zombie_gib / zombie_rise: short particle bursts (blood; dirt, or a water
//    splash when inWater) in place of the undecoded Wii FX.
export async function loadKinoShocks(fetcher = fetch) {
  try {
    const r = await fetcher('/build/kino-shock.json', { cache: 'no-store' }); if (!r.ok) return {};
    const data = await r.json(); return data?.status === 'original-shellshock-definitions' ? data.shocks : {};
  } catch { return {}; }
}

// Pure shellshock curve: intensity 0..1 at time t of a shock lasting `duration`.
export function shockIntensity(def, t, duration) {
  if (!def || def.screenType === 'none' || t < 0 || t >= duration) return 0;
  const blendIn = Math.max(.001, def.screenBlurBlendTime ?? .4), fadeOut = Math.max(.001, def.screenBlurBlendFadeTime ?? 1);
  const rise = Math.min(1, t / blendIn), fall = Math.min(1, (duration - t) / fadeOut);
  return Math.max(0, Math.min(rise, fall));
}

export function createShellshock(shocks, { now = () => performance.now() / 1000 } = {}) {
  let active = null;
  return {
    start(seconds, name = 'explosion') {
      if (!Number.isFinite(seconds) || seconds <= 0) return false;
      const def = shocks[name] ?? shocks.default ?? { screenType: 'blurred', screenBlurBlendTime: .4, screenBlurBlendFadeTime: 1, movement: .4 };
      active = { def, name, start: now(), duration: Math.min(seconds, 30) }; return true;
    },
    state() {
      if (!active) return { intensity: 0, movement: 1, screenType: 'none' };
      const t = now() - active.start, i = shockIntensity(active.def, t, active.duration);
      if (t >= active.duration) { active = null; return { intensity: 0, movement: 1, screenType: 'none' }; }
      const move = Number.isFinite(active.def.movement) ? active.def.movement : 1;
      return { intensity: i, movement: 1 - (1 - move) * (i > 0 ? 1 : 0), screenType: active.def.screenType, name: active.name };
    },
    // CSS filter for the game canvas from the current state.
    filter() { const s = this.state(); if (!s.intensity) return ''; return s.screenType === 'flashed' ? `brightness(${1 + 2 * s.intensity})` : `blur(${(4 * s.intensity).toFixed(2)}px) grayscale(${(.7 * s.intensity).toFixed(2)})`; },
  };
}

export function createKinoEffects({ THREE, scene }) {
  const live = [];
  const burst = (origin, { count, color, speed, up, size, life, gravity = 800 }) => {
    const positions = new Float32Array(count * 3), velocity = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (.4 + Math.random() * .6);
      positions.set(origin, i * 3); velocity.set([Math.cos(a) * s * .5, Math.sin(a) * s * .5, up * (.5 + Math.random() * .5)], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const m = new THREE.PointsMaterial({ color, size, transparent: true, opacity: 1, depthWrite: false });
    const points = new THREE.Points(g, m); points.frustumCulled = false; scene.add(points);
    live.push({ kind: 'burst', object: points, g, m, velocity, life, t: 0, gravity });
  };
  return {
    // Persistent map fire emitters. Kino's trap script provides the five
    // authored FX origins; the controller toggles them with the trap phase.
    // This intentionally uses a small procedural flame while the retail FX
    // graph format remains undecoded, but preserves the original placement,
    // warm light and activation state instead of leaving an empty volume.
    flameField(origins = []) {
      const fields = origins.map((origin, field) => {
        const count = 12, positions = new Float32Array(count * 3), seeds = Array.from({ length: count }, (_, i) => (i + .37 * field) / count);
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const m = new THREE.PointsMaterial({ color: 0xff711f, size: 18, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
        const points = new THREE.Points(g, m); points.position.set(...origin); points.frustumCulled = false; scene.add(points);
        const light = new THREE.PointLight(0xff5b1c, 0, 230, 2); light.position.set(origin[0], origin[1], origin[2] + 24); scene.add(light);
        return { origin, seeds, g, m, points, light };
      });
      const record = { kind: 'flame-field', fields, active: false, t: 0, life: Infinity };
      live.push(record);
      return { setActive(active) { record.active = !!active; }, get active() { return record.active; } };
    },
    gas(origin, radius = 150, time = 5) {
      const g = new THREE.SphereGeometry(Math.max(8, radius), 20, 14), m = new THREE.MeshBasicMaterial({ color: 0x9fae3a, transparent: true, opacity: .32, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(g, m); mesh.position.set(origin[0], origin[1], origin[2]); scene.add(mesh);
      live.push({ kind: 'gas', object: mesh, g, m, life: Math.max(.5, time), t: 0 });
    },
    explosion(origin) { burst(origin,{count:32,color:0xff8f35,speed:180,up:120,size:9,life:.55,gravity:120}); },
    energy(start,end,upgraded=false){
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array([...start,...end]),3));
      const m=new THREE.LineBasicMaterial({color:upgraded?0xff553c:0x6dff77,transparent:true,opacity:.95,depthWrite:false,blending:THREE.AdditiveBlending});
      const line=new THREE.Line(g,m);scene.add(line);live.push({kind:'tracer',object:line,g,m,life:.045,t:0});
      const orbG=new THREE.SphereGeometry(3,8,6),orbM=new THREE.MeshBasicMaterial({color:upgraded?0xff8860:0xc7ffa3,transparent:true,opacity:.9,depthWrite:false,blending:THREE.AdditiveBlending}),orb=new THREE.Mesh(orbG,orbM);orb.position.set(...end);scene.add(orb);live.push({kind:'tracer',object:orb,g:orbG,m:orbM,life:.045,t:0});
    },
    energyImpact(origin,upgraded=false){burst(origin,{count:24,color:upgraded?0xff633e:0x7dff55,speed:140,up:90,size:6,life:.4,gravity:0});},
    // AI weapon fire (survival 'ai_fire'): a short-lived tracer line.
    tracer(start, end) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...start, ...end]), 3));
      const m = new THREE.LineBasicMaterial({ color: 0xffe7a0, transparent: true, opacity: .9, depthWrite: false });
      const line = new THREE.Line(g, m); line.frustumCulled = false; scene.add(line);
      live.push({ kind: 'tracer', object: line, g, m, life: .08, t: 0 });
    },
    // A bullet hit on a zombie: a small blood puff at the hit point.
    blood(origin) { burst(origin, { count: 10, color: 0x7a0d09, speed: 70, up: 60, size: 2.2, life: .45 }); },
    gib(origin) { burst(origin, { count: 40, color: 0x6e0b08, speed: 160, up: 220, size: 3, life: 1.2 }); },
    rise(origin, inWater = false) { burst(origin, inWater ? { count: 60, color: 0x9ec4d8, speed: 120, up: 260, size: 3, life: 1 } : { count: 70, color: 0x4a3a28, speed: 90, up: 200, size: 4, life: 1.4 }); },
    update(dt) {
      for (let i = live.length - 1; i >= 0; i--) {
        const e = live[i]; e.t += dt; const f = e.t / e.life;
        if (e.kind === 'flame-field') {
          for (const field of e.fields) {
            const p = field.g.attributes.position.array;
            for (let k = 0; k < field.seeds.length; k++) {
              const q = (field.seeds[k] + e.t * (.65 + (k % 4) * .08)) % 1, a = k * 2.399 + e.t * 2;
              p[k * 3] = Math.cos(a) * (7 * (1 - q)); p[k * 3 + 1] = Math.sin(a) * (7 * (1 - q)); p[k * 3 + 2] = q * 48;
            }
            field.g.attributes.position.needsUpdate = true;
            field.m.opacity = e.active ? .72 : 0; field.points.visible = e.active;
            field.light.intensity = e.active ? 280 + Math.sin(e.t * 17 + field.origin[0]) * 70 : 0;
          }
        }
        else if (e.kind === 'gas') { e.m.opacity = .32 * Math.max(0, 1 - Math.max(0, f - .6) / .4); e.object.scale.setScalar(.6 + .4 * Math.min(1, e.t / .5)); }
        else if (e.kind === 'tracer') e.m.opacity = .9 * Math.max(0, 1 - f);
        else {
          const p = e.g.attributes.position.array;
          for (let k = 0; k < p.length; k += 3) { e.velocity[k + 2] -= e.gravity * dt; p[k] += e.velocity[k] * dt; p[k + 1] += e.velocity[k + 1] * dt; p[k + 2] += e.velocity[k + 2] * dt; }
          e.g.attributes.position.needsUpdate = true; e.m.opacity = Math.max(0, 1 - f);
        }
        if (e.t >= e.life) { scene.remove(e.object); e.g.dispose(); e.m.dispose(); live.splice(i, 1); }
      }
    },
    get count() { return live.length; },
    dispose() { for (const e of live) { if (e.kind === 'flame-field') for (const f of e.fields) { scene.remove(f.points, f.light); f.g.dispose(); f.m.dispose(); } else { scene.remove(e.object); e.g.dispose(); e.m.dispose(); } } live.length = 0; },
  };
}
