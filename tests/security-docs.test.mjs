// docs/SECURITY.md لازم يقول نفس أرقام الكود: مدة الجلسة وحدود الرفع.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { parseDataUrl } = require('../server/services/ai.js');
const { MAX_PROOF_BYTES } = require('../server/services/paymentRequests.js');
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const jpeg = (bytes) => {
  const b = Buffer.alloc(bytes);
  b.set([0xff, 0xd8, 0xff]);
  return `data:image/jpeg;base64,${b.toString('base64')}`;
};
const MB = 1024 * 1024;

test('مدة الجلسة: التوكن الحقيقي 12 ساعة، والمستندات بتقول 12 ساعة مش 14 يوم', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const p = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  assert.equal(p.exp - p.iat, 12 * 3600_000);
  for (const f of ['docs/SECURITY.md', 'docs/OWASP-REVIEW.md']) {
    assert.match(read(f), /12 ساعة/, f);
    assert.ok(!/14 يوم/.test(read(f)), f);
  }
});

test('حدود الرفع: الكود ورسايل الخطأ والمستندات بيقولوا نفس الرقم', async () => {
  assert.ok(parseDataUrl(jpeg(3 * MB)));
  assert.equal(parseDataUrl(jpeg(3 * MB + 1)), null);
  assert.equal(MAX_PROOF_BYTES, 700_000);

  const { base } = await startServer();
  const big = await api(base, '/api/shop/uploads', { method: 'POST', body: { data: 'x'.repeat(5 * MB) } });
  assert.equal(big.status, 413);
  assert.match(big.json.error.message, /3MB/);
  assert.match(big.json.error.message, /700KB/);

  const doc = read('docs/SECURITY.md');
  const row = (needle) => doc.split('\n').find((l) => l.includes(needle));
  assert.match(row('POST /api/shop/uploads'), /3MB/);
  assert.match(row('POST /api/shop/payment-requests'), /700KB/);
  for (const f of ['server/services/ai.js', 'server/routes/shop.js']) assert.ok(!/أقصى حجم 4MB/.test(read(f)), f);
});
