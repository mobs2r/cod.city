import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { randomBytes } from 'node:crypto';

// A browser frame the match service will read as its first client message.
export function maskClientTextFrame(text) {
  const payload = Buffer.from(text);
  if (payload.length >= 65536) throw Error('WebSocket frame is too large to proxy.');
  const mask = randomBytes(4), masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
  const head = payload.length < 126 ? Buffer.from([0x81, 0x80 | payload.length]) : Buffer.from([0x81, 0xfe, payload.length >> 8, payload.length & 255]);
  return Buffer.concat([head, mask, masked]);
}

// The browser stays on cod.city. This process opens the match socket, proves it
// with the proxy key (never the match ticket key), and sends the player's
// match ticket before any browser frame.
export function proxyMatchSocket({ request, socket, upstream, proxyKey, authenticate }) {
  const target = new URL('/api/matchmaking', upstream);
  const transport = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers = {
    connection: 'Upgrade', upgrade: 'websocket', host: target.host,
    'sec-websocket-version': request.headers['sec-websocket-version'] || '13',
    'sec-websocket-key': request.headers['sec-websocket-key'],
    'x-codcity-key': proxyKey,
  };
  const fail = message => { if (!socket.destroyed) socket.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${message}\r\n`); };
  const upstreamRequest = transport({ protocol: target.protocol, hostname: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, headers, timeout: 8000 });
  upstreamRequest.on('upgrade', (response, upstreamSocket, head) => {
    const accept = response.headers['sec-websocket-accept'];
    if (typeof accept !== 'string') { upstreamSocket.destroy(); return fail('Match server refused the socket.'); }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    if (head?.length) socket.write(head);
    try { upstreamSocket.write(maskClientTextFrame(JSON.stringify({ type: 'authenticate', ticket: authenticate }))); }
    catch { upstreamSocket.destroy(); socket.destroy(); return; }
    upstreamSocket.pipe(socket); socket.pipe(upstreamSocket);
    const close = () => { socket.destroy(); upstreamSocket.destroy(); };
    socket.on('error', close); upstreamSocket.on('error', close);
    socket.on('close', () => upstreamSocket.destroy()); upstreamSocket.on('close', () => socket.destroy());
  });
  upstreamRequest.on('response', response => { response.resume(); fail('Match server did not accept the socket.'); });
  upstreamRequest.on('timeout', () => upstreamRequest.destroy());
  upstreamRequest.on('error', () => fail('Match server is unavailable.'));
  upstreamRequest.end();
}
