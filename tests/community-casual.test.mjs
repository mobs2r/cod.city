import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommunityDirectory } from '../runtime/community-directory.mjs';
import { createCasualChaos } from '../runtime/casual-chaos.mjs';
import { rtdEffect, rollRtdEffect, RTD_EFFECTS } from '../web/game/casual-effects.mjs';
import { filterServers, readFavourites, sanitizeServer, writeFavourite } from '../web/game/server-browser.mjs';

const maps = () => [{ id: 'mp_nuked', name: 'Nuketown' }, { id: 'mp_array', name: 'Array' }, { id: 'mp_firingrange', name: 'Firing Range' }];

test('community heartbeats expire, refuse official names, and keep https origins', () => {
  let now = 20_000;
  const directory = createCommunityDirectory({ now: () => now, ttl: 1000, max: 2 });
  assert.equal(directory.upsert({ name: 'Bad Name', origin: 'https://fork.example' }).error, 'Server name is invalid.');
  assert.equal(directory.upsert({ name: 'fork', origin: 'http://fork.example' }).error, 'Origin must be https.');
  assert.equal(directory.upsert({ name: 'localhost', origin: 'http://127.0.0.1:8787' }).ok, true);
  assert.equal(directory.upsert({ name: 'official', title: 'cod.city', players: 4 }, { official: true }).ok, true);
  assert.equal(directory.upsert({ name: 'official', title: 'stolen' }).error, 'That name is an official server.');
  assert.equal(directory.upsert({ name: 'full', origin: 'https://a.example' }).error, 'The server list is full.');
  const listed = directory.list();
  assert.equal(listed[0].name, 'official');
  assert.equal(listed[0].official, true);
  assert.ok(listed[0].tags.includes('casual'));
  now = 22_000;
  assert.equal(directory.get('localhost'), null);
  assert.equal(directory.list().some(row => row.name === 'localhost'), false);
  assert.equal(directory.get('official').official, true);
  assert.equal(directory.allow('1.2.3.4', 4000), true);
  assert.equal(directory.allow('1.2.3.4', 4000), false);
  now = 27_000;
  assert.equal(directory.allow('1.2.3.4', 4000), true);
});

test('the browser keeps favourites on this device and pages the filtered list', () => {
  const storage = new Map();
  const bag = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  assert.deepEqual(writeFavourite(bag, '9bad', true), []);
  assert.deepEqual(writeFavourite(bag, 'fork-a', true), ['fork-a']);
  assert.deepEqual(readFavourites(bag), ['fork-a']);
  const servers = ['fork-a', 'fork-b', 'official'].map((name, index) => sanitizeServer({
    name, title: name, origin: 'https://' + name + '.example', map: 'mp_nuked', mode: 'tdm',
    players: index, maxPlayers: 18, tags: name === 'official' ? ['official', 'casual'] : ['community', 'chaos', 'casual'],
    password: name === 'fork-b',
  }));
  assert.equal(servers[1].password, true);
  assert.equal(sanitizeServer({ name: 'not a name' }), null);
  const page = filterServers(servers, { filter: 'community', favourites: ['fork-a'], page: 0 });
  assert.deepEqual(page.rows.map(row => row.name), ['fork-a', 'fork-b']);
  assert.deepEqual(filterServers(servers, { filter: 'favourites', favourites: ['fork-a'] }).rows.map(row => row.name), ['fork-a']);
});

function lobby(members, extra = {}) {
  return { id: 'l1', playlist: { id: 'tdm', min: 2, max: 12 }, members, matchId: 'm1', map: { id: 'mp_nuked', name: 'Nuketown' }, vote: null, ...extra };
}
const client = (id, extra = {}) => ({ id, phase: 'playing', region: 'na', conn: { send() {} }, ...extra });

