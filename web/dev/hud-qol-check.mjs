import { mountMatchShell } from '../game/match-shell.mjs';
import { paintRichText } from '../game/kill-feed.mjs';
import { paintLineupIdentity, lineupCosmeticPlan } from '../game/lineup-cosmetics.mjs';
import { mountEmoteWheel } from '../game/emote-wheel.mjs';
import { createClientCvars } from '../game/client-cvars.mjs';
import { mountDevConsole } from '../game/dev-console.mjs';

const stage = document.querySelector('#stage');
const shot = new URLSearchParams(location.search).get('shot') || 'all';
const notes = [];
const say = line => notes.push(line);

const players = [
  { id: 'you', name: 'Mason', clan: 'CIA', you: true, friendly: false, alive: true, side: 'allies', team: 0, score: 18, kills: 9, deaths: 2, position: [0, 0, 0], nameStyle: { color: '#39ff14', font: 'Courier New' }, emotes: [] },
  { id: 'ally', name: 'Reznov', you: false, friendly: true, alive: true, side: 'allies', team: 0, score: 11, kills: 6, deaths: 3, position: [180, 18, 0], nameStyle: { color: '#9fd0ff', font: 'Trebuchet MS' } },
  { id: 'down', name: 'Woods', you: false, friendly: true, alive: true, downed: true, side: 'allies', team: 0, score: 4, kills: 2, deaths: 4, position: [150, -40, 0] },
  { id: 'axis', name: 'Dragovich', you: false, friendly: false, alive: false, side: 'axis', team: 1, score: 7, kills: 4, deaths: 6, position: [90, 80, 0], nameStyle: { color: '#ffb199', font: 'Georgia' } },
];
const feed = [
  { killer: 'you', victim: 'axis', weapon: 'mp5_mp', location: 'head', until: 1e15 },
  { killer: 'axis', victim: 'ally', weapon: 'frag_grenade_mp', kind: 'explosive', until: 1e15 },
  { killer: null, victim: 'down', weapon: '', kind: '', until: 1e15 },
  { killer: 'ally', victim: 'axis', weapon: 'ray_gun_zm', until: 1e15 },
];
const emotes = [
  { name: 'steamhappy', code: ':steamhappy:', provider: 'steam', url: 'https://community.cloudflare.steamstatic.com/economy/emoticon/steamhappy' },
  { name: 'kappa', code: ':kappa:', provider: 'twitch', url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0' },
  { name: 'kickpog', code: ':kickpog:', provider: 'kick', url: 'https://files.kick.com/emotes/37226/fullsize' },
];

function scoreCard() {
  stage.insertAdjacentHTML('beforeend', `<div class="kino-hud mp-hud" aria-hidden="true">
    <div class="mp-score"><b data-score-allies>18</b><span data-clock>9:41</span><b data-score-axis>7</b></div>
    <div class="kino-crosshair"><i></i><i></i><i></i><i></i></div>
  </div>
  <div class="dedicated-hud"><div class="dedicated-status"><span data-mode>TEAM DEATHMATCH</span><strong>18</strong><span data-score>AXIS 7</span></div></div>`);
  const card = stage.querySelector('.mp-score').getBoundingClientRect();
  const dedicated = stage.querySelector('.dedicated-status').getBoundingClientRect();
  const center = card.left + card.width / 2;
  say(`mp-score top ${card.top.toFixed(0)} center ${center.toFixed(0)} top-center ${card.top < 80 && Math.abs(center - 640) < 80}`);
  say(`dedicated-status top ${dedicated.top.toFixed(0)} center ${(dedicated.left + dedicated.width / 2).toFixed(0)}`);
}

function mountShell() {
  const canvas = document.createElement('canvas');
  canvas.width = 1280; canvas.height = 720; stage.append(canvas);
  const input = { setLookScale() { return true; }, invertY: false, lookSuppressed: false };
  const controller = { setHipFov(value) { this.fov = value; return true; }, fov: 65 };
  const adapter = { playEmote(id) { say('played ' + id); return true; }, hudSnapshot: () => ({ playlist: 'tdm', ffa: false, clock: '9:41', scores: [18, 7], feed, players }) };
  const shell = mountMatchShell({ parent: stage, canvas, input, controller, adapter, capture() {} });
  const camera = { position: [0, 0, 64], yaw: 0, pitch: 0, fov: 65, forward: [1, 0, 0] };
  shell.frame({ camera, state: { position: [0, 0, 0], velocity: [120, 0, 0] } });
  return { shell, input, controller };
}

if (shot === 'score' || shot === 'board' || shot === 'all' || shot === 'report') scoreCard();
if (shot === 'markers' || shot === 'feed' || shot === 'board' || shot === 'all' || shot === 'report') {
  const { shell } = mountShell();
  say(`markers ${stage.querySelectorAll('.tm-marker').length}`);
  say(`feed rows ${stage.querySelectorAll('.kill-row').length} icons ${stage.querySelectorAll('.kill-icon svg').length}`);
  say(`name font ${stage.querySelector('.kill-name')?.style.fontFamily || ''}`);
  if (shot === 'board' || shot === 'all' || shot === 'report') {
    stage.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', bubbles: true, cancelable: true }));
    shell.frame({ camera: { position: [0, 0, 64], yaw: 0, pitch: 0, fov: 65 }, state: { position: [0, 0, 0], velocity: [0, 0, 0] } });
    say(`scoreboard open ${!stage.querySelector('.match-scoreboard')?.hidden}`);
  }
}
if (shot === 'console' || shot === 'report') {
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)) };
  const cvars = createClientCvars(storage);
  const ui = mountDevConsole(stage, cvars);
  ui.exec('help');
  ui.exec('fov 90');
  ui.exec('cl_showpos 1');
  ui.exec('sensitivity 1.5');
  stage.querySelector('.dev-console').hidden = false;
  say(`console lines ${stage.querySelectorAll('.dev-console-log p').length}`);
  say(`saved fov ${createClientCvars(storage).get('fov')} showpos ${createClientCvars(storage).get('cl_showpos')}`);
}
if (shot === 'wheel' || shot === 'all') {
  const wheel = mountEmoteWheel(stage, { play: id => say('wheel ' + id) });
  wheel.show();
  wheel.aim(80, -10);
  say(`wheel slots ${stage.querySelectorAll('.emote-wheel button').length} checked ${stage.querySelector('.emote-wheel [aria-checked=true]')?.textContent}`);
}
if (shot === 'emotes' || shot === 'all' || shot === 'report') {
  const line = document.createElement('p');
  line.className = 'kill-row';
  paintRichText(line, 'gg :steamhappy: :kappa: :kickpog:', emotes);
  line.style.cssText = 'position:absolute;left:48px;top:80px;font-size:22px;background:#06140fe6;padding:12px 16px';
  stage.append(line);
  const imgs = [...line.querySelectorAll('img')];
  for (const img of imgs) {
    const tag = document.createElement('small');
    tag.textContent = img.dataset.provider || 'emote';
    tag.style.cssText = 'margin:0 10px 0 2px;letter-spacing:.08em;text-transform:uppercase;color:#d7ffe8';
    img.after(tag);
  }
  await Promise.all(imgs.map(img => img.complete && img.naturalWidth ? null : new Promise(resolve => {
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
    setTimeout(resolve, 4000);
  })));
  say(`emote images ${imgs.map(img => `${img.dataset.provider}:${img.naturalWidth || 0}`).join(' ')}`);
}
if (shot === 'card' || shot === 'all' || shot === 'report') {
  const appearance = { model: 'c_usa_cia_mp_body_camo', head: 'c_rus_spet_mp_body_standard', gloves: 'c_usa_cia_mp_body_armor', cape: { style: 'crimson' }, weapon: 'm1911_zm', weaponSkins: { m1911_zm: 'red-tiger-pattern' }, playercard: { background: 'card_kino', name: 'Mason' } };
  const catalog = { players: [{ id: 'c_usa_cia_mp_body_camo' }, { id: 'c_usa_cia_mp_body_armor' }], heads: [{ id: 'c_rus_spet_mp_body_standard' }], weapons: [{ id: 'm1911_zm' }], finishes: [{ id: 'red-tiger-pattern', available: true }], images: [{ kind: 'playercard', id: 'card_kino', route: '/web/dev/hud-qol-card.svg' }] };
  const plan = lineupCosmeticPlan(catalog, appearance, 'm1911_zm');
  const card = document.createElement('article');
  card.className = 'aar-operator';
  card.style.cssText = 'position:absolute;right:24px;bottom:24px;width:280px;min-height:120px;padding:16px';
  card.innerHTML = '<strong>Mason</strong><small>Crimson cape · Spetsnaz head</small>';
  paintLineupIdentity(card, { nameStyle: { color: '#39ff14', font: 'Courier New' } }, plan);
  stage.append(card);
  say(`card head ${card.dataset.head} cape ${card.dataset.cape} card ${card.dataset.callingCard} finish ${card.dataset.finish}`);
}

const report = document.createElement('pre');
report.id = 'report';
report.textContent = notes.join('\n');
stage.append(report);
document.title = 'HUD QoL ' + shot;
