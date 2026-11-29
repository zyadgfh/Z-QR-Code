import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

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

// ---------- إشعارات الزبون بحالة الطلب ----------

test('حالة الطلب للزبون: القبول يرسل SMS على رقم الزبون بالصيغة الدولية، والجاهزية يرسل مرة ثانية، وبدون رقم لا شيء', async () => {
  const { base } = await startServer({
    env: { SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tk', TWILIO_FROM_NUMBER: '+15550001' },
  });
  const bodies = [];
  const restore = stubFetch(async (url, opts) => {
    if (String(url).includes('api.twilio.com')) {
      bodies.push(String((opts && opts.body) || ''));
      return { ok: true, status: 201, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });

  // طلب برقم هاتف الزبون
  const ord = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 3, items: [TEA], customer_phone: '01223334445' },
  });
  assert.equal(ord.status, 201);

  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const acc = await api(base, `/api/shop/orders/${ord.json.id}/accept`, { token: staffT, method: 'POST', body: { eta_minutes: 12 } });
  assert.equal(acc.status, 200);
  await new Promise((r) => setTimeout(r, 300));
  const acceptCount = bodies.length;
  assert.ok(acceptCount >= 1);
  // الرقم المحلي 012… حُوّل لصيغة دولية مصرية +2012…
  assert.ok(bodies.some((b) => b.includes('To=%2B201223334445')));
  // الرسالة بالعربية وتذكر آخر 4 خانات من معرف الطلب ووقت التحضير
  const decode = (b) => decodeURIComponent(b.replace(/\+/g, ' '));
  assert.ok(bodies.map(decode).some((b) => b.includes('تم قبول طلبك') && b.includes('12')));

  // الجاهزية → رسالة ثانية «طلبك جاهز»
  const stg = await api(base, `/api/shop/orders/${ord.json.id}/stage`, { token: staffT, method: 'POST', body: { stage: 'ready' } });
  assert.equal(stg.status, 200);
  await new Promise((r) => setTimeout(r, 300));
  const readyCount = bodies.length;
  assert.ok(readyCount > acceptCount);
  assert.ok(bodies.map(decode).slice(acceptCount).some((b) => b.includes('جاهز')));

  // طلب بلا رقم هاتف → لا رسائل زبون إطلاقًا
  const ord2 = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 4, items: [TEA] } });
  assert.equal(ord2.status, 201);
  const before = bodies.length;
  await api(base, `/api/shop/orders/${ord2.json.id}/accept`, { token: staffT, method: 'POST', body: { eta_minutes: 10 } });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(bodies.length, before); // لا رسالة زبون جديدة
  restore();
});

test('toE164: تحويل الأرقام المحلية والدولية لصيغة E.164 موحدة', async () => {
  const { toE164 } = require('../server/lib/sms');
  assert.equal(toE164('+201223334445'), '+201223334445');
  assert.equal(toE164('00 20 122 333 4445'), '+201223334445');
  assert.equal(toE164('0122-333-4445'), '+201223334445'); // مصر غيابًا
  assert.equal(toE164('01223334445', '966'), '+9661223334445');
  assert.equal(toE164('201223334445'), '+201223334445');
  assert.equal(toE164(''), '');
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
