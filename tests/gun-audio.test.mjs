import { test } from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeGunshot, synthesizeReload, createGunAudio, cueGunshot, cueReload, isSuppressed, gunClass } from '../web/game/gun-audio.mjs';

function fakeContext() {
  const node = () => ({ connect(next) { return next; } });
  return class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = 'running';
      this.destination = node();
      this.listener = { positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 }, forwardX: { value: 0 }, forwardY: { value: 0 }, forwardZ: { value: 0 }, upX: { value: 0 }, upY: { value: 1 }, upZ: { value: 0 } };
      this.starts = 0;
    }
    createGain() { return { gain: { value: 1 }, ...node() }; }
    createBuffer(_c, length, rate) { const data = new Float32Array(length); return { length, sampleRate: rate, getChannelData: () => data }; }
    createBufferSource() { const self = this; return { buffer: null, connect(next) { return next; }, start() { self.starts++; }, stop() {}, onended: null }; }
    createPanner() { return { panningModel: '', distanceModel: '', refDistance: 1, maxDistance: 1, rolloffFactor: 1, positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 }, ...node() }; }
    resume() { return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
  };
}

test('synthesized shots differ by weapon and distance, and stay inside unity', () => {
  const rifle = synthesizeGunshot('rifle', { seed: 3 });
  const pistol = synthesizeGunshot('pistol', { seed: 3 });
  const distant = synthesizeGunshot('rifle', { seed: 3, distant: true });
  assert.equal(gunClass('m16_mp'), 'rifle');
  assert.equal(gunClass('m1911_mp'), 'pistol');
  assert.notEqual(rifle.pcm.length, pistol.pcm.length);
  assert.ok(distant.pcm.length > rifle.pcm.length);
  let rifleEnergy = 0, distantEnergy = 0;
  for (let i = 0; i < rifle.pcm.length; i++) rifleEnergy += rifle.pcm[i] * rifle.pcm[i];
  for (let i = 0; i < distant.pcm.length; i++) distantEnergy += distant.pcm[i] * distant.pcm[i];
  assert.ok(distantEnergy / distant.pcm.length < rifleEnergy / rifle.pcm.length);
  for (const sample of [rifle, pistol, distant, synthesizeReload('rifle', { empty: true })]) {
    assert.ok(sample.pcm.some(n => n !== 0));
    assert.ok(Math.max(...sample.pcm.map(Math.abs)) <= 1);
  }
});

test('3D shots past the distant range are flagged, suppressed guns are quieter, and retail aliases win', () => {
  const audio = createGunAudio({ AudioContextImpl: fakeContext(), up: 'z' });
  audio.listen([0, 0, 0], [1, 0, 0]);
  const near = audio.shot({ weapon: 'mp5k_mp', position: [200, 0, 0], local: false });
  audio.context.currentTime += 1;
  const far = audio.shot({ weapon: 'mp5k_mp', position: [2000, 0, 0], local: false });
  audio.context.currentTime += 1;
  const quiet = audio.shot({ weapon: 'm16_sd', position: [200, 0, 0], local: false });
  assert.equal(near.distant, false);
  assert.equal(far.distant, true);
  assert.equal(isSuppressed('m16_sd'), true);
  assert.equal(quiet.suppressed, true);
  assert.equal(audio.played, 3);
  const bank = new Set(['wpn_m16_fire']);
  const played = [];
  const retail = { has: alias => bank.has(alias), play: alias => played.push(alias) };
  assert.equal(cueGunshot({ retailAudio: retail, alias: 'wpn_m16_fire', gunAudio: audio, weapon: 'm16_mp' }), 'retail');
  assert.equal(played[0], 'wpn_m16_fire');
  assert.equal(cueGunshot({ retailAudio: retail, alias: 'missing', gunAudio: audio, weapon: 'm16_mp' }), 'synth');
  assert.equal(cueReload({ retailAudio: retail, alias: '', gunAudio: audio, weapon: 'm16_mp', empty: true }), 'synth');
  audio.dispose();
});
