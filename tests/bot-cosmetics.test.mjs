import test from 'node:test';
import assert from 'node:assert/strict';
import { botAppearance, RECON_BODY, RECON_CIA, BOT_VARIANTS } from '../web/game/bot-cosmetics.mjs';
import { GLOVE_STYLES } from '../web/player-gloves.mjs';
import { CAPE_COLORS } from '../web/loadout-cape.mjs';
import { createMpBots } from '../web/game/ai/mp-bots.mjs';

const seeded = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
const clear = () => ({ fraction: 1, startSolid: false });
function arena() {
  const nodes = [{ origin: [0, 0, 0], links: [[1, 128, 0]] }, { origin: [128, 0, 0], links: [[0, 128, 0]] }];
  return { pack: { paths: { nodes }, spawns: [{ origin: [0, 0, 0], angles: [0, 0, 0] }, { origin: [128, 0, 0], angles: [0, 0, 0] }] } };
}

test('the default bot is Recon CIA and variants stay inside the customizer', () => {
  const main = botAppearance(0);
  assert.equal(main.model, RECON_BODY);
  assert.equal(main.head, 'outfit');
  assert.equal(main.gloves, 'outfit');
  assert.equal(main.hood, true);
  assert.equal(main.cape.style, 'none');
  assert.deepEqual(botAppearance(1).cape, RECON_CIA.cape);
  const gloves = new Set(GLOVE_STYLES.map(g => g.id));
  const heads = new Set(['outfit', 'c_usa_cia_mp_body_standard', 'c_rus_spet_mp_body_standard']);
  for (let i = 0; i < 12; i++) {
    const look = botAppearance(i);
    assert.equal(look.model, RECON_BODY);
    assert.ok(heads.has(look.head), look.head);
    assert.ok(look.gloves === 'outfit' || gloves.has(look.gloves), look.gloves);
    assert.ok(look.cape.style === 'none' || Object.hasOwn(CAPE_COLORS, look.cape.style), look.cape.style);
  }
  assert.ok(BOT_VARIANTS.some(v => v.head));
  assert.ok(BOT_VARIANTS.some(v => v.gloves));
  assert.ok(BOT_VARIANTS.some(v => v.cape));
  const varied = [0, 1, 2, 3, 4, 5].map(botAppearance);
  assert.ok(varied.filter(v => v.head === 'outfit' && v.gloves === 'outfit' && v.cape.style === 'none' && !v.tint).length >= 4);
});

test('spawned bots carry a customizer appearance instead of a random npc skin id', async () => {
  const ai = await createMpBots({ random: seeded(2), trace: clear, players: () => [] }, { mode: 'ffa', lobbySize: 6, data: arena() });
  assert.equal(ai.bots.length, 6);
  assert.ok(ai.bots.every(b => b.appearance?.model === RECON_BODY));
  assert.equal(ai.snapshot().bots[0].appearance.model, RECON_BODY);
});
