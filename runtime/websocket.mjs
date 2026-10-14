// Minimal RFC 6455 server side for JSON messaging (no extensions, text and
// control frames only). Limits: client frames must be masked, payload capped,
// fragmented messages capped, and a per-connection message rate limit.
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function acceptWebSocket(request, socket, { maxMessageBytes = 4096, maxMessagesPerSecond = 40, onMessage, onClose }) {
  const key = request.headers['sec-websocket-key'];
  if (request.headers.upgrade?.toLowerCase() !== 'websocket' || typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key) || request.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  let buffer = Buffer.alloc(0), fragments = [], fragmentBytes = 0, closed = false, windowStart = Date.now(), windowCount = 0;
  const frame = (opcode, payload) => {
    const len = payload.length, head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]) : len <= 1024 * 1024 ? Buffer.alloc(10) : null;
    if (!head) throw new Error('Outgoing WebSocket message too large.');
    if (head.length === 10) { head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    // A stalled browser must not accumulate an unbounded snapshot backlog.
    if (socket.writableLength > 2 * 1024 * 1024) { socket.destroy(); closed = true; return; }
    if (!closed) socket.write(Buffer.concat([head, payload]));
  };
  const connection = {
    send(value) { if (!closed) frame(1, Buffer.from(JSON.stringify(value))); },
    close(code = 1000) { if (closed) return; const p = Buffer.from([code >> 8, code & 255]); try { frame(8, p); } catch {} closed = true; socket.end(); },
    get closed() { return closed; },
  };
  const fail = code => { connection.close(code); };
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > maxMessageBytes + 16) return fail(1009);
    while (buffer.length >= 2) {
      const fin = (buffer[0] & 0x80) !== 0, opcode = buffer[0] & 0x0f, masked = (buffer[1] & 0x80) !== 0;
      let len = buffer[1] & 0x7f, offset = 2;
      if (!masked) return fail(1002);
      if (len === 126) { if (buffer.length < 4) return; len = buffer.readUInt16BE(2); offset = 4; }
      else if (len === 127) return fail(1009);
      if (len > maxMessageBytes) return fail(1009);
      if (buffer.length < offset + 4 + len) return;
      const mask = buffer.subarray(offset, offset + 4), data = Buffer.from(buffer.subarray(offset + 4, offset + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buffer = buffer.subarray(offset + 4 + len);
      if (opcode === 8) { connection.close(); return; }
      if (opcode === 9) { frame(10, data); continue; }
      if (opcode === 10) continue;
      if (opcode !== 0 && opcode !== 1) return fail(1003); // text only
      fragments.push(data); fragmentBytes += data.length;
      if (fragmentBytes > maxMessageBytes) return fail(1009);
      if (!fin) continue;
      const text = Buffer.concat(fragments).toString('utf8'); fragments = []; fragmentBytes = 0;
      const now = Date.now(); if (now - windowStart >= 1000) { windowStart = now; windowCount = 0; }
      if (++windowCount > maxMessagesPerSecond) return fail(1008);
      let message; try { message = JSON.parse(text); } catch { return fail(1007); }
      if (!message || typeof message !== 'object' || Array.isArray(message)) return fail(1007);
      try { onMessage?.(message, connection); } catch { fail(1011); }
    }
  });
  const end = () => { if (!closed) closed = true; onClose?.(connection); };
  socket.on('close', end); socket.on('error', () => { closed = true; socket.destroy(); });
  return connection;
}
