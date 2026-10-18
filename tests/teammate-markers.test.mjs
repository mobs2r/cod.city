import test from 'node:test';
import assert from 'node:assert/strict';
import { mountTeammateMarkers } from '../web/game/teammate-markers.mjs';

test('teammate HUD reuses nodes across frames, culls safely and never renders enemy names', () => {
  let created = 0, measured = 0;
  const doc = { createElement(tag) {
    created++;
    return { tag, children: [], dataset: {}, style: {}, ownerDocument: doc,
      setAttribute() {}, append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } },
      remove() { const siblings = this.parent?.children; if (siblings) siblings.splice(siblings.indexOf(this), 1); },
    };
  } };
  const parent = doc.createElement('main');
  parent.getBoundingClientRect = () => { measured++; return { width: 1280, height: 720 }; };
  const hud = mountTeammateMarkers(parent), camera = { position: [0, 0, 64], yaw: 0, pitch: 0, fov: 65 };
  const ally = { id: 'a', name: '<Ally>', friendly: true, alive: true, position: [200, 0, 0] };
  const enemy = { id: 'e', name: 'Enemy', friendly: false, alive: true, position: [200, 0, 0] };
  const draw = players => hud.render(camera, players, { width: 1280, height: 720 });
  draw([ally, enemy]);
  const marker = hud.element.children[0], count = created;
  assert.equal(hud.element.children.length, 1);
  assert.equal(marker.children[1].textContent, '<Ally>');
  for (let i = 0; i < 120; i++) draw([ally, enemy]);
  assert.equal(created, count, 'steady frames do not rebuild the HUD');
  assert.equal(measured, 0, 'known viewport avoids synchronous layout reads');
  draw([{ ...ally, downed: true, name: 'Help' }]);
  assert.equal(marker.dataset.downed, 'true'); assert.equal(marker.children[2].hidden, false);
  assert.equal(marker.children[1].textContent, 'Help');
  draw([{ ...ally, position: [-200, 0, 0] }]); assert.equal(marker.hidden, true);
  draw([ally]); assert.equal(hud.element.children[0], marker); assert.equal(marker.hidden, false);
  assert.equal(marker.children[2].hidden, true);
  hud.render(camera, [ally], { enabled: false }); assert.equal(hud.element.hidden, true);
  draw([]); assert.equal(hud.element.children.length, 0);
  hud.dispose(); assert.equal(parent.children.length, 0);
});
