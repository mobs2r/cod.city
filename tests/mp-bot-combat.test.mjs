import test from 'node:test';
import assert from 'node:assert/strict';
import { slideBotMove, pickCoverNode, pickDetourNode, strafeWish, clampToDisc } from '../web/game/ai/mp-bot-combat.mjs';
import { createMpBots, BOT_DIFFICULTY } from '../web/game/ai/mp-bots.mjs';
import { createPathGraph } from '../web/game/ai/path-graph.mjs';

const clear = () => ({ fraction: 1, startSolid: false, normal: [0, 0, 1] });
const seeded = s => () => (s = (s * 16807) % 2147483647) / 2147483647;

function grid() {
  const nodes = [];
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) nodes.push({ origin: [x * 128, y * 128, 0], links: [] });
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) {
    const i = y * 9 + x;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      if (x + dx > 8 || y + dy > 8) continue;
      const j = (y + dy) * 9 + x + dx;
      nodes[i].links.push([j, 128, 0]); nodes[j].links.push([i, 128, 0]);
    }
  }
  const spawns = [[128, 512], [900, 512], [0, 0], [1024, 0], [0, 1024], [1024, 1024]].map(([x, y]) => ({ origin: [x, y, 0], angles: [0, 0, 0] }));
  return { pack: { paths: { nodes }, nodeGround: null, spawns } };
}

// A solid crate the path grid walks through. Bots have to slide off it and detour.
const CRATE = { min: [480, 430, 0], max: [560, 600, 80] };
function crateTrace(request) {
  const start = request.start, end = request.end, mins = request.mins ?? [0, 0, 0], maxs = request.maxs ?? [0, 0, 0];
  const low = CRATE.min.map((n, i) => n - maxs[i]), high = CRATE.max.map((n, i) => n - mins[i]);
  const inside = p => p.every((n, i) => n > low[i] && n < high[i]);
  if (inside(start)) return { fraction: 0, startSolid: true, normal: [0, 0, 1] };
  let enter = -Infinity, leave = Infinity, normal = [0, 0, 1], miss = false;
  for (let i = 0; i < 3; i++) {
    const d = end[i] - start[i];
    if (Math.abs(d) < 1e-9) { if (start[i] <= low[i] || start[i] >= high[i]) miss = true; continue; }
    const a = (low[i] - start[i]) / d, b = (high[i] - start[i]) / d, t = Math.min(a, b);
    if (t > enter) { enter = t; normal = [0, 0, 0]; normal[i] = d > 0 ? -1 : 1; }
    leave = Math.min(leave, Math.max(a, b));
  }
  if (miss || leave < Math.max(0, enter) || enter > 1 || enter < 0) return { fraction: 1, startSolid: false, normal: [0, 0, 1] };
  return { fraction: Math.max(0, enter - 0.001), startSolid: false, normal };
}
const insideCrate = p => p[0] > CRATE.min[0] && p[0] < CRATE.max[0] && p[1] > CRATE.min[1] && p[1] < CRATE.max[1] && p[2] < CRATE.max[2];

test('bot curb steps land on the actual raised floor, and uncertain traces cannot bypass props', () => {
  const trace = r => {
    const [sx, , sz] = r.start, [ex, , ez] = r.end;
    if (ez < sz && ex >= 20) return { fraction: (sz - 10) / (sz - ez), normal: [0, 0, 1] };
    if (sz < 10 && sx < 20 && ex >= 20) return { fraction: (20 - sx) / (ex - sx), normal: [-1, 0, 0] };
    return { fraction: 1, normal: [0, 0, 1] };
  };
  assert.deepEqual(slideBotMove(trace, [0, 0, 0], [40, 0, 0]), [40, 0, 10]);
  for (const uncertain of [() => null, () => { throw Error('collision unavailable'); }, () => ({ fraction: NaN })]) {
    assert.deepEqual(slideBotMove(uncertain, [0, 0, 0], [40, 0, 0]), [0, 0, 0]);
  }
});

test('an objective leash preserves height and its correction cannot cross a prop', () => {
  assert.deepEqual(clampToDisc([200, 0, 7], [0, 0, 50], 100), [100, 0, 7]);
  const from = [600, 500, 0], goal = clampToDisc(from, [400, 500, 0], 20);
  const corrected = slideBotMove(crateTrace, from, goal, 'stand');
  assert.ok(corrected[0] >= CRATE.max[0] + 14, JSON.stringify(corrected));
  assert.equal(insideCrate(corrected), false);
});

