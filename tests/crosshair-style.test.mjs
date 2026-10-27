import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientCvars } from '../web/game/client-cvars.mjs';
import { scoreboardMarkup } from '../web/game/scoreboard.mjs';
import {
  CROSSHAIR_PRESETS, COSMETIC_WEAPON_GAP, acceptCrosshairCode, cosmeticGap, crosshairDefaults, crosshairPixels,
  crosshairPlayerInfo, decodeCrosshair, encodeCrosshair, findCrosshairPlayer, planCrosshairImport, presetById,
  readCrosshairText, styleFromCvarBag, writeCrosshairExtras, loadCrosshairState,
} from '../web/game/crosshair-style.mjs';

const memory = () => {
  const bag = new Map();
  return { getItem: key => bag.has(key) ? bag.get(key) : null, setItem: (key, value) => bag.set(key, String(value)) };
};

test('share codes round-trip, reject bad text, and stay separate from other player info', () => {
  const code = encodeCrosshair(crosshairDefaults());
  assert.match(code, /^CX1-[A-Z2-7]{8,160}$/);
  assert.equal(acceptCrosshairCode(code), code);
  assert.equal(acceptCrosshairCode(`  ${code}  `), code);
  assert.equal(code.length <= 164, true);
  assert.equal(acceptCrosshairCode(code.toLowerCase()), null);
  assert.equal(acceptCrosshairCode('CX1-!!!!!!!!'), null);
  assert.equal(acceptCrosshairCode(`CX1-${'A'.repeat(161)}`), null);
  assert.equal(acceptCrosshairCode(`${code}extra`), null);
  assert.equal(acceptCrosshairCode('<script>'), null);
  assert.equal(acceptCrosshairCode(''), null);
  assert.deepEqual(crosshairPlayerInfo(code), { crosshair: code });
  assert.deepEqual(crosshairPlayerInfo('nope'), {});
  const decoded = decodeCrosshair(code);
  assert.equal(encodeCrosshair(decoded.style, decoded.profiles), code);
  for (const preset of CROSSHAIR_PRESETS) {
    const shared = encodeCrosshair(preset.style);
    assert.equal(acceptCrosshairCode(shared), shared, preset.id);
    assert.equal(decodeCrosshair(shared).style.size, preset.style.size);
  }
});

test('defaults match the stock bars and motion stays cosmetic', () => {
  assert.deepEqual(crosshairPixels(5, 1, 1), { length: 9, inner: 8, thick: 2 });
  const stock = crosshairDefaults();
  assert.equal(cosmeticGap(stock, { firing: true }), stock.gap);
  assert.equal(cosmeticGap({ ...stock, recoil: 1 }, { firing: true }), stock.gap + 2);
  assert.equal(cosmeticGap({ ...stock, style: 3 }, { firing: true, weaponClass: 'shotgun' }), stock.gap + 2);
  assert.equal(cosmeticGap({ ...stock, gapWeapon: 1 }, { weaponClass: 'shotgun' }), stock.gap + COSMETIC_WEAPON_GAP.shotgun);
  assert.equal(cosmeticGap({ ...stock, gapWeapon: 1 }, { weaponClass: 'rifle', firing: true }), stock.gap);
});

test('command paste and profiles import, and undo keeps the previous code', () => {
  const parsed = readCrosshairText('cl_crosshairsize 2; cl_crosshairgap -2\ncl_crosshairdot 1');
  assert.equal(parsed.style.size, 2);
  assert.equal(parsed.style.gap, -2);
  assert.equal(parsed.style.dot, 1);
  assert.equal(parsed.profiles.rifle, null);
  const current = presetById('dot').style;
  const plan = planCrosshairImport(current, { rifle: current }, 'cl_crosshairsize 4');
  assert.equal(plan.profiles.rifle, null);
  assert.equal(acceptCrosshairCode(plan.undo), plan.undo);
  const withProfile = encodeCrosshair(crosshairDefaults(), { sniper: presetById('tight-green').style });
  const back = decodeCrosshair(withProfile);
  assert.equal(back.profiles.sniper.color, 1);
  assert.equal(encodeCrosshair(back.style, back.profiles), withProfile);
  const storage = memory();
  const cvars = createClientCvars(storage);
  writeCrosshairExtras(storage, { profiles: { pistol: presetById('dot').style }, undo: withProfile });
  cvars.exec('fov 90');
  const saved = loadCrosshairState(storage);
  assert.equal(saved.undo, withProfile);
  assert.equal(saved.profiles.pistol.dot, 1);
  assert.equal(cvars.get('fov'), 90);
});

test('crosshair_copy finds a player and the scoreboard only offers other humans', () => {
  const players = [
    { id: 'me', name: 'Mason', you: true, crosshair: encodeCrosshair(crosshairDefaults()) },
    { id: 'p2', userid: 4, name: 'Woods', crosshair: encodeCrosshair(presetById('dot').style) },
    { id: 'bot-1', name: 'Bot', bot: true, crosshair: encodeCrosshair(presetById('dot').style) },
  ];
  assert.equal(findCrosshairPlayer(players, '#p2').name, 'Woods');
  assert.equal(findCrosshairPlayer(players, '#4').name, 'Woods');
  assert.equal(findCrosshairPlayer(players, 'woo').name, 'Woods');
  assert.equal(findCrosshairPlayer(players, 'nobody'), null);
  const html = scoreboardMarkup({ players, ffa: true });
  assert.match(html, /data-copy-crosshair="p2"/);
  assert.equal(html.includes('data-copy-crosshair="me"'), false);
  assert.equal(html.includes('data-copy-crosshair="bot-1"'), false);
  assert.match(html, /Copy crosshair/);
  const storage = memory();
  const cvars = createClientCvars(storage);
  assert.equal(cvars.exec('crosshair_export').effect.type, 'crosshair_export');
  assert.equal(cvars.exec('crosshair_copy').lines[0].cls, 'error');
  assert.equal(cvars.exec('crosshair_import "cl_crosshairsize 3"').effect.text, 'cl_crosshairsize 3');
  cvars.replace({ cl_crosshairsize: 3 });
  assert.equal(styleFromCvarBag(cvars.values()).size, 3);
});
