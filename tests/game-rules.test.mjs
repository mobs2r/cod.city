import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS, makeWeapon, beginReload, updateWeapon, consumeShot, canOccupy, findPath, zombieWave } from '../web/game/rules.mjs';

test('shots respect cooldown, reload blocks firing and conserves ammo', () => {
  const weapon = makeWeapon(WEAPONS[0]);
  assert.equal(consumeShot(weapon), true);
  assert.equal(consumeShot(weapon), false);
  assert.equal(weapon.ammo, 7);
  assert.equal(beginReload(weapon), true);
  assert.equal(consumeShot(weapon), false);
  updateWeapon(weapon, 1);
  assert.equal(weapon.ammo, 7);
  updateWeapon(weapon, 1);
  assert.equal(weapon.ammo, 8);
  assert.equal(weapon.reserve, 79);
  weapon.ammo = 0; weapon.reserve = 3;
  beginReload(weapon); updateWeapon(weapon, 3);
  assert.equal(weapon.ammo, 3); assert.equal(weapon.reserve, 0);
});

test('enemy navigation finds a walkable route around cover', () => {
  const obstacles = [{ minX: -2, maxX: 2, minZ: -4, maxZ: 4 }];
  const path = findPath({ x: -5, z: 0 }, { x: 5, z: 0 }, obstacles);
  assert.ok(path.length > 10);
  assert.ok(path.every(point => canOccupy(point.x, point.z, .38, obstacles)));
  assert.ok(path.some(point => Math.abs(point.z) > 4));
  assert.equal(canOccupy(0, 0, .38, obstacles), false);
});

test('Zombies waves scale health and count while capping speed and population', () => {
  assert.ok(zombieWave(5).health > zombieWave(1).health);
  assert.ok(zombieWave(5).count > zombieWave(1).count);
  assert.equal(zombieWave(100).count, 45);
  assert.equal(zombieWave(100).speed, 3.4);
});
