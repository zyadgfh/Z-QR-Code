import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { paymobHmacString } = require('../server/lib/payments');
const { createSms } = require('../server/lib/sms');

const DAY = 86400000;
const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

/** استبدال fetch مؤقتًا داخل عملية الخادم نفسها — يعاد الأصلي بعد الانتهاء */
function stubFetch(fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fn;
  return () => {
    globalThis.fetch = real;
  };
}

const okJson = (obj, status = 200) => ({ ok: status < 400, status, json: async () => obj });

function stripeSig(secret, body) {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

// ---------- 1) الوضع اليدوي الافتراضي — لا انكسار للسلوك القديم ----------

test('الوضع اليدوي الافتراضي: لا دفع أونلاين، والرفض 409، والتحصيل اليدوي يعمل كما هو', async () => {
  const { base, db } = await startServer();

  const cfg = await api(base, '/api/public/payments/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.online, false);
  assert.equal(cfg.json.provider, 'manual');

  const order = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 1, items: [TEA] },
  });
  assert.equal(order.status, 201);
  const pay = await api(base, `/api/public/orders/${order.json.id}/pay`, { method: 'POST' });
  assert.equal(pay.status, 409);
  assert.equal(pay.json.error.code, 'ONLINE_PAYMENTS_DISABLED');

  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const sub = await api(base, '/api/shop/subscription/checkout', { token: ownerT, method: 'POST', body: { months: 1 } });
  assert.equal(sub.status, 409);
  assert.equal(sub.json.error.code, 'ONLINE_PAYMENTS_DISABLED');

  // سلوك mark-paid اليدوي القديم سليم — فاتورة INV كما هي
  const adminT = await login(base, ADMIN.email, ADMIN.password);
  const paid = await api(base, '/api/admin/shops/shop_nile/mark-paid', { token: adminT, method: 'POST' });
  assert.equal(paid.status, 200);
  assert.ok(String(paid.json.invoice.invoice_no).startsWith('INV-'));
  const shop = await db.get('shops', 'shop_nile');
  assert.ok(shop.paid_until > Date.now() + 29 * DAY);
});

// ---------- 2) Stripe: جلسة اشتراك + ويب هوك موقّع ----------

test('Stripe: جلسة دفع بالسعر من الخادم + ويب هوك موقّع يفعّل الاشتراك + تكرار آمن', async () => {
  const { base, db } = await startServer({
    env: { PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: 'whsec_123' },
  });
  const cfg = await api(base, '/api/public/payments/config');
  assert.equal(cfg.json.online, true);
  assert.equal(cfg.json.provider, 'stripe');

  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const sum = await api(base, '/api/shop/summary', { token: ownerT });
  const months = 2;
  const expected = sum.json.subscription.monthly_price * months;

  const restore = stubFetch(async () => okJson({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }));
  const ck = await api(base, '/api/shop/subscription/checkout', { token: ownerT, method: 'POST', body: { months } });
  assert.equal(ck.status, 200);
  assert.equal(ck.json.checkout_url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  assert.equal(ck.json.amount, expected);
  assert.equal(ck.json.provider, 'stripe');
  assert.ok(String(ck.json.ref).startsWith('PI-'));
  restore();

  // ويب هوك بتوقيع صحيح → تفعيل الاشتراك
  const payload = JSON.stringify({
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_1', client_reference_id: ck.json.ref, amount_total: expected * 100, payment_status: 'paid' } },
  });
  const postHook = (sig) =>
    raw(base, '/api/payments/webhook/stripe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
  const wh = await postHook(stripeSig('whsec_123', payload));
  assert.equal(wh.status, 200);
  assert.equal(JSON.parse(wh.buffer.toString('utf8')).processed, true);

  const shop = await db.get('shops', 'shop_nile');
  assert.ok(shop.paid_until > Date.now() + 59 * DAY);
  assert.equal(shop.locked, false);

  // إعادة إرسال نفس الويب هوك → duplicate بلا تمديد مزدوج
  const wh2 = await postHook(stripeSig('whsec_123', payload));
  assert.equal(wh2.status, 200);
  assert.equal(JSON.parse(wh2.buffer.toString('utf8')).duplicate, true);
  const shop2 = await db.get('shops', 'shop_nile');
  assert.equal(shop2.paid_until, shop.paid_until);

  // توقيع مزيف → 400
  const bad = await postHook(`t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`);
  assert.equal(bad.status, 400);

  // مرجع غير معروف → 404
  const ghost = JSON.stringify({
    id: 'evt_9',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_ghost', client_reference_id: 'PI-NOPE0000', amount_total: 100, payment_status: 'paid' } },
  });
  const gh = await raw(base, '/api/payments/webhook/stripe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': stripeSig('whsec_123', ghost) },
    body: ghost,
  });
  assert.equal(gh.status, 404);
});

