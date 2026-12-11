// Step 03 — إغلاق SEC-11 / SEC-10 / SEC-06 / SEC-02
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);

/** دخول يرجع رد JSON كامل (لازم لخطوة mfa_token) */
const loginRaw = (base) =>
  api(base, '/api/auth/login', { method: 'POST', body: { email: NILE_OWNER.email, password: NILE_OWNER.password } });
const totp = require('../server/lib/totp.js');

const sub = (i) => ({
  endpoint: `https://push.example.com/device-${i}`,
  keys: { p256dh: 'BPublicKeyMaterialForTestsOnlyxxxxxxxxxxxxxxxxxxxxxxxx', auth: 'authsecret123' },
});

// ---------- SEC-11: حد معدل وسقف لكل مستخدم على تسجيل Push ----------

test('SEC-11: سقف الاشتراكات لكل مستخدم يحتفظ بالأحدث', async () => {
  const { base, db } = await startServer({ env: { MAX_PUSH_SUBS_PER_USER: '3' } });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  for (let i = 0; i < 5; i += 1) {
    const r = await api(base, '/api/shop/push/subscribe', { method: 'POST', token, body: { subscription: sub(i) } });
    assert.equal(r.status, 200, `اشتراك ${i}`);
    await new Promise((res) => setTimeout(res, 2));
  }
  const rows = await db.query('push_subscriptions', []);
  assert.equal(rows.length, 3, 'لازم يفضل 3 اشتراكات فقط');
  const kept = rows.map((r) => r.endpoint).sort();
  assert.deepEqual(kept, [sub(2).endpoint, sub(3).endpoint, sub(4).endpoint].sort(), 'الأحدث هي الباقية');
});

test('SEC-11: تسجيل Push له حد معدل', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  let limited = 0;
  for (let i = 0; i < 12; i += 1) {
    const r = await api(base, '/api/shop/push/subscribe', { method: 'POST', token, body: { subscription: sub(i) } });
    if (r.status === 429) limited += 1;
  }
  assert.ok(limited >= 1, 'لازم يظهر 429 بعد السقف');
});

// ---------- SEC-10: الرقم من ترويسة، والتوكن ليس في الرابط ----------

test('SEC-10: رقم الولاء يُقرأ من الترويسة', async () => {
  const { base } = await startServer();
  const ok = await api(base, '/api/public/shops/nile-cafe/loyalty', { headers: { 'x-loyalty-phone': '01036123456' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const missing = await api(base, '/api/public/shops/nile-cafe/loyalty');
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.code, 'PHONE_REQUIRED');
});

test('SEC-10: توكن الولاء من الرابط لم يعد يعتمد، ومن الترويسة يعمل', async () => {
  const { base, db } = await startServer();
  const raw = 'ls_' + crypto.randomBytes(24).toString('base64url');
  const docId = 'lss_' + crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
  const phone = '01036123456';
  const e164 = '+201036123456';
  await db.set('loyalty_sessions', docId, { phone_e164: e164, method: 'totp', created_at: Date.now(), expires_at: Date.now() + 600000 });

  const viaHeader = await api(base, '/api/public/shops/nile-cafe/loyalty', {
    headers: { 'x-loyalty-phone': phone, 'x-loyalty-token': raw },
  });
  assert.equal(viaHeader.status, 200, JSON.stringify(viaHeader.json));
  assert.equal(viaHeader.json.verified, true, 'الترويسة لازم تتحقق');

  const viaQuery = await api(base, `/api/public/shops/nile-cafe/loyalty?phone=${phone}&loyalty_token=${encodeURIComponent(raw)}`);
  assert.equal(viaQuery.status, 200);
  assert.equal(viaQuery.json.verified, false, 'التوكن في الرابط لازم يتجاهل');
});

// ---------- SEC-06: رموز MFA لا تُعاد ولا تُستهلك مرتين ----------

async function enableMfa(base, token) {
  const setup = await api(base, '/api/auth/2fa/setup', { method: 'POST', token, body: { password: NILE_OWNER.password } });
  assert.equal(setup.status, 200);
  const secret = setup.json.secret;
  const code = totp.totpCodeAtStep(totp.base32Decode(secret), Math.floor(Date.now() / 30000));
  const verify = await api(base, '/api/auth/2fa/verify', { method: 'POST', token, body: { code } });
  assert.equal(verify.status, 200, JSON.stringify(verify.json));
  return { secret, recovery: verify.json.recovery_codes };
}

test('SEC-06: نفس كود TOTP لا يُقبل مرتين', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const { secret } = await enableMfa(base, token);
  const step = Math.floor(Date.now() / 30000);
  const code = totp.totpCodeAtStep(totp.base32Decode(secret), step);

  const first = await loginRaw(base);
  const ok = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: first.json.mfa_token, body: { code } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));

  const second = await loginRaw(base);
  const reused = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: second.json.mfa_token, body: { code } });
  assert.equal(reused.status, 401, 'نفس الكود في نفس النافذة لازم يترفض');
  assert.equal(reused.json.error.code, 'BAD_CODE');
});

