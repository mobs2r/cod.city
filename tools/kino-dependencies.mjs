import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Inline Wii RawFile is name*, len, buffer*: 12 bytes followed by the name
// and len+1 bytes. Only structurally validated script records are returned.
export function findWiiScripts(zone) {
  const output = [];
  for (let h = 0; h + 14 < zone.length; h++) {
    if (zone[h] !== 255 || zone.readUInt32BE(h) !== 0xffffffff || zone.readUInt32BE(h + 8) !== 0xffffffff) continue;
    const end = zone.indexOf(0, h + 12);
    if (end < 0 || end > h + 268) continue;
    const name = zone.toString('ascii', h + 12, end);
    if (!/^[a-zA-Z0-9_/-]+\.(gsc|csc)$/.test(name) || name.includes('..')) continue;
    const size = zone.readUInt32BE(h + 4), sourceOffset = end + 1;
    if (size > 4 * 1024 * 1024 || sourceOffset + size >= zone.length || zone[sourceOffset + size] !== 0) continue;
    const bytes = zone.subarray(sourceOffset, sourceOffset + size);
    if (bytes.includes(0)) continue;
    output.push({ name, headerOffset: h, sourceOffset, bytes: size, sha256: hash(bytes), source: bytes.toString('utf8') });
    h = sourceOffset + size;
  }
  return output;
}

// Analysis lexer, NOT a GSC interpreter/compiler. Comments and strings must
// not fabricate dependencies, function boundaries or literal weapon calls.
export function tokenizeGsc(source) {
  const result = [];
  const re = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|[a-zA-Z_][\w\\/]*|\d+(?:\.\d+)?|::|[^\s]/g;
  for (const m of source.matchAll(re)) {
    if (/^(\s|\/\/|\/\*)/.test(m[0])) continue;
    result.push({ value: m[0], offset: m.index });
  }
  return result;
}

export function gscFunctions(source) {
  const tokens = tokenizeGsc(source), output = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!depth && /^[a-zA-Z_]\w*$/.test(t.value) && tokens[i + 1]?.value === '(') {
      let j = i + 2, parens = 1;
      while (j < tokens.length && parens) { if (tokens[j].value === '(') parens++; if (tokens[j].value === ')') parens--; j++; }
      if (tokens[j]?.value === '{') {
        let k = j + 1, braces = 1;
        while (k < tokens.length && braces) { if (tokens[k].value === '{') braces++; if (tokens[k].value === '}') braces--; k++; }
        if (braces) throw new Error(`Unterminated GSC function ${t.value}.`);
        output.push({ name: t.value, offset: t.offset, bodyStart: tokens[j].offset + 1, end: tokens[k - 1].offset + 1 });
        i = k - 1; continue;
      }
    }
    if (t.value === '{') depth++;
    if (t.value === '}') depth--;
  }
  return output;
}

export function literalGscCalls(source, functionName) {
  const tokens = tokenizeGsc(source), calls = [];
  for (let i = 0; i < tokens.length - 2; i++) {
    if (tokens[i].value.toLowerCase() !== functionName.toLowerCase() || tokens[i + 1].value !== '(') continue;
    let j = i + 2, depth = 1, arg = [], args = [];
    while (j < tokens.length && depth) {
      const t = tokens[j++].value;
      if (t === '(') depth++;
      if (t === ')') depth--;
      if (!depth || (t === ',' && depth === 1)) { args.push(arg.join('')); arg = []; } else arg.push(t);
    }
    if (depth || !/^"[^"\\]*"$/.test(args[0])) continue;
    calls.push({ offset: tokens[i].offset, line: source.slice(0, tokens[i].offset).split('\n').length, args });
  }
  return calls;
}

export function scriptDependencies(source, extension = '.gsc') {
  const tokens = tokenizeGsc(source), names = new Set();
  for (let i = 0; i < tokens.length; i++) {
    if ((tokens[i].value === 'include' && tokens[i - 1]?.value === '#') || tokens[i + 1]?.value === '::') {
      const name = tokens[i].value === 'include' ? tokens[i + 1]?.value : tokens[i].value;
      if (name && /^[a-zA-Z_][\w\\/]*$/.test(name)) names.add(name.replaceAll('\\', '/').toLowerCase() + extension);
    }
  }
  return [...names].sort();
}
