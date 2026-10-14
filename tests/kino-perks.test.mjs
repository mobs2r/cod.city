import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPerks, PERK_RELOAD_MULTIPLIER, PERK_RATE_MULTIPLIER, JUGGERNAUT_HEALTH } from '../web/game/kino-perks.mjs';
import { createKinoPower } from '../web/game/kino-pap.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createBarriers } from '../web/game/kino-barriers.mjs';

// MapEnts shapes for the four Kino machines (build/kino-map.json).
const machine = (perk, model, origin) => ({ perk, origin, machine: { model, origin, angles: [0, 180, 0] } });
const MAP = { power: { origin: [-488, 1246, 34], handle: { origin: [-487, 1238, 30], angles: [0, 180, 90] } },
  perks: [machine('specialty_quickrevive', 'zombie_vending_revive', [527, -1261, 106]), machine('specialty_fastreload', 'zombie_vending_sleight', [1269, 143, 29]), machine('specialty_rof', 'zombie_vending_doubletap', [-1730, -375, 39]), machine('specialty_armorvest', 'zombie_vending_jugg', [-328, -490, 53])] };
const bottle = { firstRaiseTime: 2800, raiseTime: 2100, dropTime: 900, clipSize: 0, fireTime: 0, damage: 0 };
const STATS = { m1911_zm: { clipSize: 8, fireTime: 100, damage: 20, startRounds: 32, maxRounds: 80, raiseTime: 300, dropTime: 200, reloadTime: 1000, reloadEmptyTime: 1200 },
  zombie_perk_bottle_jugg: bottle, zombie_perk_bottle_revive: bottle, zombie_perk_bottle_sleight: bottle, zombie_perk_bottle_doubletap: bottle };
const PLAYER = { sprint: false, dive: 'none', position: [0, 0, 0], eyeHeight: 60 };
function setup(points = 20000) {
  const power = createKinoPower(MAP), perks = createPerks({ map: MAP, stats: STATS, power });
  const inventory = createInventory({ stats: STATS, trace: () => ({ fraction: 1, normal: [0, 0, 1] }) }); inventory.give('m1911_zm');
  const ctx = { inventory, economy: createKinoEconomy({ start: points }) };
  const tick = (s, packet = {}) => { for (let t = 0; t < s; t += 1 / 60) { power.step(1 / 60); inventory.step(packet, 1 / 60, PLAYER); perks.step(1 / 60, ctx); } };
  tick(.5);
  return { power, perks, ctx, tick, use: perk => perks.interactables.find(i => i.perk === perk).use(ctx) };
}

test('original costs; only solo Quick Revive works before power', () => {
  const { perks, power, use, ctx, tick } = setup();
  assert.equal(use('specialty_armorvest').reason, 'need_power');
  assert.match(perks.interactables.find(i => i.perk === 'specialty_quickrevive').hint(), /\[Cost: 500\]/);
  power.interactable.use(); tick(.6);
  assert.deepEqual(perks.interactables.map(i => i.hint().match(/Cost: (\d+)/)?.[1]), ['500', '3000', '2000', '2500']);
  assert.ok(perks.view().every(v => v.model.endsWith('_on')));
  assert.equal(ctx.economy.points, 20000);
});

test('downing during a bottle cancels the pending perk grant', () => {
  const { perks, use, ctx, tick } = setup();
  use('specialty_quickrevive');
  assert.equal(perks.playerDowned(ctx).selfRevive, false);
  tick(5);
  assert.deepEqual(perks.owned, []);
  assert.equal(perks.player.lives, 0);
});

test('drinking keeps the gun: drop, 2.8 s bottle, raise, then Juggernog sets max health 160', () => {
  const { perks, power, use, ctx, tick } = setup();
  power.interactable.use(); tick(.6);
  assert.equal(use('specialty_armorvest').bought, true); assert.equal(ctx.economy.points, 17500);
  assert.equal(ctx.inventory.state.phase, 'dropping-to-drink'); assert.equal(use('specialty_rof').reason, 'busy');
  tick(.25); assert.equal(ctx.inventory.state.phase, 'occupied'); assert.equal(perks.has('specialty_armorvest'), false);
  tick(2.8); assert.equal(ctx.inventory.state.weapon, 'm1911_zm', 'SwitchToWeapon(gun) after the bottle');
  tick(.4); assert.equal(perks.has('specialty_armorvest'), true); assert.equal(perks.player.maxHealth, JUGGERNAUT_HEALTH);
  assert.equal(use('specialty_armorvest').reason, 'owned');
  assert.equal(perks.interactables.find(i => i.perk === 'specialty_armorvest').enabled(), false, 'check_player_has_perk hides the trigger');
});

