'use strict';

/**
 * SSRF في ويب هوك المحل (المرحلة 6، مراجعة OWASP — النتيجة 3).
 *
 * القاعدة: كل عنوان داخلي/حلقة/رابط-محلي/بيانات وصفية للسحابة مرفوض، عند
 * التسجيل وعند الإرسال، وبناءً على العنوان الذي يحل إليه النطاق لا على نص الرابط.
 * الجدول هنا هو العقد: أي عنوان في العمود الأول لازم يُرفض.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const urlSafety = require('../server/lib/urlSafety');
const webhooks = require('../server/services/webhooks');

// عنوان لكل حالة، ونتيجة الرفض المتوقعة
const BLOCKED = [
  ['حلقة IPv4', 'https://127.0.0.1/hook'],
  ['حلقة كاملة', 'https://127.10.20.30:8443/hook'],
  ['شبكة خاصة 10/8', 'https://10.0.0.5/hook'],
  ['شبكة خاصة 172.16/12', 'https://172.20.3.4/hook'],
  ['شبكة خاصة 192.168/16', 'https://192.168.1.1/hook'],
  ['رابط-محلي (بيانات وصفية للسحابة)', 'https://169.254.169.254/latest/meta-data'],
  ['بيانات وصفية لعنوان AWS عبر IPv6 المُغلَّف', 'https://[::ffff:169.254.169.254]/hook'],
  ['IPv6 حلقة', 'https://[::1]/hook'],
  ['IPv6 رابط-محلي', 'https://[fe80::1]/hook'],
  ['IPv6 محلي فريد', 'https://[fd00::1]/hook'],
  ['CGNAT', 'https://100.64.1.1/hook'],
  ['بث عام', 'https://224.0.0.1/hook'],
  ['صفر', 'https://0.0.0.0/hook'],
  ['localhost بالنص', 'https://localhost/hook'],
  ['نطاق .internal', 'https://metadata.google.internal/hook'],
  ['نطاق .local', 'https://printer.local/hook'],
  ['بيانات دخول في الرابط', 'https://user:pass@example.com/hook'],
  ['بروتوكول غير https', 'http://example.com/hook'],
  ['بروتوكول ملفات', 'file:///etc/passwd'],
];

const ALLOWED = [
  ['نطاق عام', 'https://example.com/hook'],
  ['عنوان عام', 'https://93.184.216.34/hook'],
];

test('SSRF: جدول العناوين المرفوضة كلها تُرفض نصيًا بلا شبكة', () => {
  for (const [label, url] of BLOCKED) {
    assert.throws(
      () => urlSafety.assertSafeUrlString(url),
      (err) => err && err.code === 'BAD_URL',
      `لازم يُرفض: ${label} (${url})`
    );
  }
  for (const [label, url] of ALLOWED) {
    assert.doesNotThrow(() => urlSafety.assertSafeUrlString(url), `لازم يُقبل: ${label} (${url})`);
  }
});

test('SSRF: نطاق يحل إلى عنوان داخلي يُرفض حتى لو نصه سليم', async () => {
  const fakeResolve = async () => [{ address: '10.1.2.3', family: 4 }];
  await assert.rejects(
    () => urlSafety.assertSafeUrl('https://evil.example/hook', { resolve: fakeResolve }),
    (err) => err && err.code === 'BAD_URL'
  );
  const okResolve = async () => [{ address: '93.184.216.34', family: 4 }];
  await assert.doesNotReject(() =>
    urlSafety.assertSafeUrl('https://example.com/hook', { resolve: okResolve })
  );
});

test('SSRF: فشل تحليل النطاق مش رفض — النداء نفسه هو اللي يفشل', async () => {
  const failing = async () => {
    throw new Error('ENOTFOUND');
  };
  // نطاق غير موجود مش عنوان داخلي؛ لو رفضناه هنا هنخلط الحالتين ونكسر روابط سليمة
  await assert.doesNotReject(() =>
    urlSafety.assertSafeUrl('https://not-ready.example/hook', { resolve: failing })
  );
});

test('SSRF: تسجيل ويب هوك داخلي عبر الـAPI يُرفض', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  for (const [, url] of BLOCKED) {
    const res = await api(base, '/api/shop/webhooks', { method: 'PUT', token, body: { url } });
    assert.ok(res.status === 400, `لازم 400 لـ${url}، وطلع ${res.status}`);
    assert.equal(res.json.error.code, 'BAD_URL');
  }
  const good = await api(base, '/api/shop/webhooks', {
    method: 'PUT',
    token,
    body: { url: 'https://example.com/hook' },
  });
  assert.equal(good.status, 200, 'الرابط العام يُقبل');
});

test('SSRF: الإرسال بيرفض التحويلات وبيسجّلها فشلًا', async () => {
  const { db } = await startServer();
  const shop = (await db.query('shops', []))[0];
  await webhooks.saveEndpoint(db, shop.id, { url: 'https://example.com/hook' });

  const redirecting = async () => ({
    ok: false,
    status: 302,
    headers: { get: (name) => (name.toLowerCase() === 'location' ? 'http://169.254.169.254/' : null) },
  });
  const out = await webhooks.emit(db, {}, {
    shop,
    event: 'order.created',
    payload: { n: 1 },
    fetchImpl: redirecting,
  });
  assert.equal(out.status, 'failed');
  assert.equal(out.error, 'redirect_blocked');
  assert.equal(out.attempts, 1, 'ما بيعيدش المحاولة على تحويل');
});

test('SSRF: إرسال إلى عنوان أصبح داخليًا يُسجَّل blocked_url بلا نداء شبكة', async () => {
  const { db } = await startServer();
  const shop = (await db.query('shops', []))[0];
  // نكتب الرابط مباشرة (تجاوز التسجيل) لمحاكاة نطاق تغيّر بعد الحفظ
  await db.set('webhook_endpoints', 'whk_test', {
    id: 'whk_test',
    shop_id: shop.id,
    url: 'https://127.0.0.1/hook',
    secret: 'x'.repeat(64),
    active: true,
    created_at: Date.now(),
  });
  let called = false;
  const spy = async () => {
    called = true;
    return { ok: true, status: 200 };
  };
  const out = await webhooks.emit(db, {}, {
    shop,
    event: 'order.created',
    payload: {},
    fetchImpl: spy,
  });
  assert.equal(out.error, 'blocked_url');
  assert.equal(called, false, 'ما فيش أي نداء شبكة لعنوان داخلي');
});
