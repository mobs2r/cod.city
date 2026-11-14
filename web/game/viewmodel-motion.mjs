import { sha256Hex } from '../runtime/slice-loader.mjs';
import { inferViewmodelActions } from '../runtime/wii-viewmodel.mjs';

const PREFIX = 'viewmodel_colt1911_sw_';
const identifier = s => typeof s === 'string' && /^[a-z0-9_]{1,140}$/i.test(s);
const ACTIONS = new Set(['idle','empty_idle','fire','lastshot','ads_fire','reload','reload_empty','pullout','first_raise','putaway','sprint','empty_sprint','ads_up','ads_down','dtp_in','dtp_loop','dtp_out','empty_dtp_in','empty_dtp_loop','empty_dtp_out']);
const route = r => typeof r === 'string' && /^\/api\/customization\/files\/[a-z0-9_-]{1,140}$/i.test(r);
const hash = h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
// A bounded engine resource, independent of menus, WebGL or emulator memory.
export function validateMotionPack(pack, data) {
  const bones = pack?.boneNames?.length;
  if (pack?.schema !== 1 || !identifier(pack.weapon) || !identifier(pack.model) || pack.stride !== 8 || pack.encoding !== 'float32-le-global-model-space' || !Number.isInteger(bones) || bones < 1 || bones > 160 || pack.boneNames.some(n => !identifier(n)) || new Set(pack.boneNames).size !== bones || !(data instanceof Float32Array) || data.length !== pack.floatCount || data.length > 1000000 || data.length < bones * 8 || data.some(n => !Number.isFinite(n) || Math.abs(n) > 1e8)) throw Error('Invalid original viewmodel motion data.');
  if (!route(pack.data?.route) || !hash(pack.data?.sha256) || pack.data.bytes !== data.byteLength || !Array.isArray(pack.clips) || !pack.clips.length || pack.clips.length > 64) throw Error('Invalid original viewmodel motion manifest.');
  const names = new Set(); let cursor = 0;
  for (const c of pack.clips) {
    const timing=c.static===true?c.frames===0&&c.duration===0:Number.isInteger(c.frames)&&c.frames>=1&&c.frames<=10000&&Number.isFinite(c.duration)&&c.duration>0&&c.duration<=60&&Math.abs(c.duration*c.framerate-c.frames)<=.01;
    if (!identifier(c.name) || names.has(c.name) || !timing || c.samples !== c.frames + 1 || c.offset !== cursor || !Number.isFinite(c.framerate) || c.framerate <= 0 || c.framerate > 1000 || !hash(c.payloadSha256) || !Array.isArray(c.notifies) || c.notifies.length > 255 || c.notifies.some(n => typeof n.name !== 'string' || !/^[a-z0-9_#]{1,128}$/i.test(n.name) || !Number.isFinite(n.time) || n.time < 0 || n.time > 1)) throw Error('Invalid original viewmodel clip.');
    names.add(c.name); cursor += c.samples * bones * 8;
  }
  if (cursor !== data.length) throw Error('Viewmodel motion ranges do not cover the data exactly.');
  for (let o = 0; o < data.length; o += 8) if (Math.hypot(...data.subarray(o, o + 4)) < .00001 || data[o + 7] <= 0) throw Error('Invalid native model rotation.');
  // Some original alternate/LH variants have unresolved serialized timings.
  // Null permits authored-clip preview, never inferred combat/ADS timings.
  if (pack.variant !== null && (!Number.isInteger(pack.variant?.clipSize) || pack.variant.clipSize < 0 || pack.variant.clipSize > 1000 || ['reload', 'reloadEmpty', 'adsIn', 'adsOut'].some(n => !Number.isInteger(pack.variant.timingMs?.[n]) || pack.variant.timingMs[n] < 0 || pack.variant.timingMs[n] > 60000))) throw Error('Original weapon variant timing missing.');
  if (pack.actions && (typeof pack.actions !== 'object' || Array.isArray(pack.actions) || Object.entries(pack.actions).some(([action, name]) => !ACTIONS.has(action) || !names.has(name)))) throw Error('Invalid original weapon action bindings.');
  return pack;
}

export async function loadViewmodelMotion(entry, fetcher = fetch) {
  if (!route(entry?.route) || !route(entry?.dataRoute) || !hash(entry.sha256) || !hash(entry.dataSha256) || !Number.isInteger(entry.bytes) || entry.bytes < 32 || entry.bytes > 4000000) throw Error('Unverified original viewmodel routes.');
  const get = async (url, sha) => { const response = await fetcher(url); if (!response.ok) throw Error('Original viewmodel motion unavailable.'); const bytes = new Uint8Array(await response.arrayBuffer()); if (await sha256Hex(bytes) !== sha) throw Error('Original viewmodel motion hash mismatch.'); return bytes; };
  const [json, bytes] = await Promise.all([get(entry.route, entry.sha256), get(entry.dataRoute, entry.dataSha256)]);
  const pack = JSON.parse(new TextDecoder().decode(json));
  if (pack.data.route !== entry.dataRoute || pack.data.sha256 !== entry.dataSha256 || bytes.length !== entry.bytes || bytes.length !== pack.data.bytes || bytes.length % 4) throw Error('Original viewmodel motion binding mismatch.');
  // Explicit little-endian decoding also works on a big-endian JS host.
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), data = new Float32Array(bytes.length / 4);
  for (let i = 0; i < data.length; i++) data[i] = v.getFloat32(i * 4, true);
  validateMotionPack(pack, data); return { pack, data };
}

// Result is reused: original rig bones, no per-tick guest runtime allocations.
export function createMotionSampler(pack, data) {
  validateMotionPack(pack, data);
  const count = pack.boneNames.length, result = new Float32Array(count * 8), clips = new Map(pack.clips.map(c => [c.name, c]));
  return { pack, sample(name, time, loop = false) {
    const clip = clips.get(name);
    if (!clip || !Number.isFinite(time) || time < 0) throw Error('Invalid viewmodel animation/time.');
    const fraction = clip.static ? 0 : loop ? (time % clip.duration) / clip.duration : Math.min(1, time / clip.duration);
    const frame = fraction * clip.frames, lo = Math.floor(frame), hi = Math.min(clip.frames, lo + 1), mix = frame - lo;
    for (let bone = 0; bone < count; bone++) {
      const o = bone * 8, a = clip.offset + (lo * count + bone) * 8, b = clip.offset + (hi * count + bone) * 8;
      const na = Math.hypot(data[a], data[a + 1], data[a + 2], data[a + 3]), nb = Math.hypot(data[b], data[b + 1], data[b + 2], data[b + 3]);
      let dot = 0; for (let k = 0; k < 4; k++) dot += data[a + k] / na * (data[b + k] / nb);
      const sign = dot < 0 ? -1 : 1; dot = Math.min(1, Math.abs(dot));
      const angle = Math.acos(dot), sin = Math.sin(angle), wa = dot > .9995 ? 1 - mix : Math.sin((1 - mix) * angle) / sin, wb = dot > .9995 ? mix : Math.sin(mix * angle) / sin;
      for (let k = 0; k < 4; k++) result[o + k] = wa * data[a + k] / na + wb * data[b + k] / nb * sign;
      const norm = Math.hypot(result[o], result[o + 1], result[o + 2], result[o + 3]);
      for (let k = 0; k < 4; k++) result[o + k] /= norm;
      for (let k = 4; k < 7; k++) result[o + k] = data[a + k] + (data[b + k] - data[a + k]) * mix;
      result[o + 7] = 2; // normalized rotation; native matrix factor = 2 / norm²
    }
    return result;
  } };
}

// Visual/action playback only, not a replacement for authoritative firing,
// ammo, damage or dive movement. The eventual combat adapter must accept or
// reject these actions and explicitly supply empty/sprint/dive state.
export function viewmodelActions(pack) {
  const names = new Set(pack.clips.map(c => c.name));
  return pack.actions ?? (pack.weapon === 'm1911_zm' ? Object.fromEntries([...ACTIONS].map(a => [a, PREFIX + ({ sprint:'sprint_loop', empty_sprint:'empty_sprint_loop' }[a] ?? a) + '_zm']).filter(([,n]) => names.has(n))) : inferViewmodelActions([...names]));
}

export class WeaponViewmodel {
  constructor(pack, data) {
    this.sampler = createMotionSampler(pack, data); this.clips = new Map(pack.clips.map(c => [c.name, c]));
    this.actions = viewmodelActions(pack);
    this.empty = false; this.ads = false; this.adsBlend = 0; this.sprint = false; this.dive = 'none'; this.serial = 0;
    this.play(this.actions.first_raise ? 'first_raise' : this.actions.pullout ? 'pullout' : 'idle');
  }
  name(action) {
    if (!ACTIONS.has(action)) throw Error('Unknown weapon action.');
    const selected = action === 'idle' && this.empty ? 'empty_idle' : action === 'fire' ? this.empty ? 'lastshot' : this.ads ? 'ads_fire' : 'fire' : action === 'reload' && this.empty ? 'reload_empty' : action === 'sprint' && this.empty ? 'empty_sprint' : action.startsWith('dtp_') && this.empty ? 'empty_' + action : action;
    // Alternate/empty clips are optional in several original weapon packs.
    // Keep the authored base pose running when that variant was not exported;
    // never let an optional presentation clip terminate the gameplay renderer.
    const name = this.actions[selected] ?? (selected !== action ? this.actions[action] : null);
    if (!name) throw Error('Original weapon action clip missing.'); return name;
  }
  supports(action) { try { return this.clips.has(this.name(action)); } catch { return false; } }
  play(action, { loop = false, duration = null } = {}) {
    const name = this.name(action), clip = this.clips.get(name); if (!clip) throw Error('Original weapon action clip missing.');
    if (duration !== null && (!Number.isFinite(duration) || duration <= 0 || duration > 60)) throw Error('Invalid viewmodel action duration.');
    // Static retail XAnim has zero authored frames/duration, not missing data.
    // A presentation period only advances the state machine; its pose is constant.
    this.action = action; this.clip = clip; this.duration = duration ?? (clip.static?1:clip.duration); this.loop = loop; this.time = 0; this.serial++; this.startNotifies = true; this.aimHold = false;
  }
  // Some retail offhand clips (pin pull and knife strike) are present in the
  // motion pack but intentionally have no gun action binding.
  playClip(name) {
    const clip = this.clips.get(name);
    if (!clip) throw Error('Original offhand animation missing.');
    this.action = 'offhand'; this.clip = clip; this.duration = clip.static ? 1 : clip.duration;
    this.loop = false; this.time = 0; this.serial++; this.startNotifies = true; this.aimHold = false;
  }
  resting() { if (this.dive === 'airborne' && this.supports('dtp_loop')) this.play('dtp_loop', { loop: true }); else if (this.sprint && !this.ads && this.supports('sprint')) this.play('sprint', { loop: true }); else if (this.ads && this.supports('ads_up')) { this.play('ads_up'); this.time = this.duration; this.aimHold = true; } else this.play('idle', { loop: true }); }
  command(command = {}, { empty = this.empty, sprint = false, dive = 'none', ladder = false, fireAccepted = false, reloadAccepted = false, reloadDuration = null, adsAllowed = true } = {}) {
    if (ladder) { sprint = false; dive = 'none'; }
    if (!['none', 'start', 'airborne', 'recover'].includes(dive)) throw Error('Invalid authoritative dive state.');
    const previousDive = this.dive, previousEmpty = this.empty; this.empty = !!empty; this.sprint = !!sprint; this.dive = dive;
    if (dive !== 'none') this.ads = false;
    if (dive !== previousDive) {
      const action = { start: 'dtp_in', airborne: 'dtp_loop', recover: 'dtp_out' }[dive];
      if (action && this.supports(action)) this.play(action, { loop: dive === 'airborne' }); else this.resting();
    }
    // Animation never grants a shot or reload merely because a key was held.
    if (dive !== 'none') return;
    const timing = key => { const ms=this.sampler.pack.variant?.timingMs?.[key]; if (!Number.isInteger(ms) || ms<=0) throw Error('Original action timing unavailable.'); return ms/1000; };
    if (reloadAccepted) { const duration=reloadDuration > 0 ? reloadDuration : timing(this.empty ? 'reloadEmpty' : 'reload'); this.ads = false; this.play('reload', { duration }); return; }
    // Mouse ADS + fire in the same command must enter the aimed shot instead
    // of keeping the previous hip state throughout a full-auto burst.
    if (fireAccepted) { this.ads=!!command.ads&&adsAllowed&&!this.sprint;this.play('fire'); return; }
    const nextAds = !!command.ads && adsAllowed && !this.sprint;
    if (nextAds !== this.ads && !['reload', 'first_raise', 'pullout', 'putaway', 'fire'].includes(this.action)) {
      const fraction = this.aimHold ? 1 : this.action === 'ads_up' ? Math.min(1, this.time / this.duration) : this.action === 'ads_down' ? 1 - Math.min(1, this.time / this.duration) : Number(this.ads);
      const duration = timing(nextAds ? 'adsIn' : 'adsOut'); this.ads = nextAds; const action = nextAds ? 'ads_up' : 'ads_down';
      if (this.supports(action)) { this.play(action, { duration }); this.time = (nextAds ? fraction : 1 - fraction) * duration; this.startNotifies = this.time === 0; } else this.resting(); return;
    }
    if (this.loop && (previousEmpty !== this.empty || (this.action === 'sprint') !== (this.sprint && !this.ads))) this.resting();
  }
  update(dt) {
    if (!Number.isFinite(dt) || dt < 0 || dt > .25) throw Error('Invalid viewmodel timestep.');
    const aimSeconds=Math.max(.001,(this.sampler.pack.variant?.timingMs?.[this.ads?'adsIn':'adsOut']??100)/1000);
    this.adsBlend=Math.max(0,Math.min(1,this.adsBlend+(this.ads?1:-1)*dt/aimSeconds));
    if (this.aimHold) return { pose: this.sampler.sample(this.clip.name, this.clip.duration), clipTime: this.clip.duration, action: this.action, clip: this.clip.name, ads: this.ads, adsBlend:this.adsBlend, events: [], serial: this.serial };
    const before = this.time; this.time += dt;
    const events = [], clip = this.clip, duration = this.duration;
    // Carry loop cycles without losing notifies when render FPS is below 30.
    const first = this.loop ? Math.floor(before / duration) : 0, last = this.loop ? Math.floor(this.time / duration) : 0;
    for (let cycle = first; cycle <= last; cycle++) for (const n of clip.notifies) {
      const at = (cycle + n.time) * duration;
      if ((at > before || this.startNotifies && at === 0) && at <= this.time && (this.loop || at <= duration)) events.push({ ...n, clip: clip.name, cycle });
    }
    this.startNotifies = false;
    const pose = this.sampler.sample(clip.name, this.time / duration * clip.duration, this.loop);
    const clipTime = (this.loop ? this.time % duration : Math.min(this.time, duration)) / duration * clip.duration;
    const snapshot = { pose, clipTime, action: this.action, clip: clip.name, ads: this.ads, adsBlend:this.adsBlend, events, serial: this.serial };
    if (!this.loop && this.time >= duration) this.resting();
    return snapshot;
  }
}
export class M1911Viewmodel extends WeaponViewmodel {
  constructor(pack, data) { if (pack?.weapon !== 'm1911_zm' || pack.model !== 't5_weapon_1911_viewmodel_zm') throw Error('Not an original M1911 motion pack.'); super(pack, data); }
}
