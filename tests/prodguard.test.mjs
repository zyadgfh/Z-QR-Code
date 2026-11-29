import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createApp } = require('../server/app');

test('الإنتاج يرفض JWT_SECRET الافتراضي', () => {
  assert.throws(() => createApp({ env: { NODE_ENV: 'production', DB_ADAPTER: 'firestore' } }), /JWT_SECRET/);
  assert.throws(() => createApp({ env: { NODE_ENV: 'production', DB_ADAPTER: 'firestore', JWT_SECRET: 'change-me-to-a-long-random-string' } }), /JWT_SECRET/);
});

test('الإنتاج يرفض وضع الذاكرة بدون تصريح صريح', () => {
  assert.throws(() => createApp({ env: { NODE_ENV: 'production', DB_ADAPTER: 'memory', JWT_SECRET: 'x'.repeat(40) } }), /memory/);
});

test('الإنتاج مع ALLOW_DEMO_IN_PRODUCTION يقلع', () => {
  const { app } = createApp({ env: { NODE_ENV: 'production', DB_ADAPTER: 'memory', JWT_SECRET: 'x'.repeat(40), ALLOW_DEMO_IN_PRODUCTION: '1' } });
  assert.ok(app);
});