test('casual lobbies fill by region and population, and co-op caps stay put', () => {
  const chaos = createCasualChaos({ now: () => 0, readyMaps: maps, immune: () => false, maxPlayers: 18 });
  const playlist = { id: 'tdm', min: 2, max: 12, teams: true };
  const eu = { id: 'eu', playlist, members: [{ id: 'a', bot: false, region: 'eu' }], matchId: null, test: false, max: 18, region: 'eu' };
  const naSmall = { id: 'na-small', playlist, members: [{ id: 'b', bot: false, region: 'na' }], matchId: null, test: false, max: 18, region: 'na' };
  const naFuller = { id: 'na-full', playlist, members: [{ id: 'c', bot: false, region: 'na' }, { id: 'd', bot: false, region: 'na' }], matchId: null, test: false, max: 18, region: 'na' };
  assert.equal(chaos.pickLobby([eu, naSmall, naFuller], playlist, { region: 'na' }).id, 'na-full');
  assert.equal(chaos.cap(playlist), 18);
  assert.equal(chaos.cap({ id: 'kino', min: 1, max: 4, coop: true }), 4);
  assert.equal(chaos.normalizePlaylistId({ ranked: true, playlist: { id: 'ranked_ffa', ranked: true } }), 'ffa');
});

test('map votes, kick votes, and rolls follow the casual cvars', () => {
  let now = 10_000;
  const dropped = [];
  const applied = [];
  const chaos = createCasualChaos({
    now: () => now,
    random: () => 0,
    readyMaps: maps,
    immune: client => client.id === 'staff',
    maxPlayers: 18,
  });
  chaos.applyConfig([
    { key: 'sv_vote_kick_pct', value: '60' },
    { key: 'sv_vote_kick_min', value: '3' },
    { key: 'sv_mapvote_time', value: '15' },
    { key: 'sv_rtd_time', value: '8' },
    { key: 'sv_24_7', value: '0' },
  ]);
  const members = ['a', 'b', 'c', 'd'].map(id => client(id));
  const room = lobby(members);
  chaos.handle(members[0], room, { type: 'vote', action: 'end' });
  assert.equal(room.vote.kind, 'map');
  assert.equal(room.vote.choices.length >= 2, true);
  chaos.handle(members[0], room, { type: 'vote', action: 'cast', choice: 'mp_array' });
  chaos.handle(members[1], room, { type: 'vote', action: 'cast', choice: 'mp_array' });
  now = room.vote.ends;
  chaos.tick([room], { drop: (member, why) => dropped.push({ id: member.id, why }), applyMap: (lobby, map) => applied.push(map.id) });
  assert.deepEqual(applied, ['mp_array']);

  const protectedRoom = lobby([client('a'), client('staff'), client('b'), client('c')]);
  chaos.handle(protectedRoom.members[0], protectedRoom, { type: 'vote', action: 'kick', target: 'staff' });
  assert.equal(protectedRoom.vote, null);
  const crowd = ['a', 'b', 'c', 'd'].map(id => client(id));
  const kick = lobby(crowd);
  chaos.handle(crowd[0], kick, { type: 'vote', action: 'kick', target: 'd' });
  assert.equal(kick.vote.kind, 'kick');
  assert.equal(kick.vote.need, 3);
  chaos.handle(crowd[1], kick, { type: 'vote', action: 'yes' });
  chaos.handle(crowd[2], kick, { type: 'vote', action: 'yes' });
  now = kick.vote.ends;
  chaos.tick([kick], { drop: member => dropped.push(member.id), applyMap() {} });
  assert.deepEqual(dropped, ['d']);

  const roller = client('a');
  const dice = lobby([roller]);
  chaos.handle(roller, dice, { type: 'rtd' });
  assert.equal(roller.rtd.id, RTD_EFFECTS[0].id);
  assert.equal(roller.rtd.until, now + 8000);
  chaos.handle(roller, dice, { type: 'rtd' });
  assert.equal(roller.rtd.id, RTD_EFFECTS[0].id);
  now = roller.rtd.until;
  chaos.tick([dice], { drop() {}, applyMap() {} });
  assert.equal(roller.rtd, null);
  chaos.applyConfig([{ key: 'sv_24_7', value: '1' }, { key: 'sv_map', value: 'mp_nuked' }]);
  const locked = lobby([client('z')]);
  chaos.handle(locked.members[0], locked, { type: 'vote', action: 'map' });
  assert.equal(locked.vote, null);
  assert.equal(chaos.lockedMap().id, 'mp_nuked');
});

test('roll ids are the casual list and a forced id has to be one of them', () => {
  assert.equal(rtdEffect('nope'), null);
  assert.equal(rtdEffect('moon').gravity, 400);
  assert.equal(rollRtdEffect(() => 0.99).id, RTD_EFFECTS.at(-1).id);
  assert.equal(RTD_EFFECTS.some(effect => effect.bloom || effect.accuracy), false);
});
