import { readFile, writeFile } from 'node:fs/promises';
import { loadRelImage } from '../web/runtime/wii-memory.mjs';

// Map retail addresses used by the native Kino components (zombie REL + its
// main.dol) to the same code/data in another Wii build, by matching the
// relocated instruction streams. Each image pair (REL->REL, and DOL->DOL when
// the target title has its own main.dol) is matched separately:
// Code: a window of instructions starting at the function, with branch
// targets and 16-bit immediates masked (registers and opcodes kept), must
// match exactly once in the target's text; string-literal anchors, layout
// prediction and call-graph agreement resolve and cross-check the rest.
// Data: an instruction that forms the address (lis + addi/load/store, or an
// r13/r2 small-data access) is located in the source, its surrounding window
// matched in the target, and the target's address formed at the same
// position gives the mapping; NUL-terminated strings map by their text.
const root = new URL('../', import.meta.url);
const hostOf = disc => new URL(`.runtime/host/${disc}/DATA/`, root);
const BASE = 0x80800000, SPAN = 0x01800000; // REL base, MEM1 (24 MiB)
const LOW_GLOBALS = 0x80004000; // OS globals below the DOL are fixed hardware/OS addresses

function space() { const bytes = new Uint8Array(SPAN); return { bytes, copy(a, b) { bytes.set(b, a - 0x80000000); }, clear(a, n) { bytes.fill(0, a - 0x80000000, a - 0x80000000 + n); } }; }
const reader = v => a => (a >= 0x80000000 && a + 4 <= 0x80000000 + SPAN ? v.getUint32(a - 0x80000000) : 0);
export function load(file) {
  const s = space(), raw = new Uint8Array(file), rel = loadRelImage(s, raw, BASE), v = new DataView(s.bytes.buffer);
  const text = rel.sections.filter(x => x.executable && x.size).map(x => ({ start: x.address, end: x.address + x.size }));
  return { kind: 'rel', word: reader(v), text, inText: a => text.some(t => a >= t.start && a < t.end), range: { lo: BASE, hi: BASE + 0x800000 } };
}
// main.dol: text/data sections at their addresses, plus the small-data bases
// set by __init_registers (first lis/ori r2 and r13 pairs in text).
export function loadDol(file) {
  const s = space(), b = new Uint8Array(file), h = new DataView(b.buffer, b.byteOffset, b.length), text = [];
  let end = 0;
  for (let i = 0; i < 18; i++) {
    const off = h.getUint32(i * 4), addr = h.getUint32(0x48 + i * 4), size = h.getUint32(0x90 + i * 4);
    if (!size) continue; s.copy(addr, b.subarray(off, off + size)); end = Math.max(end, addr + size);
    if (i < 7) text.push({ start: addr, end: addr + size });
  }
  const bss = h.getUint32(0xd8), bssSize = h.getUint32(0xdc); end = Math.max(end, bss + bssSize);
  const v = new DataView(s.bytes.buffer), word = reader(v), sda = {};
  for (const t of text) for (let a = t.start; a + 8 <= t.end && !(sda.r2 && sda.r13); a += 4) {
    const w = word(a), n = word(a + 4);
    if (!sda.r2 && (w >>> 16) === 0x3c40 && (n >>> 16) === 0x6042) sda.r2 = (((w & 0xffff) << 16) | (n & 0xffff)) >>> 0;
    if (!sda.r13 && (w >>> 16) === 0x3da0 && (n >>> 16) === 0x61ad) sda.r13 = (((w & 0xffff) << 16) | (n & 0xffff)) >>> 0;
  }
  return { kind: 'dol', word, text, inText: a => text.some(t => a >= t.start && a < t.end), range: { lo: LOW_GLOBALS, hi: end }, sda };
}
// Masked instruction: keep opcode/registers, drop relocatable fields.
function mask(w) {
  const op = w >>> 26;
  if (op === 18) return (w & 0xfc000003) >>> 0;
  if (op === 16) return (w & 0xffff0003) >>> 0;
  if ([7, 8, 10, 11, 12, 13, 14, 15, 24, 25, 26, 27, 28, 29].includes(op) || (op >= 32 && op <= 55) || op === 62 || op === 58) return (w & 0xffff0000) >>> 0;
  return w >>> 0;
}
// A code window ends at the function's blr, so look-alike functions are not
// told apart by whatever happens to follow them.
function window(img, start, length, { stopAtReturn = false } = {}) { const out = []; for (let i = 0; i < length; i++) { const a = start + i * 4; if (!img.inText(a)) break; out.push(mask(img.word(a))); if (stopAtReturn && i >= 3 && img.word(a) === 0x4e800020) break; } return out; }
function rawWindow(img, start, n) { const out = []; for (let i = 0; i < n; i++) out.push(img.word(start + i * 4)); return out; }
function indexText(img, k = 6) {
  const index = new Map();
  for (const t of img.text) for (let a = t.start; a + k * 4 <= t.end; a += 4) {
    let key = ''; for (let i = 0; i < k; i++) key += mask(img.word(a + i * 4)).toString(36) + ',';
    if (!index.has(key)) index.set(key, []); index.get(key).push(a);
  }
  return index;
}
function matchWindow(src, dst, index, start, { length = 48, before = 0, k = 6, code = false } = {}) {
  const origin = start - before * 4, pattern = window(src, origin, length + before, { stopAtReturn: code });
  if (pattern.length < k) return null;
  const raw = rawWindow(src, origin, pattern.length);
  const key = pattern.slice(0, k).map(x => x.toString(36)).join(',') + ',';
  // Masked length first; ties are broken by exact words (small immediates
  // such as allocation sizes and track ids survive the mask's removal).
  const scored = (index.get(key) ?? []).map(a => { let n = 0, exact = 0; while (n < pattern.length && dst.inText(a + n * 4) && mask(dst.word(a + n * 4)) === pattern[n]) { if (dst.word(a + n * 4) === raw[n]) exact++; n++; } return { at: a + before * 4, n, exact }; }).sort((x, y) => y.n - x.n || y.exact - x.exact);
  if (!scored.length || scored[0].n < Math.min(pattern.length, 20) || (scored[1] && scored[1].n === scored[0].n && scored[1].exact === scored[0].exact)) return { ambiguous: scored.slice(0, 3) };
  return { address: scored[0].at, score: scored[0].n, exact: scored[0].exact, of: pattern.length };
}
// Absolute addresses formed by lis + addi/D-form (or r13/r2 small-data
// accesses in images that set them) in a linear scan of text.
const GPR_LOADS = new Set([32, 33, 34, 35, 40, 41, 42, 43, 46]), STORES = new Set([36, 37, 38, 39, 44, 45, 47, 52, 53, 54, 55]), FLOAT_LOADS = new Set([48, 49, 50, 51]);
function addressReferences(img) {
  const refs = [], sdaBase = r => r === 13 ? img.sda?.r13 : r === 2 ? img.sda?.r2 : undefined;
  for (const t of img.text) {
    const hi = new Array(32).fill(null);
    for (let a = t.start; a < t.end; a += 4) {
      const w = img.word(a), op = w >>> 26, d = (w >>> 21) & 31, ra = (w >>> 16) & 31, imm = (w << 16) >> 16;
      if (w === 0x4e800020 || op === 18 && !(w & 1)) { hi.fill(null); continue; }          // blr / b
      if (op === 18) { for (let r = 3; r <= 12; r++) hi[r] = null; continue; }             // bl clobbers volatiles
      if (op === 15 && ra === 0) { hi[d] = (imm << 16) >>> 0; continue; }                   // lis
      const sda = sdaBase(ra);
      if (sda !== undefined && (op === 14 || GPR_LOADS.has(op) || STORES.has(op) || FLOAT_LOADS.has(op))) { refs.push({ at: a, ea: (sda + imm) >>> 0, op, sda: ra }); if (op === 14 || GPR_LOADS.has(op)) hi[d] = null; continue; }
      if (op === 14 && ra && hi[ra] !== null) { refs.push({ at: a, ea: (hi[ra] + imm) >>> 0, op }); hi[d] = null; continue; }  // addi
      if (op === 24 && hi[d] !== null) { refs.push({ at: a, ea: (hi[d] | (w & 0xffff)) >>> 0, op }); hi[ra] = null; continue; } // ori
      if ((GPR_LOADS.has(op) || STORES.has(op) || FLOAT_LOADS.has(op)) && ra && hi[ra] !== null) {
        refs.push({ at: a, ea: (hi[ra] + imm) >>> 0, op });
        if (GPR_LOADS.has(op)) hi[d] = null;
        if (op % 2 === 1 && op !== 47) hi[ra] = null; // update forms move rA
        continue;
      }
      if (STORES.has(op)) continue;
      if (FLOAT_LOADS.has(op)) continue;
      hi[d] = null; hi[ra] = null; // conservative: anything else may write either field
    }
  }
  return refs;
}