test('embedded bot recovery cannot recurse upward through a prop', () => {
  let calls = 0;
  const trace = r => {
    calls++;
    return r.end[2] > r.start[2] ? { fraction: 1, normal: [0, 0, 1] } : { fraction: 0, startSolid: true, normal: [1, 0, 0] };
  };
  const result = slideBotMove(trace, [0, 0, 0], [40, 0, 0]);
  assert.deepEqual(result, [0, 0, 18]); assert.equal(calls, 3);
});

test('a clear bot step snaps down one sv_stepsize onto the next tread', () => {
  const trace = request => {
    if (request.end[2] < request.start[2]) {
      const drop = request.start[2] - 8;
      return { fraction: (request.start[2] - drop) / (request.start[2] - request.end[2]), normal: [0, 0, 1], startSolid: false };
    }
    return { fraction: 1, normal: [0, 0, 1], startSolid: false };
  };
  assert.deepEqual(slideBotMove(trace, [0, 0, 16], [20, 0, 16]), [20, 0, 8]);
});

test('bot slides stop on a prop and continue along the wall', () => {
  const from = [400, 500, 0], to = [700, 620, 0];
  const slid = slideBotMove(crateTrace, from, to, 'stand');
  assert.ok(slid[0] < CRATE.min[0] - 10, `crossed the crate at x=${slid[0]}`);
  assert.ok(slid[1] > from[1] + 5, `did not slide along the face (${slid})`);
  assert.equal(slid[2], 0);
  const open = slideBotMove(clear, from, to, 'stand');
  assert.deepEqual(open, to);
});

test('cover is a blocked node and a detour stays in the clear', () => {
  const graph = createPathGraph(grid().pack.paths);
  const enemy = [900, 512, 0];
  const cover = pickCoverNode(graph, crateTrace, [128, 512, 0], enemy);
  assert.ok(cover >= 0);
  const node = graph.nodes[cover].origin;
  const hit = crateTrace({ start: [node[0], node[1], node[2] + 36], end: [enemy[0], enemy[1], enemy[2] + 48], mask: 1 });
  assert.ok(hit.fraction < 0.82);
  assert.equal(pickCoverNode(graph, clear, [128, 512, 0], enemy), -1);
  const detour = pickDetourNode(graph, crateTrace, [450, 512, 0], enemy);
  assert.ok(detour >= 0);
  const spot = graph.nodes[detour].origin;
  const line = crateTrace({ start: [450, 512, 36], end: [spot[0], spot[1], spot[2] + 36], mins: [-15, -15, 0], maxs: [15, 15, 70] });
  assert.ok(line.fraction >= 0.92);
});

test('combat training bots walk around a prop instead of through it and strafe once they can shoot', async () => {
  const seen = [];
  const ai = await createMpBots({
    random: seeded(4),
    trace: crateTrace,
    players: () => [],
    player: { state: () => ({ position: [900, 512, 0], team: 'axis', health: 100 }), damage: () => ({ health: 100 }) },
  }, { mode: 'tdm', lobbySize: 2, difficulty: 'hardened', data: grid(), rules: { scoreLimit: 1e9 } });
  const bot = ai.bots[0];
  assert.equal(bot.team, 'allies');
  let strafed = false;
  const lane = bot.pos[1];
  for (let i = 0; i < 60 * 14; i++) {
    ai.step(1 / 60);
    assert.equal(insideCrate(bot.pos), false, `bot entered the crate at ${bot.pos}`);
    if (Math.abs(bot.pos[1] - lane) > 24) strafed = true;
    seen.push(bot.pos[0]);
  }
  assert.ok(Math.max(...seen) > CRATE.max[0] + 20, `bot never got around the crate (max x ${Math.max(...seen)})`);
  assert.equal(strafed, true);
  const wish = strafeWish({ pos: [0, 0, 0], yaw: 0, strafeSide: 1, tier: BOT_DIFFICULTY.hardened }, 1);
  assert.ok(Math.abs(wish[1]) > BOT_DIFFICULTY.regular.strafe);
  assert.ok(BOT_DIFFICULTY.recruit.strafe < BOT_DIFFICULTY.regular.strafe);
  assert.ok(BOT_DIFFICULTY.recruit.reposition[0] > BOT_DIFFICULTY.hardened.reposition[0]);
});
