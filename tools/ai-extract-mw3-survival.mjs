import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

// MW3 (Wii, SM8E52) Survival string tables from the retail zones, without a
// native IW5 database: each inline StringTable is { name*, columnCount,
// rowCount, values* } (16 bytes, pointers -1 = inline), then the name, then
// rows*columns cells { string*, hash } (8 bytes). Cell strings are pooled
// earlier in the zone, so their pointers are zone memory offsets
// ((block << 28) | offset); the offset -> stream mapping is solved per table
// by the single delta that lands every pointer on a string start, and each
// decoded cell is checked against its stored hash (StringTable_HashString).
// Output: build/ai-mw3-survival-tables.json.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SM8E52/DATA/files/', root);
const sha = b => createHash('sha256').update(b).digest('hex');
const ZONES = ['common_survival.ff', 'common_specialops.ff', 'so_survival_mp_underground.ff'];
const TABLES = ['sp/survival_waves.csv', 'sp/survival_armories.csv', 'sp/survival_loot.csv', 'sp/survival_perks.csv', 'sp/survival_challenge.csv', 'sp/so_survival/tier_1.csv'];

function inflateZone(bytes) { for (let o = 12; o < 48; o++) { try { return inflateSync(bytes.subarray(o)); } catch {} } throw new Error('Zone does not inflate.'); }
// IW engine string-table hash (StringTable_HashString): hash = tolower(c) + 31 * hash.
const tableHash = s => { let h = 0; for (const c of s.toLowerCase()) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return h >>> 0; };
const cstr = (zone, at) => { const end = zone.indexOf(0, at); return end < 0 || end - at > 512 ? null : zone.toString('latin1', at, end); };

const pools = new WeakMap();
function poolIndex(zone, wanted) {
  if (!pools.has(zone)) {
    const index = new Map();
    for (let p = 1; p < zone.length; p++) {
      if (zone[p - 1] !== 0 || zone[p] === 0) continue;
      let e = p; while (e < zone.length && e - p < 4096 && (zone[e] >= 0x20 && zone[e] <= 0x7e || zone[e] === 9 || zone[e] === 10 || zone[e] >= 0xa0)) e++;
      if (zone[e] !== 0) continue;
      const s = zone.toString('latin1', p, e), h = tableHash(s);
      if (!index.has(h)) index.set(h, []); index.get(h).push({ at: p, s });
      p = e;
    }
    pools.set(zone, index);
  }
  return pools.get(zone);
}

function readTable(zone, name) {
  const needle = Buffer.from(name + '\0', 'latin1'); let at = zone.indexOf(needle);
  while (at >= 16 && !(zone.readUInt32BE(at - 16) === 0xffffffff && zone.readUInt32BE(at - 4) === 0xffffffff && zone.readInt32BE(at - 12) > 0 && zone.readInt32BE(at - 12) <= 64)) at = zone.indexOf(needle, at + 1);
  if (at < 16) throw new Error(`${name} is not in the zone.`);
  const head = at - 16;
  if (zone.readUInt32BE(head) !== 0xffffffff || zone.readUInt32BE(head + 12) !== 0xffffffff) throw new Error(`${name} has no inline StringTable header.`);
  const columns = zone.readInt32BE(head + 4), rows = zone.readInt32BE(head + 8), cells = at + name.length + 1;
  if (columns < 1 || columns > 64 || rows < 1 || rows > 5000) throw new Error(`${name} header is implausible.`);
  const raw = Array.from({ length: rows * columns }, (_, i) => ({ ptr: zone.readUInt32BE(cells + i * 8), hash: zone.readUInt32BE(cells + i * 8 + 4) }));
  // Inline cells (pointer -1) keep their strings right after the cell array, in order.
  let cursor = cells + rows * columns * 8;
  for (const c of raw) if (c.ptr === 0xffffffff) { c.inline = cstr(zone, cursor); if (c.inline === null) throw new Error(`${name}: truncated inline cell.`); cursor += c.inline.length + 1; }
  // Pooled cells: every NUL-delimited printable string in the zone indexed by
  // its table hash; a cell takes the string with its hash (ties broken by the
  // position nearest the pointer's offset). Hash 0 is the empty string.
  const wanted = new Set(raw.filter(c => c.ptr !== 0xffffffff).map(c => c.hash)), pool = poolIndex(zone, wanted);
  let verified = 0, empty = 0; const unverified = [];
  const values = raw.map(c => {
    if (c.ptr === 0xffffffff) { if (tableHash(c.inline) === c.hash || (c.inline === '' && c.hash === 0)) verified++; else unverified.push(c.inline); return c.inline; } // inline strings are read in place
    if (c.hash === 0) { empty++; return ''; }
    const list = pool.get(c.hash); if (!list) return null;
    const off = c.ptr & 0x0fffffff; let best = list[0];
    for (const p of list) if (Math.abs(p.at - off) < Math.abs(best.at - off)) best = p;
    verified++; return best.s;
  });
  const missingCells = values.map((v, i) => v === null ? { row: Math.floor(i / columns), column: i % columns, ptr: raw[i].ptr.toString(16), hash: raw[i].hash.toString(16) } : null).filter(Boolean);
  if (missingCells.length) console.error(name, 'unresolved', JSON.stringify(missingCells), JSON.stringify(raw.filter(c => c.ptr === 0xffffffff).map(c => [c.inline, (tableHash(c.inline) === c.hash)]).filter(x => !x[1])));
  const missing = missingCells.length;
  if (missing > values.length / 20) throw new Error(`${name}: ${missing} of ${values.length} cells did not resolve to a hash-verified string.`);
  const table = Array.from({ length: rows }, (_, r) => values.slice(r * columns, (r + 1) * columns));
  return { name, columns, rows, verified, empty, unverified, unresolved: missingCells, table };
}

const out = { schemaVersion: 1, status: 'original-mw3-wii-survival-tables', sources: {}, tables: {} };
const zones = [];
for (const file of ZONES) { const bytes = await readFile(new URL(file, host)); out.sources[file] = sha(bytes); zones.push({ file, zone: inflateZone(bytes) }); }
for (const n of TABLES) {
  let t = null, from = null;
  for (const { file, zone } of zones) { try { t = readTable(zone, n); from = file; break; } catch (error) { if (!/is not in the zone/.test(error.message)) throw error; } }
  if (!t) throw new Error(`${n} was not found in ${ZONES.join(', ')}.`);
  out.tables[n] = { zone: from, ...t };
  console.log(n, from, `${t.rows}x${t.columns}`, 'verified', t.verified, 'empty', t.empty, t.unverified.length ? 'unverified ' + JSON.stringify(t.unverified) : '');
}
out.gameplayReady = false;
await writeFile(new URL('build/ai-mw3-survival-tables.json', root), JSON.stringify(out, null, 1) + '\n');