// String literals each function references. Register values are propagated
// through lis/addi/ori (including base+offset chains such as a pool-name
// table register), so a function is identified by the labels it passes to
// allocators, events and asserts. Returns Map(functionStart -> Set(text)).
function readString(img, a) {
  const out = [];
  for (let n = 0; n < 96; n++) { const b = (img.word(((a + n) & ~3) >>> 0) >>> (24 - 8 * ((a + n) & 3))) & 255; if (!b) break; if (b < 32 || b > 126) return null; out.push(b); }
  return out.length >= 3 ? String.fromCharCode(...out) : null;
}
export function functionStrings(img) {
  const byFunction = new Map(), { lo, hi } = img.range ?? { lo: BASE, hi: BASE + 0x800000 };
  for (const t of img.text) {
    let start = t.start, regs = new Array(32).fill(null);
    for (let a = t.start; a < t.end; a += 4) {
      const w = img.word(a), op = w >>> 26, d = (w >>> 21) & 31, ra = (w >>> 16) & 31, imm = (w << 16) >> 16;
      if ((w >>> 16) === 0x9421) { start = a; regs = new Array(32).fill(null); continue; }
      if (op === 18) { if (w & 1) for (let r = 0; r <= 12; r++) regs[r] = null; continue; }
      let value = null;
      if (op === 15 && ra === 0) { regs[d] = (imm << 16) >>> 0; continue; }
      if (op === 14 && ra && regs[ra] !== null) value = (regs[ra] + imm) >>> 0;
      else if (op === 14 && (ra === 2 || ra === 13) && img.sda?.[ra === 2 ? 'r2' : 'r13']) value = (img.sda[ra === 2 ? 'r2' : 'r13'] + imm) >>> 0;
      else if (op === 24 && regs[d] !== null) { regs[ra] = (regs[d] | (w & 0xffff)) >>> 0; continue; }
      else if (op === 14 && !ra) { regs[d] = imm >>> 0; continue; }
      if (value !== null) {
        if (value >= lo && value < hi && !img.inText(value)) { const s = readString(img, value); if (s) { if (!byFunction.has(start)) byFunction.set(start, new Set()); byFunction.get(start).add(s); } }
        regs[d] = value; continue;
      }
      if ([36, 37, 38, 39, 44, 45, 47, 52, 53, 54, 55].includes(op) || op === 16 || op === 11 || op === 10) continue; // stores / branches / compares write no GPR
      if (op === 31 || op === 19) { if (op === 31) regs[(w >>> 21) & 31] = null, regs[(w >>> 16) & 31] = null; continue; }
      regs[d] = null;
    }
  }
  return byFunction;
}
function stringOverlap(a, b) { if (!a || !b) return 0; let n = 0; for (const s of a) if (b.has(s)) n++; return n; }
const hex = n => '0x' + (n >>> 0).toString(16).toUpperCase();

