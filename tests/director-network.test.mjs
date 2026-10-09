import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCoopSession } from '../web/game/coop-session.mjs';
import { createDirectorNet } from '../web/game/director-net.mjs';
import { createMpNetMatch } from '../web/game/mp-net-match.mjs';
import { createDirectorCore, DIRECTOR_RULES } from '../web/game/ai/director-core.mjs';
import { createDirectorCampaign } from '../web/game/director-campaign.mjs';
import { directorWorldPresentation } from '../web/game/kino-renderer.mjs';

function relay() {
  const players = [{ id: 'host', host: true, role: 'director' }, { id: 'one', host: false }, { id: 'two', host: false }];
  const listeners = new Map(players.map(p => [p.id, new Set()])), sent = [];
  const links = Object.fromEntries(players.map(p => [p.id, {
    you: p.id, players, matchId: 'director-test',
    onRelay(fn) { listeners.get(p.id).add(fn); return () => listeners.get(p.id).delete(fn); },
    relay(kind, data) { sent.push({ from: p.id, kind, data }); for (const [id, handlers] of listeners) if (id !== p.id) for (const fn of handlers) fn({ from: p.id, kind, data: structuredClone(data) }); },
  }]));
  return { links, sent };
}
const campaign = phase => ({ phase, round: 1, winner: phase === 'over' ? 'director' : null, sectors: [{ id: 'sector_0', origin: [0,0,0] }], survivors: [{id:'one',points:1500,perks:[]}] });

test('terminal Director snapshot arrives without another simulation step', () => {
  const { links, sent } = relay(), received = [];
  const host = createCoopSession({ net: links.host, sendState: false, directorSnapshots: true });
  const client = createCoopSession({ net: links.one, sendState: false, directorSnapshots: true, onSnapshot: s => received.push(s) });
  host.step(.001, {}, { snapshot: () => ({ actors: [], campaign: campaign('assault') }) });
  host.publishSnapshot({ actors: [], campaign: campaign('over') });
  assert.deepEqual(received.map(s => s.campaign.phase), ['assault','over']);
  assert.equal(received[1].campaign.winner, 'director');
  assert.ok(sent.every(m => m.kind === 'zsnap'));
  host.dispose(); client.dispose();
});

test('Director survivors cannot shoot teammates, do not auto-respawn, and recover at a new round', () => {
  const { links } = relay(); let deaths = 0, respawns = 0;
  const player = createMpNetMatch({ net: links.one, localId: 'one', stats: {}, rules: () => null, roundSurvival: true, onLocalDeath: () => deaths++, onLocalRespawn: () => { respawns++; return { origin:[1,2,3] }; } });
  links.two.relay('hit', {target:'one',damage:1000});
  assert.equal(player.health,100);
  player.setMaxHealth(160); player.step(3,{pos:[0,0,0]}); assert.equal(player.health,160);
  links.host.relay('hit', {target:'one',damage:80}); assert.equal(player.health,80);
  player.heal(10); assert.equal(player.health,90);
  player.step(3,{pos:[0,0,0]}); assert.equal(player.health,160);
  links.host.relay('hit', {target:'one',damage:1000});
  player.step(30,{pos:[0,0,0]}); assert.equal(player.alive,false); assert.equal(deaths,1); assert.equal(respawns,0);
  assert.equal(player.roundRespawn(),true); assert.equal(player.roundRespawn(),false);
  assert.equal(player.health,160); assert.equal(respawns,1); player.dispose();
});

test('simultaneous sector request ids resolve only for their intended survivor', async () => {
  const { links } = relay(), sw = { infantry: {} };
  const one = createDirectorNet({net:links.one,sw,ai:()=>null,players:()=>[],stats:{}});
  const two = createDirectorNet({net:links.two,sw,ai:()=>null,players:()=>[],stats:{}});
  const first = one.request({action:'power',sector:'sector_0'}), second = two.request({action:'power',sector:'sector_0'});
  let secondDone = false; second.then(()=>secondDone=true);
  links.host.relay('director_action_result',{req:'s1',to:'one',ok:true,cost:1000});
  assert.equal((await first).cost,1000); assert.equal(secondDone,false);
  links.two.relay('director_action_result',{req:'s1',to:'two',ok:true,cost:0});
  await Promise.resolve(); assert.equal(secondDone,false, 'a survivor cannot forge host acknowledgement');
  links.host.relay('director_action_result',{req:'s1',to:'two',ok:false,reason:'already_owned'});
  assert.equal((await second).reason,'already_owned'); one.dispose(); two.dispose();
});

test('aliased mine-layer model retains its upgrade identity; non-unit upgrades do not charge', () => {
  let definition;
  const core = createDirectorCore({now:()=>0,players:()=>[],nav:p=>p,alive:()=>0,spawn:d=>{definition=d;return 'soldier';}});
  assert.ok(core.place({what:'claymore_guy',pos:[0,0,0]}).ok);
  assert.equal(definition.type,'claymore'); assert.equal(definition.upgradeKey,'claymore_guy');
  const model = createDirectorCampaign({sectors:[{id:'sector_0',origin:[0,0,0],capacity:8,installations:[]}],players:['one']});
  for (const kind of ['claymore','betty','mysterybox']) assert.equal(model.upgrade(kind,DIRECTOR_RULES.kinds).ok,false);
  assert.equal(model.state.credits,1000);
});

test('overhead cuts preserve authored terrain and hide sky brushes without hiding roofs', () => {
  assert.deepEqual(directorWorldPresentation('wc/sky_day'),{sky:true,terrain:false});
  assert.deepEqual(directorWorldPresentation('w/rus_ter_snow_softpacked'),{sky:false,terrain:true});
  assert.deepEqual(directorWorldPresentation('wc/rus_ter_road_01_snow_dirt_blend'),{sky:false,terrain:true});
  assert.deepEqual(directorWorldPresentation('w/roof_snow'),{sky:false,terrain:false});
});
