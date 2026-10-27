import test from 'node:test';
import assert from 'node:assert/strict';
import { FPSInput } from '../web/game/fps-input.mjs';
import { projectWorldPoint, friendlyMarkers } from '../web/game/teammate-markers.mjs';
import { classifyKill, feedNameStyle } from '../web/game/kill-feed.mjs';
import { scoreboardMarkup } from '../web/game/scoreboard.mjs';
import { createClientCvars, execCvarLine, readCvars } from '../web/game/client-cvars.mjs';
import { defaultEmoteWheel, normalizeEmoteWheel, emoteWheelPages, wheelSlotFromAngle, saveEmoteWheel, readEmoteWheel } from '../web/game/emote-wheel.mjs';
import { lineupCosmeticPlan, paintLineupIdentity } from '../web/game/lineup-cosmetics.mjs';
import { emoteImageUrl, relayNameStyle, emoteLibrary } from '../web/game/chat-protocol.mjs';
import { createEmotePlayback, OPERATOR_EMOTES } from '../web/operator-emotes.mjs';

const memory = () => {
  const bag = new Map();
  return { getItem: key => bag.has(key) ? bag.get(key) : null, setItem: (key, value) => bag.set(key, String(value)) };
};

test('friendly markers project teammates and skip enemies, yourself, and the dead', () => {
  const camera = { position: [0, 0, 64], yaw: 0, pitch: 0, fov: 65 };
  const ahead = projectWorldPoint(camera, [200, 0, 136], 1280, 720);
  assert.ok(ahead && ahead.depth > 8);
  assert.ok(Math.abs(ahead.x - 640) < 40, `x ${ahead?.x}`);
  assert.ok(ahead.y > 20 && ahead.y < 320, `y ${ahead?.y}`);
  assert.equal(projectWorldPoint(camera, [-40, 0, 64], 1280, 720), null);
  const marks = friendlyMarkers([
    { id: 'me', you: true, friendly: false, alive: true, position: [10, 0, 0], name: 'You' },
    { id: 'ally', friendly: true, alive: true, position: [20, 0, 0], name: 'Mason' },
    { id: 'down', friendly: true, alive: true, downed: true, position: [30, 0, 0], name: 'Reznov' },
    { id: 'enemy', friendly: false, alive: true, position: [40, 0, 0], name: 'Enemy' },
    { id: 'gone', friendly: true, alive: false, position: [50, 0, 0], name: 'Dead' },
  ]);
  assert.deepEqual(marks.map(m => m.id), ['ally', 'down']);
  assert.equal(marks[1].position[2], 36);
  assert.equal(marks[0].position[2], 72);
});

test('kill icons follow weapon family and Omerta name style colors the name', () => {
  assert.equal(classifyKill({ weapon: 'mp5_mp' }).family, 'smg');
  assert.equal(classifyKill({ weapon: 'm1911_zm' }).family, 'pistol');
  assert.equal(classifyKill({ weapon: 'ray_gun_zm' }).family, 'wonder');
  assert.equal(classifyKill({ weapon: 'frag_grenade_mp', location: 'head' }).family, 'explosive');
  assert.equal(classifyKill({ weapon: 'frag_grenade_mp', location: 'head' }).headshot, true);
  assert.equal(classifyKill({ weapon: 'knife_mp', kind: 'melee' }).family, 'melee');
  assert.equal(classifyKill({}).family, 'world');
  const style = feedNameStyle({ nameStyle: { color: '#39FF14', font: 'Courier New', profileNameColor: 'nope' }, team: 1 });
  assert.equal(style.color.toLowerCase(), '#39ff14');
  assert.equal(style.font, 'Courier New');
  assert.equal(feedNameStyle({ team: 1 }).color, '#ffb199');
  assert.equal(feedNameStyle({ nameStyle: { font: 'url(http://x)' } }).font, 'Arial');
});