test('Speed Cola halves reload times and Double Tap scales fire time by the retail Wii dvars', () => {
  assert.equal(PERK_RELOAD_MULTIPLIER, .5); assert.equal(PERK_RATE_MULTIPLIER, .75);
  const { power, use, ctx, tick } = setup();
  power.interactable.use(); tick(.6);
  use('specialty_fastreload'); tick(4); use('specialty_rof'); tick(4);
  const inv = ctx.inventory;
  tick(1 / 60, { fire: true, pressed: { fire: true } });
  const start = inv.state.shots; let t = 0;
  while (inv.state.shots === start && t < 1) { tick(1 / 60, { fire: true, pressed: { fire: true } }); tick(1 / 60, {}); t += 2 / 60; }
  for (let i = 0; i < 8 && inv.state.clip > 0; i++) { tick(1 / 60, { fire: true, pressed: { fire: true } }); tick(.1); }
  assert.equal(inv.state.clip, 0);
  tick(1 / 60, { reload: true, pressed: { reload: true } }); assert.equal(inv.state.phase, 'reloading');
  tick(.55); assert.equal(inv.state.phase, 'reloading', '1200 ms empty reload x 0.5 = 600 ms');
  tick(.1); assert.equal(inv.state.clip, 8);
});

test('solo Quick Revive grants a life per purchase and the machine leaves after the third', () => {
  const { perks, use, tick, ctx } = setup();
  for (let i = 0; i < 3; i++) {
    assert.equal(use('specialty_quickrevive').bought, true); tick(4.5);
    assert.equal(perks.player.lives, 1);
    assert.equal(perks.interactables.find(x => x.perk === 'specialty_quickrevive').enabled(), false, 'trigger off while a life is held');
    assert.equal(perks.playerDowned(ctx).selfRevive, true);
    assert.equal(perks.has('specialty_quickrevive'), false);
  }
  assert.equal(ctx.economy.points, 20000 - 1500);
  assert.equal(perks.interactables.find(x => x.perk === 'specialty_quickrevive').enabled(), false, 'no fourth solo life');
  tick(5.1);
  assert.equal(perks.reviveMachineGone, true, 'revive_solo_fx: the machine rises and is deleted');
  assert.equal(perks.view().find(v => v.perk === 'specialty_quickrevive').visible, false);
});
test('Speed Cola uses the fast replace_chunk path for boards', () => {
  const windows = [{ name: 'w', origin: [0, -48, 0], angles: [0, 90, 0], cost: 10, clip: 1, trigger: { origin: [0, 0, 0], radius: 36, height: 64 }, chunks: [{ model: 2, origin: [0, 0, 50], angles: [0, 0, 0], noteworthy: '1', parameters: 'board' }] }];
  const b = createBarriers({ windows, trace: () => ({ fraction: 0 }), random: () => .5 }), economy = createKinoEconomy({ start: 0 }), player = { position: [0, 0, 5] };
  b.tear(0, 1); for (let t = 0; t < 3; t += 1 / 60) b.step(1 / 60, { player, holdingUse: false, economy });
  for (let t = 0; t < .32; t += 1 / 60) b.step(1 / 60, { player, holdingUse: true, economy, speedCola: true });
  assert.equal(b.windows[0].chunks[0].state, 'repaired', 'board back in about 0.3 s instead of 1.1 s');
});

test('going prone at a perk machine pays 100 once per machine per game (borrowed)', () => {
  const { perks, ctx } = setup(500);
  const at = (position, stance) => perks.step(1 / 60, { ...ctx, player: { position, stance } });
  at([527, -1230, 80], 'stand'); at([527, -1230, 80], 'crouch');
  assert.equal(ctx.economy.points, 500, 'standing or crouching pays nothing');
  at([527, -1230, 80], 'prone'); assert.equal(ctx.economy.points, 600);
  at([527, -1230, 80], 'prone'); at([527, -1230, 80], 'stand'); at([527, -1230, 80], 'prone');
  assert.equal(ctx.economy.points, 600, 'once per machine');
  at([-328, -440, 20], 'prone'); assert.equal(ctx.economy.points, 700, 'each machine pays once');
  at([0, 0, 0], 'prone'); assert.equal(ctx.economy.points, 700, 'nowhere near a machine');
  assert.deepEqual(perks.state.proneBonus.sort(), ['specialty_armorvest', 'specialty_quickrevive']);
});
