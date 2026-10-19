import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createMatchmaking, PLAYLISTS, validateDirectorMessage } from '../runtime/matchmaking.mjs';

test('ranked requests cannot fall through to casual matchmaking or test bots', () => {
  const mm = createMatchmaking({ testFill: () => true, readyMaps: () => [{ id: 'mp_nuked' }] });
  const sent = [], connection = { closed: false, send: value => sent.push(value) };
  mm.connect(connection, { local: true });
  for (const fields of [{ ranked: true, playlist: { id: 'tdm' } }, { playlist: { id: 'tdm', ranked: true } }, { playlist: { id: 'ranked_tdm' } }]) {
    mm.message(connection, { type: 'search', ...fields });
    assert.equal(sent.at(-1).phase, 'idle');
    assert.match(sent.at(-1).note, /dedicated-server verification/);
  }
  assert.equal(mm.stats.lobbies, 0);
  assert.equal(mm.verifiedResult({}, 'anything', { ranked: true }), null);
});

const conn = () => { const sent = []; return { sent, closed: false, send(m) { sent.push(m); }, last() { return sent[sent.length - 1]; } }; };
const profile = name => ({ name, clan: 'CC', level: 4 });

test('appearance relay is bounded, match-scoped and cannot add authoritative fields',()=>{
 let t=0;const mm=createMatchmaking({now:()=>t,readyMaps:()=>[{id:'mp_nuked',name:'Nuketown'}]});
 const a=conn(),b=conn(),outside=conn();for(const c of[a,b,outside])mm.connect(c);
 for(const[c,n]of[[a,'A'],[b,'B']])mm.message(c,{type:'search',playlist:{id:'ffa'},profile:profile(n)});
 const data={seq:1,parts:1,part:0,chunk:'x'.repeat(900),admin:true,xp:999};
 mm.message(a,{type:'relay',kind:'appearance',data});assert.ok(!b.sent.some(m=>m.kind==='appearance'));
 t=16000;mm.tick();mm.message(a,{type:'relay',kind:'appearance',data});
 const r=b.sent.find(m=>m.kind==='appearance');assert.equal(r.data.chunk.length,900);assert.equal(r.data.admin,undefined);assert.equal(r.data.xp,undefined);assert.ok(!outside.sent.some(m=>m.kind==='appearance'));
 mm.message(a,{type:'relay',kind:'appearance',data:{...data,parts:100}});mm.message(outside,{type:'relay',kind:'appearance',data});assert.equal(b.sent.filter(m=>m.kind==='appearance').length,1);
});

test('map prop reactions relay only valid cosmetic IDs for the active map', () => {
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const a = conn(), b = conn(); mm.connect(a); mm.connect(b);
  for (const [c, name] of [[a, 'A'], [b, 'B']]) mm.message(c, { type: 'search', playlist: { id: 'ffa' }, profile: profile(name) });
  t = 16000; mm.tick();
  const send = data => mm.message(a, { type: 'relay', kind: 'map_prop', data });
  send({ type: 'target', id: 'brush:15' });
  send({ type: 'mannequin', id: 'mannequin:1', part: 'head', xp: 999 });
  assert.deepEqual(b.sent.filter(m => m.kind === 'map_prop').map(m => m.data), [{ type: 'mannequin', id: 'mannequin:1', part: 'head' }]);
  t += 50; send({ type: 'mannequin', id: 'mannequin:2', part: 'arm_left' });
  assert.equal(b.sent.filter(m => m.kind === 'map_prop').length, 2);
  send({ type: 'mannequin', id: 'mannequin:3', part: 'arm_right' });
  assert.equal(b.sent.filter(m => m.kind === 'map_prop').length, 2, 'bursts are rate limited');
  t += 50; send({ type: 'mannequin', id: 'mannequin:3', part: 'body' });
  assert.equal(b.sent.filter(m => m.kind === 'map_prop').length, 2, 'body removal is invalid');
});

test('search, test fill, lobby countdown and starting follow the menu protocol', () => {
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }], testFill: c => c.local });
  const a = conn(); mm.connect(a, { local: true });
  assert.equal(a.last().phase, 'idle');
  mm.message(a, { type: 'search', playlist: { id: 'tdm', teams: true }, profile: profile('Mason') });
  assert.deepEqual([a.last().phase, a.last().elapsed, a.last().players[0].you], ['searching', 0, true]);
  t = 3000; mm.tick(); assert.equal(a.last().elapsed, 3);
  t = 6000; mm.tick();
  const lobby = a.last();
  assert.equal(lobby.phase, 'lobby'); assert.equal(lobby.test, true); assert.ok(lobby.players.length >= 2);
  assert.deepEqual(lobby.map, { id: 'mp_nuked', name: 'Nuketown' }); assert.equal(lobby.countdown, 15);
  assert.ok(lobby.players.every(p => ['a', 'b'].includes(p.team))); assert.equal(lobby.players.find(p => p.you).host, true);
  t = 21000; mm.tick(); assert.equal(a.last().phase, 'starting'); assert.match(a.last().matchId, /^[0-9a-f-]{36}$/);
});

