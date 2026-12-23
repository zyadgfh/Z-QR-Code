// من تسجيل التوكن لحد الإرسال، على مسارات HTTP الحقيقية: طلب الزبون بيوصل لتوكن المالك،
// والإرسال متسجّل عند Vercel (waitUntil) قبل ما الرد يخلص، والطلب المجدول بيبعت وقت تفعيله.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
import scheduling from '../server/services/scheduling.js';
import merchantPush from '../server/services/merchantNotifications.js';

const TOKEN = 'fcm-owner-token-0123456789abcdef';
const ENV = { FIREBASE_SERVICE_ACCOUNT_B64: 'stub' };
const VERCEL_CONTEXT = Symbol.for('@vercel/request-context');

function fakeMessaging({ gate = null, reject = null } = {}) {
  const sent = [];
  return {
    sent,
    getMessaging: () => ({
      async send(message) {
        if (gate) await gate;
        if (reject) throw Object.assign(new Error('refused'), { code: reject });
        sent.push(message);
        return 'projects/x/messages/1';
      },
    }),
  };
}

/** نفس العقد اللي Vercel بيوفّره للدالة وقت التشغيل */
function fakeVercel(t) {
  const pending = [];
  globalThis[VERCEL_CONTEXT] = { get: () => ({ waitUntil: (promise) => pending.push(promise) }) };
  t.after(() => { delete globalThis[VERCEL_CONTEXT]; });
  return pending;
}

function captureErrors(t) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  t.after(() => { console.error = original; });
  return lines;
}

async function registerOwner(base) {
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const saved = await api(base, '/api/shop/notifications/fcm-token', { token: owner, method: 'POST', body: { token: TOKEN } });
  assert.equal(saved.status, 201);
  return owner;
}

const placeOrder = (base, extra = {}) =>
  api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 3, items: [{ item_id: 'nit_tea', qty: 1 }], ...extra },
  });

test('طلب الزبون بيوصل لتوكن المالك المسجَّل، والرد ما بيستناش FCM', async (t) => {
  const pending = fakeVercel(t);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const fcm = fakeMessaging({ gate });
  const { base } = await startServer({ env: ENV, getMessaging: fcm.getMessaging });
  await registerOwner(base);

  const created = await placeOrder(base);
  assert.equal(created.status, 201);
  assert.equal(fcm.sent.length, 0, 'الرد طلع والإرسال لسه شغال');
  assert.equal(pending.length, 1, 'الإرسال لازم يتسجل عند Vercel وإلا ممكن يتجمد');

  release();
  await Promise.all(pending);
  assert.equal(fcm.sent.length, 1);
  assert.equal(fcm.sent[0].token, TOKEN);
  assert.deepEqual(
    { type: fcm.sent[0].data.type, shop: fcm.sent[0].data.shop_id, order: fcm.sent[0].data.order_id },
    { type: 'order_new', shop: 'shop_nile', order: created.json.id }
  );
});

test('إلغاء الطلب متسجّل عند Vercel كذلك', async (t) => {
  const pending = fakeVercel(t);
  const fcm = fakeMessaging();
  const { base } = await startServer({ env: ENV, getMessaging: fcm.getMessaging });
  const owner = await registerOwner(base);
  const created = await placeOrder(base);
  const cancelled = await api(base, `/api/shop/orders/${created.json.id}/cancel`, { token: owner, method: 'POST', body: { reason: 'نفد' } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
  await Promise.all(pending);
  assert.deepEqual(fcm.sent.map((m) => m.data.type), ['order_new', 'order_cancelled']);
});

test('الطلب المجدول ساكت وقت الإنشاء، وبيبعت مرة واحدة وقت التفعيل', async () => {
  const fcm = fakeMessaging();
  const { base, db } = await startServer({ env: ENV, getMessaging: fcm.getMessaging });
  const owner = await registerOwner(base);
  const at = Date.now() + 30 * 60000;
  const created = await placeOrder(base, { scheduled_for: at });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(fcm.sent.length, 0);

  // الوقت جه: قائمة الطلبات هي اللي بتفعّل، من نفس مسار التطبيق
  await db.update('orders', created.json.id, { scheduled_for: Date.now() - 1000 });
  await api(base, '/api/shop/orders', { token: owner });
  assert.deepEqual(fcm.sent.map((m) => m.data.order_id), [created.json.id]);

  const again = merchantPush.createMerchantNotifications({ db, env: ENV, getMessaging: fcm.getMessaging });
  await db.update('shops', 'shop_nile', { scheduled_gate: 0 });
  await scheduling.sweep(db, 'shop_nile', { merchantNotifications: again });
  assert.equal(fcm.sent.length, 1);
});

test('رفض FCM ما بيسقّطش الطلب وبيبان في اللوج بالكود من غير التوكن', async (t) => {
  const pending = fakeVercel(t);
  const errors = captureErrors(t);
  const fcm = fakeMessaging({ reject: 'messaging/mismatched-credential' });
  const { base, db } = await startServer({ env: ENV, getMessaging: fcm.getMessaging });
  await registerOwner(base);
  assert.equal((await placeOrder(base)).status, 201);
  await Promise.all(pending);

  const line = errors.find((entry) => entry.includes('FCM rejected'));
  assert.match(line, /1\/1: messaging\/mismatched-credential/);
  assert.ok(!errors.join('\n').includes(TOKEN));
  // رفض بسبب الإعداد مش توكن ميت، فالتسجيل بيفضل
  assert.equal((await db.query('merchant_fcm_tokens', [])).length, 1);
});