// One image pair (REL->REL or DOL->DOL). Addresses outside the source image's
// range are left to the caller.
function matchImages(src, dst, code, data) {
  const inRange = a => a >= src.range.lo && a < src.range.hi;
  const index = indexText(dst), codeMap = {}, failures = [], anchored = [];
  const srcStrings = functionStrings(src), dstStrings = functionStrings(dst), byText = new Map();
  for (const [fn, set] of dstStrings) for (const s of set) { if (!byText.has(s)) byText.set(s, new Set()); byText.get(s).add(fn); }
  // The target function sharing the most of the source function's string
  // literals, when that best is unique and covers most of them.
  function stringAnchor(a) {
    const S = (src.word(a) >>> 16) === 0x9421 ? srcStrings.get(a) : null;
    if (!S?.size) return null;
    const votes = new Map(); for (const s of S) for (const fn of byText.get(s) ?? []) votes.set(fn, (votes.get(fn) ?? 0) + 1);
    const ranked = [...votes].sort((p, q) => q[1] - p[1]);
    if (!ranked.length || ranked[0][1] < Math.max(1, Math.ceil(S.size * 0.6)) || (ranked[1] && ranked[1][1] === ranked[0][1])) return null;
    return { address: ranked[0][0], shared: ranked[0][1], of: S.size };
  }
  for (const address of code) {
    const a = Number(address);
    const m = matchWindow(src, dst, index, a, { code: true }), anchor = stringAnchor(a);
    if (anchor && anchor.address !== m?.address) {
      codeMap[address] = hex(anchor.address);
      anchored.push({ address, kind: 'code', resolved: `string-anchor (${anchor.shared}/${anchor.of} literals${m?.address ? ', overrode masked match ' + hex(m.address) : ''})` });
      continue;
    }
    if (m?.address) codeMap[address] = hex(m.address); else failures.push({ address, kind: 'code', candidates: m?.ambiguous?.map(c => ['0x' + c.at.toString(16), c.n]) ?? [] });
  }
  // Ambiguous (identical stubs) or diverged functions: both images keep a
  // similar layout, so the address predicted by mapped neighbours picks the
  // candidate (or, for a diverged body, the best partial match nearby).
  const mapped = Object.entries(codeMap).map(([z, m]) => [Number(z), Number(m)]);
  for (const f of failures.filter(x => x.kind === 'code')) {
    const a = Number(f.address); if (src.kind === 'rel' && a === BASE) { codeMap[f.address] = f.address; f.resolved = 'module-base'; continue; }
    const near = mapped.filter(([z]) => Math.abs(z - a) <= 0x20000).map(([z, m]) => m - z).sort((p, q) => p - q);
    if (near.length < 2) continue;
    const expected = a + near[Math.floor(near.length / 2)];
    const pattern = window(src, a, 48, { stopAtReturn: true }), raw = rawWindow(src, a, pattern.length);
    let best = null;
    for (let at = expected - 0x2000; at <= expected + 0x2000; at += 4) {
      if (!dst.inText(at)) continue;
      let n = 0, exact = 0; while (n < pattern.length && mask(dst.word(at + n * 4)) === pattern[n]) { if (dst.word(at + n * 4) === raw[n]) exact++; n++; }
      const score = n * 1000 + exact * 10 - Math.abs(at - expected) / 4;
      if (n >= 6 && (!best || score > best.score)) best = { at, n, score };
    }
    if (best) { codeMap[f.address] = hex(best.at); f.resolved = `layout (${best.n}/${pattern.length} matched, ${best.at - expected} from prediction)`; }
  }
  const srcRefs = addressReferences(src), dataMap = {}, dataHow = {};
  for (const address of data) {
    const x = Number(address);
    // A NUL-terminated string in initialised data maps by its exact text
    // (checked first: neighbouring-global deltas can be off by a few fields).
    const text = [], v = n => src.word(n);
    for (let n = 0; n < 128; n++) { const b = (v(((x + n) & ~3) >>> 0) >>> (24 - 8 * ((x + n) & 3))) & 255; if (!b) break; text.push(b); }
    if (text.length >= 4 && text.every(b => b >= 32 && b < 127)) {
      const needle = [...text, 0], hits = [];
      for (let at = dst.range.lo; at < dst.range.hi && hits.length < 3; at++) { let k = 0; while (k < needle.length && ((dst.word(((at + k) & ~3) >>> 0) >>> (24 - 8 * (at + k & 3))) & 255) === needle[k]) k++; if (k === needle.length) hits.push(at); }
      if (hits.length === 1) { dataMap[address] = hex(hits[0]); dataHow[address] = 'string'; continue; }
    }
    // References to exactly this address vote first; nearby globals (same
    // struct) only when there are none, and those results are labelled.
    const vote = refs => {
      const votes = new Map();
      for (const r of refs) {
        const m = matchWindow(src, dst, index, r.at, { length: 24, before: 12 });
        if (!m?.address) continue;
        const dstRefs = addressReferences({ ...dst, text: [{ start: m.address - 48 * 4, end: m.address + 4 }], inText: dst.inText });
        const hit = dstRefs.filter(q => q.at === m.address).pop();
        if (!hit) continue;
        const delta = (hit.ea - r.ea) | 0; votes.set(delta, (votes.get(delta) ?? 0) + 1);
      }
      const ranked = [...votes].sort((p, q) => q[1] - p[1]);
      return { ranked, winner: ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0] : null };
    };
    const exact = vote(srcRefs.filter(r => r.ea === x).slice(0, 12));
    if (exact.winner) { dataMap[address] = hex(x + exact.winner[0]); dataHow[address] = `exact-reference (${exact.winner[1]} vote${exact.winner[1] > 1 ? 's' : ''})`; continue; }
    const near = vote(srcRefs.filter(r => Math.abs(r.ea - x) <= 0x800).sort((p, q) => Math.abs(p.ea - x) - Math.abs(q.ea - x)).slice(0, 12));
    if (near.winner) { dataMap[address] = hex(x + near.winner[0]); dataHow[address] = `neighbour-delta (${near.winner[1]} vote${near.winner[1] > 1 ? 's' : ''}; verify at runtime)`; continue; }
    failures.push({ address, kind: 'data', votes: [...exact.ranked, ...near.ranked].slice(0, 4) });
  }
  // Call-graph check: walking each mapped pair in step, a bl at the same
  // position implies source callee -> target callee. Implied pairs must agree
  // with the map, and resolve remaining failures when they are unanimous.
  const implied = new Map();
  const blTarget = (img, a) => { const w = img.word(a); return (w >>> 26) === 18 && (w & 3) === 1 ? (a + ((w << 6) >> 6 & ~3)) >>> 0 : null; };
  for (const [z, t] of Object.entries(codeMap)) {
    const a = Number(z), b = Number(t);
    for (let i = 0; i < 2000; i++) {
      const wa = src.word(a + i * 4), wb = dst.word(b + i * 4);
      if (!src.inText(a + i * 4) || !dst.inText(b + i * 4) || mask(wa) !== mask(wb)) break;
      const ta = blTarget(src, a + i * 4), tb = blTarget(dst, b + i * 4);
      if (ta !== null && tb !== null && inRange(ta)) { const k = hex(ta); if (!implied.has(k)) implied.set(k, new Map()); const m = implied.get(k); m.set(tb, (m.get(tb) ?? 0) + 1); }
      if (wa === 0x4e800020 && i >= 3) break;
    }
  }
  const callCheck = { agree: 0, disagree: [] };
  for (const [z, targets] of implied) {
    if (!(z in codeMap)) continue;
    const want = Number(codeMap[z]);
    for (const [tb, n] of targets) if (tb === want) callCheck.agree += n; else callCheck.disagree.push({ address: z, mapped: codeMap[z], calledAs: hex(tb), n });
  }
  for (const f of failures.filter(x => x.kind === 'code' && !x.resolved)) {
    const targets = implied.get(hex(Number(f.address)));
    if (targets?.size === 1) { const [[tb, n]] = targets; codeMap[f.address] = hex(tb); f.resolved = `call-graph (${n} mapped caller${n > 1 ? 's' : ''})`; }
  }
  // Cross-check: every mapped function with string literals must reference
  // at least most of the same literals in the target.
  const stringCheck = { agree: 0, unchecked: 0, disagree: [] };
  for (const [z, t] of Object.entries(codeMap)) {
    const a = Number(z), S = (src.word(a) >>> 16) === 0x9421 ? srcStrings.get(a) : null;
    if (!S?.size) { stringCheck.unchecked++; continue; }
    const shared = stringOverlap(S, dstStrings.get(Number(t)));
    if (shared >= Math.ceil(S.size * 0.6)) stringCheck.agree++; else stringCheck.disagree.push({ address: z, mapped: t, shared, of: S.size, sample: [...S].slice(0, 3) });
  }
  return { code: codeMap, data: dataMap, dataHow, failures: failures.filter(f => !f.resolved), resolved: [...anchored, ...failures.filter(f => f.resolved)], stringCheck, callCheck };
}

