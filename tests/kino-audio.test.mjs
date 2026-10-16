import test from 'node:test';
import assert from 'node:assert/strict';
import { createKinoAudio } from '../web/game/kino-audio.mjs';
import { animationSoundAliases } from '../web/game/kino-sound-events.mjs';
class Node { constructor() { this.gain = { value: 1 }; } connect() { return this; } disconnect() {} stop() { this.stopped = true; this.onended?.(); } start() { this.started = true; } }
class Context { constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; this.sources = []; } createGain() { return new Node(); } createBuffer(c, size) { return { getChannelData: () => new Float32Array(size) }; } createBufferSource() { const n = new Node(); this.sources.push(n); return n; } close() { this.state = 'closed'; } }
class PillContext extends Context {constructor(){super();this.sampleRate=22050;}createBiquadFilter(){const n=new Node();n.frequency={value:0};return n;}}
const decoded = [{ pcm: new Int16Array([0, 300, -300]), rate: 32000 }];
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
test('dry pill cue needs no bottle sample and its voice is stopped on exit',()=>{
 const audio=createKinoAudio({AudioContextImpl:PillContext,session:{sounds:[],loadSound:async()=>[]}});audio.pillSwallow();assert.equal(audio.context.sources.length,1);assert.equal(audio.context.sources[0].started,true);audio.dispose();assert.equal(audio.context.sources[0].stopped,true);audio.pillSwallow();assert.equal(audio.context.sources.length,1);
});
test('original sndnt animation markers resolve to exact sound aliases, not all notifies', () => {
  assert.deepEqual(animationSoundAliases({ clips: [{ notifies: [{ name: 'sndnt#fly_colt45_mag_out' }, { name: 'rmbnt#reload_clipin' }, { name: 'sndnt#fly_colt45_mag_out' }] }] }), ['fly_colt45_mag_out']);
});
test('audio caches native decoding, missing aliases are silent, decoded voices start and clean up', async () => {
  let loads = 0; const audio = createKinoAudio({ AudioContextImpl: Context, session: { sounds: ['reload'], loadSound: async () => { loads++; return decoded; } } });
  audio.warm(['reload']); await flush(); audio.play('reload'); audio.play('missing'); await flush(); assert.equal(loads, 1); assert.equal(audio.context.sources.length, 1); assert.equal(audio.context.sources[0].started, true);
  audio.dispose(); assert.equal(audio.context.sources[0].stopped, true);
});
test('slow first decode does not replay stale gunshots or start sounds after disposing the match', async () => {
  let resolve; const audio = createKinoAudio({ AudioContextImpl: Context, session: { sounds: ['shot'], loadSound: () => new Promise(r => { resolve = r; }) } });
  audio.play('shot'); audio.context.currentTime = 1; resolve(decoded); await flush(); assert.equal(audio.context.sources.length, 0);
  audio.play('shot'); audio.dispose(); await flush(); assert.equal(audio.context.sources.length, 0);
});
test('important announcer/music cues survive a slow first decode but never play after exit',async()=>{
  let resolve;const audio=createKinoAudio({AudioContextImpl:Context,session:{sounds:['round'],loadSound:()=>new Promise(r=>{resolve=r;})}});
  audio.play('round',{maxDelay:5});audio.context.currentTime=1;resolve(decoded);await flush();assert.equal(audio.context.sources.length,1);audio.dispose();
});
test('cancelling a perk stops its current sounds and prevents delayed notifies after downing',async()=>{
 let resolve;const audio=createKinoAudio({AudioContextImpl:Context,session:{sounds:['open','swallow'],loadSound:alias=>alias==='open'?Promise.resolve(decoded):new Promise(r=>resolve=r)}});
 audio.play('open',{group:'perk-bottle'});audio.play('swallow',{group:'perk-bottle'});await flush();assert.equal(audio.context.sources.length,1);audio.stopGroup('perk-bottle');assert.equal(audio.context.sources[0].stopped,true);resolve(decoded);await flush();assert.equal(audio.context.sources.length,1);audio.dispose();
});
