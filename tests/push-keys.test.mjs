// Web Push من غير خطوة استضافة: مفاتيح VAPID بتتشتق من JWT_SECRET لو مش في env
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
const require = createRequire(import.meta.url);
import { resolve } from '../server/lib/pushKeys.js';

test('مفاتيح VAPID ثابتة ومقبولة من web-push', () => {
  const env = { JWT_SECRET: 'a-long-test-jwt-secret-value' };
  const a = resolve(env);
  const b = resolve(env);
  assert.equal(a.source, 'derived');
  assert.equal(a.publicKey, b.publicKey);
  assert.equal(a.privateKey, b.privateKey);
  assert.notEqual(resolve({ JWT_SECRET: 'another-secret' }).publicKey, a.publicKey);

  const webpush = require('web-push');
  assert.doesNotThrow(() => webpush.setVapidDetails(a.subject, a.publicKey, a.privateKey));

  // env بيفوز على الاشتقاق
  const explicit = resolve({ JWT_SECRET: 'x', VAPID_PUBLIC_KEY: a.publicKey, VAPID_PRIVATE_KEY: a.privateKey });
  assert.equal(explicit.source, 'env');
});

test('الواجهة بتاخد المفتاح العام والمفتاح الخاص عمره ما بيظهر', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const expected = resolve({ JWT_SECRET: 'test-secret' });

  const key = await api(base, '/api/shop/push/key', { token: owner });
  assert.equal(key.status, 200);
  assert.equal(key.json.enabled, true);
  assert.equal(key.json.key, expected.publicKey);
  assert.equal(JSON.stringify(key.json).includes(expected.privateKey), false);
});
