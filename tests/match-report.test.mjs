import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { MATCH_REPORT_PATH, matchReportCanonical, rosterWithinLimit, signMatchReport, verifyMatchReport } from '../runtime/match-report.mjs';

test('a v1 match report signs the raw body bytes, method, path, and key id', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const body = Buffer.from(JSON.stringify({ v: 1, server: 'alpha', players: [{ link_id: '123e4567-e89b-42d3-a456-426614174000' }] }));
  const signed = signMatchReport(pkcs8, { keyId: 'alpha:2026-10', body, now: 1_700_000_000_000, nonce: 'nonce-value-123456' });
  assert.equal(signed.headers['x-codcity-key-id'], 'alpha:2026-10');
  assert.equal(Object.values(signed.headers).join('\n').includes(pkcs8), false);
  assert.equal(signed.body.equals(body), true);
  assert.equal(Object.hasOwn(JSON.parse(signed.body.toString('utf8')), 'xp'), false);
  const canonical = matchReportCanonical({
    method: 'POST', path: MATCH_REPORT_PATH, timestamp: '1700000000', nonce: 'nonce-value-123456', keyId: 'alpha:2026-10', body,
  });
  assert.match(canonical, new RegExp(`^codcity-match-report-v1\nPOST\n${MATCH_REPORT_PATH}\n1700000000\nnonce-value-123456\nalpha:2026-10\n[0-9a-f]{64}$`));
  assert.equal(canonical.endsWith(createHash('sha256').update(body).digest('hex')), true);
  const signature = Buffer.from(signed.headers['x-codcity-signature'], 'base64url');
  assert.equal(verify(null, Buffer.from(canonical), publicKey, signature), true);
  const moved = matchReportCanonical({
    method: 'PUT', path: MATCH_REPORT_PATH, timestamp: '1700000000', nonce: 'nonce-value-123456', keyId: 'alpha:2026-10', body,
  });
  assert.equal(verify(null, Buffer.from(moved), publicKey, signature), false);
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const keys = new Map([['alpha:2026-10', raw]]);
  const nonce = 'nonce-value-12345678901';
  const checked = signMatchReport(pkcs8, { keyId: 'alpha:2026-10', body, now: 1_700_000_000_000, nonce });
  assert.equal(verifyMatchReport(keys, checked.headers, checked.body), true);
  const forged = Buffer.from(checked.body);
  forged[0] ^= 0xff;
  assert.equal(verifyMatchReport(keys, checked.headers, forged), false);
  const short = signMatchReport(pkcs8, { keyId: 'alpha:2026-10', body, now: 1_700_000_000_000, nonce: 'short-nonce' });
  assert.equal(verifyMatchReport(keys, short.headers, short.body), false);
  assert.equal(verifyMatchReport(new Map(), checked.headers, checked.body), false);
  assert.equal(rosterWithinLimit([]), false);
  assert.equal(rosterWithinLimit(new Array(11).fill(0)), false);
  assert.equal(rosterWithinLimit([{}]), true);
  assert.equal(rosterWithinLimit(new Array(10).fill(0)), true);
});
