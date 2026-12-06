import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);

/** استبدال fetch مؤقتًا داخل عملية الخادم نفسها — يعاد الأصلي بعد الانتهاء */
function stubFetch(fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fn;
  return () => {
    globalThis.fetch = real;
  };
}

// ---------- SMS: ملغاة بالكامل ----------

test('SMS: القناة محذوفة — لا واجهة SMS ولا إرسال حتى مع مفاتيح مزود (DEAD-08)', async () => {
  const calls = [];
  const restore = stubFetch(async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, json: async () => ({}) };
  });
  assert.equal(require('../server/lib/sms').createSms, undefined);
  const { createNotifier } = require('../server/lib/notifier');
  const { MemoryDB } = require('../server/db/memory');
  const n = createNotifier({ SMS_PROVIDER: 'twilio', TWILIO_SID: 'x', TWILIO_TOKEN: 'y' }, new MemoryDB());
  assert.equal(n.sendSms, undefined);
  assert.equal(n.smsEnabled, undefined);
  await n.orderCreated({ id: 's', name: 'x', phone: '+201000000000' }, { id: 'o', items: [], total: 1 });
  restore();
  assert.deepEqual(calls, []);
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