test('scoreboard escapes names and keeps allies and axis apart', () => {
  const html = scoreboardMarkup({
    playlist: 'tdm', clock: '9:10', scores: [12, 4],
    players: [
      { id: 'a', name: '<script>', clan: 'CIA', side: 'allies', score: 12, kills: 3, deaths: 1, you: true, nameStyle: { color: '#9fd0ff', font: 'Arial' } },
      { id: 'b', name: 'Dragovich', side: 'axis', score: 4, kills: 1, deaths: 2, alive: false },
    ],
  });
  assert.match(html, /ALLIES/);
  assert.match(html, /AXIS/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /data-you="true"/);
  assert.match(html, /data-dead="true"/);
});

test('client cvars clamp, persist, and answer help, find, and toggle', () => {
  const storage = memory();
  const cvars = createClientCvars(storage);
  assert.equal(cvars.get('fov'), 65);
  assert.match(cvars.exec('fov 200').lines[0].text, /fov 130/);
  assert.equal(cvars.get('fov'), 130);
  assert.match(cvars.exec('sensitivity 0').lines[0].text, /0\.05/);
  assert.equal(cvars.get('sensitivity'), 0.05);
  cvars.exec('sensitivity 1');
  cvars.exec('cl_showpos 1');
  cvars.exec('toggle cl_showfps');
  const again = createClientCvars(storage);
  assert.equal(again.get('fov'), 130);
  assert.equal(again.get('cl_showpos'), 1);
  assert.equal(again.get('cl_showfps'), 1);
  assert.ok(cvars.exec('help').lines.some(line => line.text.startsWith('fov')));
  assert.ok(cvars.exec('find show').lines.some(line => line.text.includes('cl_showpos')));
  assert.match(cvars.exec('not_a_cvar').lines[0].text, /Unknown/);
  const loose = { fov: 10, cl_showpos: 4, nope: 1 };
  assert.equal(execCvarLine(readCvars(memory()), 'fov 90').changed, true);
  assert.equal(loose.nope, 1);
});

test('look scale and a suppressed console do not turn the view', () => {
  const input = new FPSInput();
  assert.equal(input.setLookScale(2), true);
  assert.equal(input.mouseRadiansPerPixel, 0.004);
  assert.equal(input.setLookScale(0), false);
  assert.equal(input.setLookScale(1000), false);
  input.active = true;
  input.mouse = [10, 4];
  input.lookSuppressed = true;
  const held = input.sample(1 / 60);
  assert.equal(held.yawDelta, 0);
  assert.equal(held.pitchDelta, 0);
});

test('emote wheel keeps eight known slots and a tap is the first slot', () => {
  const wheel = defaultEmoteWheel();
  assert.equal(wheel.length, 8);
  assert.equal(wheel[0], 'greeting');
  assert.deepEqual(wheel, OPERATOR_EMOTES.slice(0, 8).map(emote => emote.id));
  assert.deepEqual(normalizeEmoteWheel(['salute', 'nope']), ['salute', ...defaultEmoteWheel().slice(1)]);
  const pages = emoteWheelPages();
  assert.ok(pages.length > 1);
  assert.equal(pages.flat().length, OPERATOR_EMOTES.length);
  assert.equal(new Set(pages.flat()).size, OPERATOR_EMOTES.length);
  assert.equal(wheelSlotFromAngle(0, 0), 0);
  assert.equal(wheelSlotFromAngle(100, 0), 2);
  const storage = memory();
  saveEmoteWheel(storage, ['bow', 'victory']);
  assert.equal(readEmoteWheel(storage)[0], 'bow');
  assert.equal(readEmoteWheel(storage)[1], 'victory');
  const playback = createEmotePlayback();
  assert.equal(playback.select('dance-simple'), true);
  assert.equal(playback.selected.id, 'dance-simple');
  assert.equal(playback.select('not-an-emote'), false);
  assert.equal(playback.play(), true);
  assert.equal(playback.state.id, 'dance-simple');
});