// sourceDisc/targetDisc select the extracted titles; when the target has its
// own main.dol (another title), DOL addresses are matched DOL->DOL too;
// otherwise (same disc) they are shared and pass through unchanged.
export async function matchRelAddresses({ code, data, sourceRel = 'wii_t5zombie_revf_rel.rel', targetRel = 'wii_t5mp_revf_rel.rel', sourceDisc = 'SC7E52', targetDisc = 'SC7E52' }) {
  const sh = hostOf(sourceDisc), th = hostOf(targetDisc);
  const relPair = [load(await readFile(new URL('files/' + sourceRel, sh))), load(await readFile(new URL('files/' + targetRel, th)))];
  const dolPair = sourceDisc !== targetDisc ? [loadDol(await readFile(new URL('sys/main.dol', sh))), loadDol(await readFile(new URL('sys/main.dol', th)))] : null;
  const isRel = a => a >= BASE, isLow = a => a < LOW_GLOBALS;
  const pick = (list, test) => list.filter(a => test(Number(a)));
  const out = { code: {}, data: {}, dataHow: {}, failures: [], resolved: [], stringCheck: { agree: 0, unchecked: 0, disagree: [] }, callCheck: { agree: 0, disagree: [] }, sda: dolPair ? { source: dolPair[0].sda, target: dolPair[1].sda } : null };
  const merge = r => {
    Object.assign(out.code, r.code); Object.assign(out.data, r.data); Object.assign(out.dataHow, r.dataHow);
    out.failures.push(...r.failures); out.resolved.push(...r.resolved);
    out.stringCheck.agree += r.stringCheck.agree; out.stringCheck.unchecked += r.stringCheck.unchecked; out.stringCheck.disagree.push(...r.stringCheck.disagree);
    out.callCheck.agree += r.callCheck.agree; out.callCheck.disagree.push(...r.callCheck.disagree);
  };
  merge(matchImages(relPair[0], relPair[1], pick(code, isRel), pick(data, isRel)));
  // Fixed OS globals below the DOL never move.
  for (const a of pick(code, isLow)) out.code[a] = a;
  for (const a of pick(data, isLow)) out.data[a] = a;
  const dolCode = pick(code, a => !isRel(a) && !isLow(a)), dolData = pick(data, a => !isRel(a) && !isLow(a));
  if (dolPair) merge(matchImages(dolPair[0], dolPair[1], dolCode, dolData));
  else { for (const a of dolCode) out.code[a] = a; for (const a of dolData) out.data[a] = a; }
  return out;
}

if (process.argv[1] && new URL(import.meta.url).pathname.endsWith(process.argv[1].replaceAll('\\', '/').split('/').pop())) {
  const spec = JSON.parse(await readFile(new URL('build/mp-rel-address-request.json', root), 'utf8'));
  const result = await matchRelAddresses(spec);
  await writeFile(new URL('build/mp-rel-address-map.json', root), JSON.stringify({ schemaVersion: 1, status: result.failures.length ? 'partial' : 'complete', source: 'wii_t5zombie_revf_rel.rel', target: 'wii_t5mp_revf_rel.rel', ...result }, null, 2) + '\n');
  console.log(JSON.stringify({ code: Object.keys(result.code).length, data: Object.keys(result.data).length, failures: result.failures.length }));
  for (const f of result.failures.slice(0, 30)) console.log('FAIL', JSON.stringify(f));
}
