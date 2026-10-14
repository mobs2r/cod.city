import { open, readFile, mkdir, unlink } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { readDedicatedReceipt } from './match.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const ZERO = '0'.repeat(64);

// One dedicated process owns a volume. The exclusive lock prevents two writers
// from independently awarding the same result. Append + fsync precedes any
// visible rating change; replay is deterministic and idempotent after restart.
// This is NOT a distributed database; replicas need a transactional shared store.
export async function openDedicatedStandings(directory) {
  if (!isAbsolute(directory)) throw new Error('Dedicated standings need an absolute persistent directory.');
  await mkdir(directory, { recursive: true });
  const lockPath = join(directory, 'standings.lock');
  const lock = await open(lockPath, 'wx');
  let log, closed = false, poisoned = false, tail = ZERO, pending = Promise.resolve();
  const matches = new Map(), ratings = new Map(), records = new Map();
  const ratingKey = (mode, account) => mode + ':' + account;
  function apply(result) {
    matches.set(result.matchId, result);
    if (result.mode === 'zombies') {
      if (!result.completedRounds) return;
      const key = [result.mapId, result.partySize, ...result.players.map(p => p.accountId).sort()].join(':');
      const old = records.get(key);
      if (!old || betterZombie(result, old) < 0) records.set(key, result);
      return;
    }
    const before = result.players.map(p => ({ ...p, rating: ratings.get(ratingKey(result.mode, p.accountId))?.rating ?? 1000 }));
    for (const player of before) {
      const enemies = before.filter(p => p.id !== player.id && (result.mode === 'ffa' || p.team !== player.team));
      let change = 0;
      for (const enemy of enemies) {
        const actual = result.mode === 'ffa' ? player.kills === enemy.kills ? .5 : player.kills > enemy.kills ? 1 : 0
          : result.winner === 'draw' ? .5 : result.winner === player.team ? 1 : 0;
        const expected = 1 / (1 + 10 ** ((enemy.rating - player.rating) / 400));
        change += 32 * (actual - expected) / enemies.length;
      }
      const key = ratingKey(result.mode, player.accountId), old = ratings.get(key);
      const won = result.winner === (result.mode === 'ffa' ? player.id : player.team);
      ratings.set(key, { accountId: player.accountId, name: player.name, mode: result.mode, rating: Math.max(0, Math.round(player.rating + change)),
        matches: (old?.matches ?? 0) + 1, wins: (old?.wins ?? 0) + Number(won), kills: (old?.kills ?? 0) + player.kills, deaths: (old?.deaths ?? 0) + player.deaths });
    }
  }
  try {
    let text = '';
    try { text = await readFile(join(directory, 'standings.jsonl'), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (text && !text.endsWith('\n')) throw new Error('Incomplete standings journal; recover the volume before starting.');
    for (const line of text.split('\n').filter(Boolean)) {
      const record = JSON.parse(line), serialized = JSON.stringify(record.result);
      if (record.previous !== tail || record.hash !== digest(tail + serialized) || !validStoredResult(record.result) || matches.has(record.result.matchId)) throw new Error('Standings journal integrity check failed.');
      tail = record.hash; apply(record.result);
    }
    log = await open(join(directory, 'standings.jsonl'), 'a');
  } catch (error) { await lock.close(); await unlink(lockPath); throw error; }
  return Object.freeze({
    settle(receipt) {
      // Read before queueing, so a serializable object cannot impersonate a
      // server receipt, and eligibility cannot be changed while waiting on IO.
      const result = readDedicatedReceipt(receipt);
      if (!validStoredResult(result)) throw new Error('This dedicated run is not eligible for competitive standings.');
      if (closed || poisoned) throw new Error('Dedicated standings are unavailable.');
      const job = pending.then(async () => {
        if (poisoned) throw new Error('Dedicated standings are unavailable.');
        if (matches.has(result.matchId)) return { accepted: false, duplicate: true, matchId: result.matchId };
        const hash = digest(tail + JSON.stringify(result));
        try { await log.writeFile(JSON.stringify({ previous: tail, hash, result }) + '\n'); await log.sync(); }
        catch (error) { poisoned = true; throw error; }
        tail = hash; apply(result);
        return { accepted: true, duplicate: false, matchId: result.matchId };
      });
      pending = job.catch(() => {}); return job;
    },
    ranked(mode = 'tdm', limit = 100) {
      if (closed || poisoned) throw new Error('Dedicated standings are unavailable.');
      if (!['tdm', 'ffa'].includes(mode)) throw new Error('Unsupported ranked playlist.');
      return structuredClone([...ratings.values()].filter(p => p.mode === mode).sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.accountId.localeCompare(b.accountId)).slice(0, pageLimit(limit)));
    },
    zombies(mapId, partySize = 1, limit = 100) {
      if (closed || poisoned) throw new Error('Dedicated standings are unavailable.');
      if (!Number.isInteger(partySize) || partySize < 1 || partySize > 4) throw new Error('Invalid Zombies party size.');
      return structuredClone([...records.values()].filter(r => r.mapId === mapId && r.partySize === partySize).sort(betterZombie).slice(0, pageLimit(limit)));
    },
    async close() { if (closed) return; closed = true; await pending; await log.close(); await lock.close(); await unlink(lockPath); },
  });
}

function pageLimit(limit) { if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Standings page size must be 1–100.'); return limit; }
function betterZombie(a, b) { return b.completedRounds - a.completedRounds || a.ticks - b.ticks || a.matchId.localeCompare(b.matchId); }
function validStoredResult(r) {
  const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e9;
  return r?.schema === 1 && r.authority === 'dedicated' && r.eligible === true && typeof r.matchId === 'string' && /^[a-f0-9-]{36}$/.test(r.matchId)
    && ['tdm', 'ffa', 'zombies'].includes(r.mode) && typeof r.mapId === 'string' && /^[a-z0-9_:-]{1,80}$/.test(r.mapId)
    && count(r.ticks) && r.ticks >= 600 && count(r.completedRounds) && count(r.reachedRound) && Number.isSafeInteger(r.startedAt)
    && Array.isArray(r.players) && r.players.length === r.partySize && r.partySize >= (r.mode === 'zombies' ? 1 : 2) && r.partySize <= (r.mode === 'zombies' ? 4 : 10)
    && new Set(r.players.map(p => p.accountId)).size === r.partySize
    && r.players.every(p => typeof p.id === 'string' && typeof p.accountId === 'string' && typeof p.name === 'string' && count(p.kills) && count(p.deaths) && count(p.headshots));
}
