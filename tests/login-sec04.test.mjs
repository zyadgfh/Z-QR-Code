// SEC-04: مفتاح محاولات الدخول موحّد (صيغ الرقم كلها مفتاح واحد)، والقفل الصلب اتحول لتأخير متزايد.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { loginAccountKey, delayMsFor, FREE_ATTEMPTS } = require('../server/lib/loginThrottle.js');

test('كل صيغ نفس الرقم بترجع مفتاح واحد', () => {
  const a = loginAccountKey('01036123456');
  assert.equal(a, loginAccountKey('+201036123456'));
  assert.equal(a, loginAccountKey('201036123456'));
  assert.equal(a, loginAccountKey(' 01036123456 '));
  assert.match(a, /^loginacct:\+201036123456$/);
  assert.equal(loginAccountKey('Owner@Nile.App'), loginAccountKey('owner@nile.app'));
  assert.equal(loginAccountKey('not-an-email'), 'loginacct:not-an-email');
});

test('التأخير متزايد وبيسقف عند الحد', () => {
  assert.equal(delayMsFor(1), 0);
  assert.equal(delayMsFor(FREE_ATTEMPTS), 0);
  assert.equal(delayMsFor(FREE_ATTEMPTS + 1), 250);
  assert.equal(delayMsFor(FREE_ATTEMPTS + 2), 500);
  assert.equal(delayMsFor(50), 4000);
});

test('محاولات فاشلة بصيغ مختلفة ما بتقفلش حساب المالك', async () => {
  const { base } = await startServer({ env: { LOGIN_DELAY_BASE_MS: '1', LOGIN_DELAY_MAX_MS: '2' } });
  for (let i = 0; i < 9; i += 1) {
    const variant = i % 2 === 0 ? NILE_OWNER.email.toUpperCase() : NILE_OWNER.email;
    const r = await api(base, '/api/auth/login', { method: 'POST', body: { email: variant, password: 'wrong' + i } });
    assert.equal(r.status, 401, `محاولة ${i}: ${r.status}`);
  }
  const ok = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  assert.equal(ok.status, 200, 'كلمة السر الصح لازم تدخل بعد المحاولات الفاشلة');
  assert.ok(ok.json.token);
});