test('Stripe: عدم مطابقة المبلغ في الويب هوك → رفض 400 بلا أي أثر', async () => {
  const { base, db } = await startServer({
    env: { PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: 'whsec_123' },
  });
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const restore = stubFetch(async () => okJson({ id: 'cs_x', url: 'https://checkout.stripe.com/x' }));
  const ck = await api(base, '/api/shop/subscription/checkout', { token: ownerT, method: 'POST', body: { months: 1 } });
  restore();

  const shopBefore = await db.get('shops', 'shop_nile');
  const payload = JSON.stringify({
    id: 'evt_amt',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_x', client_reference_id: ck.json.ref, amount_total: 999, payment_status: 'paid' } },
  });
  const wh = await raw(base, '/api/payments/webhook/stripe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': stripeSig('whsec_123', payload) },
    body: payload,
  });
  assert.equal(wh.status, 400);
  assert.equal(JSON.parse(wh.buffer.toString('utf8')).error.code, 'AMOUNT_MISMATCH');
  const shopAfter = await db.get('shops', 'shop_nile');
  assert.equal(shopAfter.paid_until, shopBefore.paid_until);
});

// ---------- 3) Paymob: ثلاث خطوات + HMAC-SHA512 ----------

const PAYMOB_ENV = {
  PAYMENT_PROVIDER: 'paymob',
  PAYMOB_API_KEY: 'akey',
  PAYMOB_INTEGRATION_ID: '111',
  PAYMOB_IFRAME_ID: '222',
  PAYMOB_HMAC_SECRET: 'pmsecret',
};

test('Paymob: جلسة الاشتراك auth→order→payment_key + ويب هوك HMAC-SHA512 يفعّل الاشتراك', async () => {
  const { base, db } = await startServer({ env: PAYMOB_ENV });
  const cfg = await api(base, '/api/public/payments/config');
  assert.equal(cfg.json.online, true);
  assert.equal(cfg.json.provider, 'paymob');

  const seen = [];
  const restore = stubFetch(async (url, opts) => {
    const u = String(url);
    const b = JSON.parse((opts && opts.body) || '{}');
    seen.push(u);
    if (u.includes('/api/auth/tokens')) {
      assert.equal(b.api_key, 'akey');
      return okJson({ token: 'TKN' });
    }
    if (u.includes('/api/ecommerce/orders')) {
      assert.ok(b.merchant_order_id.startsWith('PI-'));
      return okJson({ id: 4567 });
    }
    if (u.includes('/api/acceptance/payment_keys')) {
      assert.equal(b.order, 4567);
      assert.equal(b.source_data.identifier, '111');
      assert.equal(b.amount_cents, 300 * 100);
      return okJson({ token: 'PTK' });
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const ck = await api(base, '/api/shop/subscription/checkout', { token: ownerT, method: 'POST', body: { months: 1 } });
  restore();
  assert.equal(ck.status, 200);
  assert.ok(ck.json.checkout_url.includes('accept.paymob.com/api/acceptance/iframes/222?payment_token=PTK'));
  assert.ok(seen.some((u) => u.startsWith('https://accept.paymob.com')));

  const obj = {
    success: true,
    pending: false,
    amount_cents: ck.json.amount * 100,
    created_at: '2026-11-29T10:00:00.000',
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    id: 9876543,
    integration_id: 111,
    is_3d_secure: true,
    is_auth: false,
    is_capture: true,
    is_refunded: false,
    is_standalone_payment: false,
    is_voided: false,
    order: { id: 4567, merchant_order_id: ck.json.ref },
    owner: 1,
    source_data: { pan: '1234', sub_type: 'Wallet', type: 'wallet' },
  };
  const hmac = crypto.createHmac('sha512', 'pmsecret').update(paymobHmacString(obj)).digest('hex');
  const postHook = (h) =>
    raw(base, '/api/payments/webhook/paymob', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'TRANSACTION', obj, hmac: h }),
    });

  const wh = await postHook(hmac);
  assert.equal(wh.status, 200);
  assert.equal(JSON.parse(wh.buffer.toString('utf8')).processed, true);
  const shop = await db.get('shops', 'shop_nile');
  assert.ok(shop.paid_until > Date.now() + 29 * DAY);

  // توقيع تالف → 400
  const tampered = hmac.slice(0, -1) + (hmac.endsWith('a') ? 'b' : 'a');
  const wh2 = await postHook(tampered);
  assert.equal(wh2.status, 400);
});

