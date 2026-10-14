import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { acceptWebSocket } from '../runtime/websocket.mjs';

function setup() {
  const socket = new EventEmitter();
  Object.assign(socket, { writes: [], writableLength: 0, setNoDelay() {}, write(data) { this.writes.push(data); }, end() {}, destroy() { this.destroyed = true; this.emit('close'); } });
  const connection = acceptWebSocket({ headers: { upgrade: 'websocket', 'sec-websocket-key': Buffer.alloc(16).toString('base64'), 'sec-websocket-version': '13' } }, socket, {});
  socket.writes.length = 0;
  return { socket, connection };
}

test('large dedicated world snapshots use the 64-bit WebSocket length format', () => {
  const { socket, connection } = setup(), value = { type: 'dedicated_snapshot', data: 'x'.repeat(70000) };
  connection.send(value); const frame = socket.writes[0];
  assert.equal(frame[0], 0x81); assert.equal(frame[1], 127);
  assert.equal(Number(frame.readBigUInt64BE(2)), Buffer.byteLength(JSON.stringify(value)));
  assert.deepEqual(JSON.parse(frame.subarray(10).toString()), value);
});

test('outgoing dedicated snapshots remain bounded', () => {
  const { connection, socket } = setup();
  assert.throws(() => connection.send({ data: 'x'.repeat(1024 * 1024) }), /too large/);
  assert.equal(socket.writes.length, 0);
});

test('a stalled browser is disconnected instead of building an unbounded backlog', () => {
  const { connection, socket } = setup(); socket.writableLength = 2 * 1024 * 1024 + 1;
  connection.send({ type: 'dedicated_snapshot' });
  assert.equal(socket.destroyed, true); assert.equal(connection.closed, true); assert.equal(socket.writes.length, 0);
});
