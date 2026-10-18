// JSON Canonicalization Scheme (RFC 8785), small enough for PastPort payloads.
// Objects sort by UTF-16 code unit. Strings escape controls only.
// The result is UTF-8 with no insignificant whitespace.

function jcsString(value) {
  let out = '"';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x22) out += '\\"';
    else if (code === 0x5c) out += '\\\\';
    else if (code === 0x08) out += '\\b';
    else if (code === 0x0c) out += '\\f';
    else if (code === 0x0a) out += '\\n';
    else if (code === 0x0d) out += '\\r';
    else if (code === 0x09) out += '\\t';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!Number.isInteger(next) || next < 0xdc00 || next > 0xdfff) throw Error('JCS cannot encode a lone surrogate.');
      out += value[index] + value[index + 1];
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) throw Error('JCS cannot encode a lone surrogate.');
    else out += value[index];
  }
  return `${out}"`;
}

function jcsNumber(value) {
  if (!Number.isSafeInteger(value)) throw Error('JCS cannot encode a number that is not a safe integer.');
  if (Object.is(value, -0)) return '0';
  return JSON.stringify(value);
}

function jcs(value) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') return jcsNumber(value);
  if (type === 'string') return jcsString(value);
  if (Array.isArray(value)) return `[${value.map(item => jcs(item)).join(',')}]`;
  if (type === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map(key => `${jcsString(key)}:${jcs(value[key])}`).join(',')}}`;
  }
  throw Error('JCS cannot encode this value.');
}

export function jcsCanonicalize(value) {
  return Buffer.from(jcs(value), 'utf8');
}