test('Paymob: زبون يدفع طلبه أونلاين → الويب هوك يعلمه مدفوعًا، ولا يُدفع مرتين', async () => {
  const { base } = await startServer({ env: PAYMOB_ENV });

  const ord = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 1, items: [TEA, TEA] },
  });
  assert.equal(ord.status, 201);

  const restore = stubFetch(async () => okJson({ token: 'TKN2' }) && okJson({ id: 777 }) && okJson({ token: 'PTK2' }));
  const pay = await api(base, `/api/public/orders/${ord.json.id}/pay`, { method: 'POST' });
  restore();
  assert.equal(pay.status, 200);
  assert.ok(pay.json.checkout_url.includes('iframes/222?payment_token=PTK2'));
  assert.equal(pay.json.amount, ord.json.total);

  const obj = {
    success: true,
    pending: false,
    amount_cents: pay.json.amount * 100,
    created_at: '2026-11-29T10:05:00.000',
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    id: 555111,
    integration_id: 111,
    is_3d_secure: true,
    is_auth: false,
    is_capture: true,
    is_refunded: false,
    is_standalone_payment: false,
    is_voided: false,
    order: { id: 777, merchant_order_id: pay.json.ref },
    owner: 1,
    source_data: { pan: '', sub_type: 'Withdraw', type: 'card' },
  };
  const hmac = crypto.createHmac('sha512', 'pmsecret').update(paymobHmacString(obj)).digest('hex');
  const wh = await raw(base, '/api/payments/webhook/paymob', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'TRANSACTION', obj, hmac }),
  });
  assert.equal(wh.status, 200);
  assert.equal(JSON.parse(wh.buffer.toString('utf8')).processed, true);

  const st = await api(base, `/api/public/orders/${ord.json.id}`);
  assert.equal(st.json.payment_status, 'paid');
  assert.equal(st.json.payment_method, 'online');

  // طلب مدفوع بالفعل → 409
  const pay2 = await api(base, `/api/public/orders/${ord.json.id}/pay`, { method: 'POST' });
  assert.equal(pay2.status, 409);
  assert.equal(pay2.json.error.code, 'ALREADY_PAID');

  // طلب POS نقدي مسجل مدفوعًا من الكاشير → 409 أيضًا
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const pos = await api(base, '/api/shop/orders/pos', { token: staffT, method: 'POST', body: { payment_method: 'cash', items: [TEA] } });
  assert.equal(pos.status, 201);
  const pay3 = await api(base, `/api/public/orders/${pos.json.id}/pay`, { method: 'POST' });
  assert.equal(pay3.status, 409);
  assert.equal(pay3.json.error.code, 'ALREADY_PAID');
});

// ---------- 4) SMS: تعطيل صامت + مزوّدون بالشكل الصحيح ----------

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
