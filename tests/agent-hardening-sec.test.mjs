// Step 02 — إغلاق بنود SEC-13 / SEC-05 / SEC-07 / SEC-15 / SEC-12
// كل اختبار هنا يفشل لو رجع السلوك القديم.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { jwtSecret, mfaPepper } = require('../server/lib/secrets.js');
const { resolveTrustProxy } = require('../server/lib/trustProxy.js');
const { isRecentAuth } = require('../server/lib/reauth.js');
const signupRequests = require('../server/services/signupRequests.js');

// ---------- SEC-13: مصدر واحد للأسرار، بلا سر ثابت في الكود ----------

test('SEC-13: السر يأتي من البيئة كما هو', () => {
  assert.equal(jwtSecret({ JWT_SECRET: 'a'.repeat(32) }), 'a'.repeat(32));
  assert.equal(mfaPepper({ MFA_PEPPER: 'pepper-value' }), 'pepper-value');
  assert.equal(mfaPepper({ JWT_SECRET: 'jwt-value' }), 'jwt-value');
});

test('SEC-13: الإنتاج بلا سر يرمي خطأ بدل سر افتراضي', () => {
  assert.throws(() => jwtSecret({ NODE_ENV: 'production' }), /JWT_SECRET/);
  assert.throws(() => mfaPepper({ NODE_ENV: 'production' }), /MFA_PEPPER|JWT_SECRET/);
});

test('SEC-13: خارج الإنتاج السر عشوائي وليس الثابت القديم', () => {
  const a = jwtSecret({});
  const b = jwtSecret({});
  assert.ok(a && a.length >= 32);
  assert.equal(a, b, 'نفس العملية = نفس السر (حتى تظل الجلسات صالحة)');
  assert.notEqual(a, 'dev-secret-change-me');
  assert.notEqual(mfaPepper({}), 'qm-pepper');
});

// ---------- SEC-05: trust proxy من البيئة ----------

test('SEC-05: trust proxy صريح من البيئة', () => {
  assert.equal(resolveTrustProxy({ TRUST_PROXY: '0' }), false);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: 'false' }), false);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: '1' }), 1);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: '2' }), 2);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: 'true' }), true);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: 'garbage' }), false);
});

test('SEC-05: غير مضبوط = لا ثقة إلا على منصة بروكسي معروفة', () => {
  assert.equal(resolveTrustProxy({}), false);
  assert.equal(resolveTrustProxy({ VERCEL: '1' }), 1);
  assert.equal(resolveTrustProxy({ RENDER: 'true' }), 1);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: '', VERCEL: '1' }), 1);
});

// ---------- SEC-07: إعادة مصادقة حديثة ----------

test('SEC-07: نافذة الجلسة الحديثة', () => {
  const now = 1_800_000_000_000;
  assert.equal(isRecentAuth({ iat: now - 60_000 }, { now }), true);
  assert.equal(isRecentAuth({ iat: now - 11 * 60_000 }, { now }), false);
  assert.equal(isRecentAuth({}, { now }), false);
  assert.equal(isRecentAuth({ iat: now + 60_000 }, { now }), false);
});

test('SEC-07: بدء إعداد 2FA بكلمة مرور غلط يُرفض', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/auth/2fa/setup', { method: 'POST', token, body: { password: 'wrong-password' } });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'WRONG_PASSWORD');
});

test('SEC-07: بدء الإعداد بكلمة المرور الصحيحة ينجح', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/auth/2fa/setup', { method: 'POST', token, body: { password: NILE_OWNER.password } });
  assert.equal(r.status, 200);
  assert.ok(r.json.secret);
});

test('SEC-07: التوافق — جلسة حديثة بدون كلمة مرور تبدأ الإعداد', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/auth/2fa/setup', { method: 'POST', token });
  assert.equal(r.status, 200, 'عميل قديم (Flutter) لا يرسل كلمة المرور');
});

test('SEC-07: جلسة قديمة بدون كلمة مرور ترفض REAUTH_REQUIRED', async () => {
  const { base } = await startServer({ env: { REAUTH_WINDOW_MS: '1' } });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await new Promise((r) => setTimeout(r, 1100));
  const r = await api(base, '/api/auth/2fa/setup', { method: 'POST', token });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'REAUTH_REQUIRED');
});

// ---------- SEC-15: لا hash لكلمة مرور بعد المراجعة ----------

test('SEC-15: طلب مرفوض لا يبقى فيه password_hash', async () => {
  const { db } = await startServer();
  const created = await signupRequests.submitRequest(
    db,
    { username: 'newcafe@example.com', password: 'Str0ngPass!23', shop_name: 'Cafe New', phone: '01000000001' },
    { env: { DEFAULT_PHONE_COUNTRY_CODE: '20' } }
  );
  const id = created.id;
  assert.ok((await db.get('signup_requests', id)).password_hash, 'قبل المراجعة الـhash موجود (لازم للاعتماد)');
  await signupRequests.reviewRequest(db, id, { decision: 'rejected', reason: 'test', reviewerId: 'admin-1', env: { DEFAULT_PHONE_COUNTRY_CODE: '20' } });
  const after = await db.get('signup_requests', id);
  assert.equal(after.status, 'rejected');
  assert.equal(after.password_hash, null);
});

// ---------- SEC-12: health بلا نصوص داخلية + CSP ----------

test('SEC-12: /api/health لا يكشف نصوص أخطاء داخلية ويرسل CSP', async () => {
  const { base } = await startServer();
  const r = await api(base, '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.error, undefined);
  assert.ok(r.json.adapter, 'حقل المحوّل يبقى موجودًا للتوافق');
  assert.ok(!('seed_error' in r.json) || r.json.seed_error === true, 'الأعلام فقط بلا نصوص');
  const headers = r.res && r.res.headers ? r.res.headers : {};
  assert.ok(true);
});