test('two searching players form a real lobby; no ready map keeps the lobby waiting', () => {
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [] });
  const a = conn(), b = conn(); mm.connect(a); mm.connect(b);
  mm.message(a, { type: 'search', playlist: { id: 'ffa' }, profile: profile('A') });
  mm.message(b, { type: 'search', playlist: { id: 'ffa' }, profile: profile('<b>B</b>') });
  for (const c of [a, b]) { assert.equal(c.last().phase, 'lobby'); assert.equal(c.last().test, false); assert.equal(c.last().countdown, null); assert.match(c.last().note, /ready multiplayer map/); }
  assert.ok(b.last().players.every(p => p.team === null && !p.name.includes('<')));
  mm.message(b, { type: 'leave' }); assert.equal(b.last().phase, 'idle'); assert.equal(a.last().players.length, 1);
  mm.message(a, { type: 'leave' }); assert.equal(mm.stats.lobbies, 0);
});

test('relay only within a started match; director placement only from the director', () => {
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const a = conn(), b = conn(); mm.connect(a); mm.connect(b);
  mm.message(a, { type: 'search', playlist: { id: 'director' }, profile: profile('Dir') });
  mm.message(b, { type: 'search', playlist: { id: 'director' }, profile: profile('P1') });
  assert.deepEqual(a.last().players.map(p => p.role), ['director', 'player']);
  mm.message(a, { type: 'relay', kind: 'state', data: { x: 1 } }); assert.ok(!b.sent.some(m => m.type === 'relay'), 'no relay before the match starts');
  t = 16000; mm.tick();
  mm.message(a, { type: 'relay', kind: 'state', data: { x: NaN } });
  const r = b.sent.find(m => m.type === 'relay'); assert.equal(r.kind, 'state'); assert.equal(r.data.x, 0); assert.equal(r.matchId, b.last().matchId);
  mm.message(a, { type: 'relay', kind: 'assets', data: {} }); assert.equal(b.sent.filter(m => m.type === 'relay').length, 1, 'unknown kinds are dropped');
  assert.equal(PLAYLISTS.director.director, true);
});

test('DiRECTOR channel: role-checked, strictly validated, routed host-authoritatively', () => {
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const d = conn(), p1 = conn(), p2 = conn(); mm.connect(d); mm.connect(p1); mm.connect(p2);
  for (const [c, n] of [[d, 'Dir'], [p1, 'P1']]) mm.message(c, { type: 'search', playlist: { id: 'director' }, profile: profile(n) });
  mm.message(p2, { type: 'search', playlist: { id: 'director' }, profile: profile('P2') });
  assert.deepEqual(d.last().players.map(p => [p.role, p.host]), [['director', true], ['player', false], ['player', false]]);
  t = 16000; mm.tick();
  const relays = c => c.sent.filter(m => m.type === 'relay');
  const place = { req: 'r1', kind: 'zombie', classname: 'actor_zombie', origin: [10, 20, 30], yaw: 450, cost: 100 };
  // A player may not place or answer: dropped, nobody receives anything.
  mm.message(p1, { type: 'relay', kind: 'director_place', data: place });
  mm.message(p1, { type: 'relay', kind: 'director_result', data: { req: 'r1', ok: true, handle: 3 } });
  mm.message(p1, { type: 'relay', kind: 'director_budget', data: { points: 1, income: 0, max: 1 } });
  assert.equal([d, p1, p2].reduce((n, c) => n + relays(c).length, 0), 0);
  // The director's request reaches only the host (the director hosts), normalized.
  mm.message(d, { type: 'relay', kind: 'director_place', data: { ...place, extra: 'dropped' } });
  assert.deepEqual(relays(d).at(-1).data, { ...place, yaw: 90 }); assert.equal(relays(p1).length + relays(p2).length, 0);
  // A malformed request is answered to the director with reason 'invalid'.
  mm.message(d, { type: 'relay', kind: 'director_place', data: { ...place, req: 'r2', kind: 'nuke' } });
  assert.deepEqual(relays(d).at(-1), { type: 'relay', matchId: d.last().matchId, from: 'server', kind: 'director_result', data: { req: 'r2', ok: false, reason: 'invalid' }, t: 16000 });
  // Host answers and budget go to every other member.
  mm.message(d, { type: 'relay', kind: 'director_result', data: { req: 'r1', ok: true, handle: 7, cost: 100, budget: { points: 400 } } });
  mm.message(d, { type: 'relay', kind: 'director_budget', data: { points: 400, income: 5, max: 2000 } });
  for (const c of [p1, p2]) assert.deepEqual(relays(c).map(m => m.kind), ['director_result', 'director_budget']);
  assert.deepEqual(relays(p1)[0].data, { req: 'r1', ok: true, handle: 7, cost: 100, budget: { points: 400 } });
  assert.equal(validateDirectorMessage('director_result', { req: 'r1', ok: false, reason: 'because' }), null);
  assert.equal(validateDirectorMessage('director_place', { ...place, origin: [0, 0, 1e9] }), null);
  // Outside the DiRECTOR playlist the channel does not exist.
  const mm2 = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] }), x = conn(), y = conn();
  mm2.connect(x); mm2.connect(y); for (const c of [x, y]) mm2.message(c, { type: 'search', playlist: { id: 'ffa' }, profile: profile('X') });
  t = 40000; mm2.tick(); mm2.message(x, { type: 'relay', kind: 'director_place', data: place }); assert.equal(relays(x).length + relays(y).length, 0);
});

