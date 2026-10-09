import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDol } from '../tools/recompile-host.mjs';
function sample() {
  const b = Buffer.alloc(0x110);
  b.writeUInt32BE(0x100, 0); b.writeUInt32BE(0x80004000, 0x48);
  b.writeUInt32BE(16, 0x90); b.writeUInt32BE(0x80004000, 0xe0);
  return b;
}
test('DOL inspection validates file ranges and entry point', () => {
  assert.equal(inspectDol(sample()).entry, 0x80004000);
  assert.throws(() => inspectDol(Buffer.alloc(4)), /Truncated/);
  const b = sample(); b.writeUInt32BE(0x80, 0x90);
  assert.throws(() => inspectDol(b), /Invalid/);
  const c = sample(); c.writeUInt32BE(0x80005000, 0xe0);
  assert.throws(() => inspectDol(c), /Entry/);
});