test('SEC-06: كود الاسترداد يُستهلك مرة واحدة', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const { recovery } = await enableMfa(base, token);
  const code = recovery[0];

  const a = await loginRaw(base);
  const first = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: a.json.mfa_token, body: { code } });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.used_recovery, true);

  const b = await loginRaw(base);
  const second = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: b.json.mfa_token, body: { code } });
  assert.equal(second.status, 401);
});

test('SEC-06: نفس توكن خطوة الدخول لا يُنتج جلستين', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const { secret } = await enableMfa(base, token);
  const step = Math.floor(Date.now() / 30000);
  const code = totp.totpCodeAtStep(totp.base32Decode(secret), step);

  const first = await loginRaw(base);
  const one = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: first.json.mfa_token, body: { code } });
  assert.equal(one.status, 200, JSON.stringify(one.json));
  const two = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: first.json.mfa_token, body: { code } });
  assert.equal(two.status, 401, 'إعادة استخدام نفس mfa_token لازم ترفض');
});

// ---------- SEC-02: العضوية والمحل ----------

test('SEC-02: عضوية موقوفة لا تفتح اللوحة', async () => {
  const { base, db } = await startServer({ env: { SHOP_STATUS_CACHE_MS: '0' } });
  const token = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const before = await api(base, '/api/shop/orders', { token });
  assert.equal(before.status, 200, JSON.stringify(before.json));

  const user = (await db.query('users', [{ field: 'email', value: NILE_STAFF.email }]))[0];
  const mem = (await db.query('memberships', [{ field: 'user_id', value: user.id }]))[0];
  await db.update('memberships', mem.id, { active: false });

  const after = await api(base, '/api/shop/orders', { token });
  assert.equal(after.status, 403);
  assert.equal(after.json.error.code, 'MEMBERSHIP_INACTIVE');
});

test('SEC-02: محل مؤرشف لا يفتح اللوحة', async () => {
  const { base, db } = await startServer({ env: { SHOP_STATUS_CACHE_MS: '0' } });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const user = (await db.query('users', [{ field: 'email', value: NILE_OWNER.email }]))[0];
  const mem = (await db.query('memberships', [{ field: 'user_id', value: user.id }]))[0];
  await db.update('shops', mem.shop_id, { archived: true });
  const r = await api(base, '/api/shop/orders', { token });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'SHOP_UNAVAILABLE');
});

test('SEC-02: x-shop-id لمحل بلا عضوية يُرفض', async () => {
  const { base } = await startServer({ env: { SHOP_STATUS_CACHE_MS: '0' } });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/shop/orders', { token, headers: { 'x-shop-id': 'shop_not_mine' } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'NO_ACCESS_TO_SHOP');
});
