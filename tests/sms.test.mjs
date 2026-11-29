import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { createSms } = require('../server/lib/sms');

/** استبدال fetch مؤقتًا داخل عملية الخادم نفسها — يعاد الأصلي بعد الانتهاء */
function stubFetch(fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fn;
  return () => {
    globalThis.fetch = real;
  };
}

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

// ---------- SMS: تعطيل صامت + مزوّدون بالشكل الصحيح ----------

test('SMS: بدون مفاتيح القناة معطلة بصمت، ومع المفاتيح كل مزوّد يُستدعى كما يجب', async () => {
  const off = createSms({});
  assert.equal(off.provider, null);
  assert.deepEqual(await off.send('+201000000000', 'hi'), { sent: false, provider: null, reason: 'NOT_CONFIGURED' });

  const calls = [];
  const restore = stubFetch(async (url, opts) => {
    calls.push({ url: String(url), body: (opts && opts.body) || null, headers: (opts && opts.headers) || {} });
    return { ok: true, status: 200, json: async () => ({ messages: [{ status: '0' }] }) };
  });

  const tw = createSms({ SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tk', TWILIO_FROM_NUMBER: '+15550001' });
  assert.equal(tw.provider, 'twilio');
  const r1 = await tw.send('+20 100-000-0000', 'مرحبا');
  assert.equal(r1.sent, true);
  assert.ok(calls[0].url.includes('api.twilio.com/2010-04-01/Accounts/AC1/Messages.json'));
  assert.ok(calls[0].headers.authorization.startsWith('Basic '));
  assert.ok(String(calls[0].body).includes('To=%2B201000000000'));

  const vg = createSms({ SMS_PROVIDER: 'vonage', VONAGE_API_KEY: 'k', VONAGE_API_SECRET: 's', VONAGE_FROM_NUMBER: 'QRMENU' });
  const r2 = await vg.send('+201000000000', 'أهلا');
  assert.equal(r2.sent, true);
  const vBody = JSON.parse(calls[1].body);
  assert.equal(vBody.to, '201000000000');
  assert.equal(vBody.type, 'unicode');
  assert.equal(vBody.api_key, 'k');

  const m9 = createSms({ SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'ak' });
  const r3 = await m9.send('+201000000000', 'تم');
  assert.equal(r3.sent, true);
  const mBody = JSON.parse(calls[2].body);
  assert.equal(mBody.country, '20');
  assert.equal(mBody.sms[0].to[0], '201000000000');
  assert.equal(calls[2].headers.authkey, 'ak');

  const gen = createSms({ SMS_PROVIDER: 'generic', SMS_WEBHOOK_URL: 'https://example.org/sms', SMS_WEBHOOK_TOKEN: 'tok' });
  const r4 = await gen.send('+201000000000', 'x');
  assert.equal(r4.sent, true);
  assert.equal(calls[3].url, 'https://example.org/sms');
  assert.equal(calls[3].headers.authorization, 'Bearer tok');

  // فشل المزوّد لا يرمي — يرجع sent:false
  const bad = createSms({ SMS_PROVIDER: 'vonage', VONAGE_API_KEY: 'k', VONAGE_API_SECRET: 's', VONAGE_FROM_NUMBER: 'QRMENU' });
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ messages: [{ status: '9' }] }) });
  const r5 = await bad.send('+201000000000', 'x');
  assert.equal(r5.sent, false);
  assert.equal(r5.reason, 'SEND_FAILED');
  restore();
});

test('SMS: عند إنشاء طلب جديد يصل تنبيه SMS للمحل (twilio) — fire and forget', async () => {
  const { base } = await startServer({
    env: { SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tk', TWILIO_FROM_NUMBER: '+15550001' },
  });
  const calls = [];
  const restore = stubFetch(async (url) => {
    calls.push(String(url));
    return { ok: true, status: 201, json: async () => ({}) };
  });
  const ord = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 2, items: [TEA] },
  });
  assert.equal(ord.status, 201);
  await new Promise((r) => setTimeout(r, 300));
  restore();
  assert.ok(calls.some((u) => u.includes('api.twilio.com')));
});

// ---------- الدفع: تحويلات يدوية وتفعيل يدوي حصرًا ----------

test('الاشتراك بالتحويل اليدوي فقط: لا مسارات دفع أونلاين، و«تم الدفع» من الأدمن هو التفعيل الوحيد', async () => {
  const { base, db } = await startServer();

  // لا مسار تكوين دفع عام ولا جلسة دفع ولا ويب هوك — كلها ترد 404
  assert.equal((await api(base, '/api/public/payments/config')).status, 404);
  assert.equal((await api(base, '/api/public/orders/whatever12345/pay', { method: 'POST' })).status, 404);
  assert.equal((await api(base, '/api/payments/webhook/stripe', { method: 'POST', body: {} })).status, 404);
  assert.equal((await api(base, '/api/payments/webhook/paymob', { method: 'POST', body: {} })).status, 404);

  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/shop/subscription/checkout', { token: ownerT, method: 'POST', body: { months: 1 } })).status, 404);
  const sum = await api(base, '/api/shop/summary', { token: ownerT });
  assert.equal(sum.json.payments, undefined); // لا حقول دفع أونلاين في الملخص
  assert.ok(sum.json.subscription.payment_instructions.length > 0); // تعليمات التحويل موجودة

  // الدورة اليدوية الكاملة: انتهاء التجربة → قفل → تحويل المالك → «تم الدفع» من الأدمن → عودة العمل
  const DAY = 86400000;
  await db.update('shops', 'shop_nile', { trial_ends_at: Date.now() - DAY });
  let menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.json.open, false);

  const adminT = await login(base, 'admin@qrmenu.app', 'admin123');
  const paid = await api(base, '/api/admin/shops/shop_nile/mark-paid', { token: adminT, method: 'POST' });
  assert.equal(paid.status, 200);
  assert.ok(paid.json.paid_until > Date.now() + 29 * DAY);
  assert.ok(String(paid.json.invoice.invoice_no).startsWith('INV-')); // فاتورة التحويل اليدوي

  menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.json.open, true);
  const shop = await db.get('shops', 'shop_nile');
  assert.equal(shop.locked, false);
});