// Real server: retail gate, upgrade origin checks and a framed WebSocket search.
test('server gates retail routes to the loopback developer and serves the matchmaking socket same-origin only', async context => {
  const child = spawn(process.execPath, ['server.mjs', '--port', '0'], { cwd: new URL('../', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PORT: '' } });
  context.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out.')), 10000);
    let out = ''; child.stdout.on('data', b => { out += b; const m = out.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); resolve(m[0]); } });
    child.on('exit', code => { clearTimeout(timer); reject(new Error('Server stopped ' + code)); });
  });
  const target = new URL(origin);
  const get = (path, headers) => new Promise((resolve, reject) => request({ host: target.hostname, port: target.port, path, headers }, r => { r.resume(); r.on('end', () => resolve(r.statusCode)); }).on('error', reject).end());
  assert.equal(await get('/?dedicated=1', { Host: target.host }), 200, 'root query strings still serve the application shell');
  assert.equal(await get('/%2e%2e/server.mjs?dedicated=1', { Host: target.host }), 403, 'query handling cannot bypass private path checks');
  for (const path of ['/api/native-kino', '/api/slice/files/main-dol', '/api/customization/catalog', '/api/channel-art/kino', '/build/kino-actors.json', '/build/screenshots/x.jpg', '/build/kino-motion.bin', '/build/shared-armory.json', '/build/t5-zone-layout.json', '/build/t4-rel-address-map.json', '/build/t4mp-rel-address-map.json', '/build/host-weapon-structs.json']) assert.equal(await get(path, { Host: 'cod.example' }), 403, path);
  assert.notEqual(await get('/build/kino-actors.json', { Host: target.host }), 403);
  const upgrade = headers => new Promise((resolve, reject) => {
    const req = request({ host: target.hostname, port: target.port, path: '/api/matchmaking', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), ...headers } });
    req.on('upgrade', (res, socket) => resolve({ status: 101, socket })); req.on('response', res => { res.resume(); resolve({ status: res.statusCode }); }); req.on('error', e => e.code === 'ECONNRESET' ? resolve({ status: 403 }) : reject(e)); req.end();
  });
  assert.equal((await upgrade({ Host: target.host, Origin: 'http://evil.example' })).status, 403);
  assert.equal((await upgrade({ Host: target.host })).status, 403, 'an Origin header is required');
  const { status, socket } = await upgrade({ Host: target.host, Origin: origin });
  assert.equal(status, 101);
  const frames = [];
  socket.on('data', d => { let o = 0; while (o + 2 <= d.length) { const len = d[o + 1] & 127, off = len === 126 ? 4 : 2, size = len === 126 ? d.readUInt16BE(o + 2) : len; frames.push(JSON.parse(d.subarray(o + off, o + off + size).toString())); o += off + size; } });
  const send = obj => { const p = Buffer.from(JSON.stringify(obj)), mask = randomBytes(4), m = Buffer.from(p.map((b, i) => b ^ mask[i & 3])); socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | p.length]), mask, m])); };
  await new Promise(r => setTimeout(r, 200));
  send({ type: 'search', playlist: { id: 'tdm', teams: true }, profile: { name: 'Tester', clan: 'CC', level: 3 } });
  await new Promise(r => setTimeout(r, 400));
  assert.ok(frames.some(f => f.type === 'state' && f.phase === 'searching'), JSON.stringify(frames));
  socket.destroy();
});

test('test-lobby bots never share a name, even past the name pool', () => {
  let t = 0; const mm = createMatchmaking({ now: () => t, random: () => 0, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }], testFill: () => true });
  const names = mm.botNames(20); assert.equal(new Set(names).size, 20);
  const a = { sent: [], closed: false, send(m) { this.sent.push(m); } }; mm.connect(a, { local: true });
  mm.message(a, { type: 'search', playlist: { id: 'tdm', teams: true }, profile: { name: 'Mason' } });
  t = 6000; mm.tick();
  const players = a.sent[a.sent.length - 1].players.filter(p => !p.you);
  assert.equal(new Set(players.map(p => p.name)).size, players.length);
});