test('post-game lineup plan uses the customizer head, cape, gloves, and calling card', () => {
  const appearance = {
    model: 'c_usa_cia_mp_body_camo', head: 'c_rus_spet_mp_body_standard', gloves: 'c_usa_cia_mp_body_armor',
    cape: { style: 'crimson' }, tint: '#112233', weapon: 'm1911_zm', weaponSkins: { m1911_zm: 'red-tiger-pattern' },
    playercard: { background: 'card_kino', name: 'Mason', clan: 'CIA' },
  };
  const catalog = {
    players: [{ id: 'c_usa_cia_mp_body_camo', name: 'CIA' }, { id: 'c_usa_cia_mp_body_armor', name: 'Armor gloves' }],
    heads: [{ id: 'c_rus_spet_mp_body_standard', name: 'Spetsnaz' }],
    weapons: [{ id: 'm1911_zm', name: 'M1911' }],
    finishes: [{ id: 'red-tiger-pattern', name: 'Red Tiger', available: true }],
    images: [{ kind: 'playercard', id: 'card_kino', route: '/api/customization/files/card_kino.png' }],
  };
  const plan = lineupCosmeticPlan(catalog, appearance, 'm1911_zm');
  assert.equal(plan.head.id, 'c_rus_spet_mp_body_standard');
  assert.equal(plan.gloves.id, 'c_usa_cia_mp_body_armor');
  assert.equal(plan.cape, 'crimson');
  assert.equal(plan.hideBackpack, true);
  assert.equal(plan.finishId, 'red-tiger-pattern');
  assert.equal(plan.card.id, 'card_kino');
  const card = { classList: { names: new Set(), toggle(name, on) { if (on) this.names.add(name); else this.names.delete(name); } }, style: { props: {}, setProperty(k, v) { this.props[k] = v; }, backgroundImage: '' }, dataset: {} };
  paintLineupIdentity(card, { nameStyle: { color: '#39ff14', font: 'Arial' } }, plan);
  assert.ok(card.classList.names.has('has-calling-card'));
  assert.match(card.style.backgroundImage, /card_kino/);
  assert.equal(card.dataset.head, 'c_rus_spet_mp_body_standard');
  assert.equal(card.dataset.cape, 'crimson');
  assert.equal(card.dataset.callingCard, 'card_kino');
  assert.equal(card.style.props['--lineup-name'], '#39ff14');
});

test('Steam, Twitch, and Kick image hosts used by Omerta stay images, and foreign hosts do not', () => {
  const steam = 'https://cdn.fastly.steamstatic.com/economy/emoticon/blob';
  const twitch = 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0';
  const bttv = 'https://cdn.betterttv.net/emote/abc/2x';
  const kick = 'https://files.kick.com/emotes/37226/fullsize';
  assert.equal(emoteImageUrl({ name: 'blob', provider: 'steam', iconUrl: steam }), steam);
  assert.equal(emoteImageUrl({ name: 'kappa', provider: 'twitch', iconUrl: twitch }), twitch);
  assert.equal(emoteImageUrl({ name: 'pepe', provider: 'twitch', iconUrl: bttv }), bttv);
  assert.equal(emoteImageUrl({ name: 'kickpog', provider: 'kick', iconUrl: kick }), kick);
  assert.equal(emoteLibrary([{ name: 'evil', provider: 'twitch', iconUrl: 'https://evil.example/x.png', count: 1 }]).length, 0);
  assert.equal(emoteImageUrl({ name: 'bad', provider: 'steam', iconUrl: 'https://not-steam.example/economy/emoticon/bad' }), 'https://community.cloudflare.steamstatic.com/economy/emoticon/bad');
  assert.equal(relayNameStyle({ color: '#39FF14', font: 'Courier New' }).color, '#39ff14');
  assert.equal(relayNameStyle({ color: '#e4ebdb', font: 'Arial' }), null);
  assert.equal(relayNameStyle({ color: 'red', font: 'Comic Sans; }' }), null);
});
