import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMerchantNotifications } = require('../server/services/merchantNotifications.js');

// قاعدة بيانات وهمية بالحد الأدنى الذي يستخدمه الخدمة: query/set/delete
function makeDb(seed = []) {
  const store = new Map();
  for (const row of seed) store.set(row.id, { ...row });
  return {
    store,
    async query(collection, filters = []) {
      const rows = [...store.values()].filter((row) => row.__collection === collection);
      return rows.filter((row) =>
        filters.every((filter) => row[filter.field] === filter.value)
      );
    },
    async set(collection, id, doc) {
      const saved = { ...doc, id, __collection: collection };
      store.set(id, saved);
      return saved;
    },
    async delete(collection, id) {
      store.delete(id);
    },
  };
}

function tokenRow(id, shopId, role, token, branchId = null) {
  return { id, shop_id: shopId, role, token, branch_id: branchId, platform: 'android', __collection: 'merchant_fcm_tokens' };
}

function fakeMessaging({ rejectWith = {} } = {}) {
  const sent = [];
  return {
    sent,
    getMessaging: () => ({
      async send(message) {
        sent.push(message);
        const failure = rejectWith[message.token];
        if (failure) throw Object.assign(new Error('boom'), { code: failure });
        return 'projects/x/messages/1';
      },
    }),
  };
}

const ENV = { FIREBASE_SERVICE_ACCOUNT_B64: 'stub' };

test('إرسال تنبيه طلب جديد: توكنات المحل المؤهلة فقط، وبفرع مطابق', async () => {
  const db = makeDb([
    tokenRow('t1', 'shop_a', 'owner', 'token-owner-a'),
    tokenRow('t2', 'shop_a', 'cashier', 'token-cashier-a'),
    tokenRow('t3', 'shop_b', 'owner', 'token-owner-b'),
    tokenRow('t4', 'shop_a', 'waiter', 'token-waiter-a'),
    tokenRow('t5', 'shop_a', 'cashier', 'token-cashier-other-branch', 'branch_2'),
  ]);
  const fake = fakeMessaging();
  const svc = createMerchantNotifications({ db, env: ENV, getMessaging: fake.getMessaging });

  const shop = { id: 'shop_a', name: 'Nile Cafe' };
  const order = { id: 'order_1234', total: 120, service: 'takeaway', branch_id: 'branch_1' };
  const out = await svc.orderCreated(shop, order);

  const tokens = fake.sent.map((m) => m.token).sort();
  assert.deepEqual(tokens, ['token-cashier-a', 'token-owner-a']);
  assert.equal(out.sent, 2);

  const message = fake.sent[0];
  assert.equal(message.data.type, 'order_new');
  assert.equal(message.data.shop_id, 'shop_a');
  assert.equal(message.data.order_id, 'order_1234');
  assert.equal(message.android.notification.channelId, 'zqr_merchant_alerts');
  assert.equal(message.android.priority, 'high');
  assert.ok(message.notification.title.length > 0);
});

test('إلغاء الطلب يرسل نوعًا مختلفًا، والتوكن الميت يُحذف', async () => {
  const db = makeDb([
    tokenRow('t1', 'shop_a', 'owner', 'token-owner-a'),
    tokenRow('t2', 'shop_a', 'cashier', 'token-dead'),
  ]);
  const fake = fakeMessaging({ rejectWith: { 'token-dead': 'messaging/registration-token-not-registered' } });
  const svc = createMerchantNotifications({ db, env: ENV, getMessaging: fake.getMessaging });

  const out = await svc.orderCancelled({ id: 'shop_a', name: 'Nile Cafe' }, { id: 'order_9999', service: 'delivery' });
  assert.equal(out.sent, 1);
  assert.equal(fake.sent[0].data.type, 'order_cancelled');
  assert.equal(db.store.has('t2'), false, 'التوكن الميت لازم يتحذف');
  assert.equal(db.store.has('t1'), true);
});

test('بلا مفتاح خدمة Firebase لا يُرسل شيء ولا يسقط الطلب', async () => {
  const db = makeDb([tokenRow('t1', 'shop_a', 'owner', 'token-owner-a')]);
  const fake = fakeMessaging();
  const svc = createMerchantNotifications({ db, env: {}, getMessaging: fake.getMessaging });

  const out = await svc.orderCreated({ id: 'shop_a', name: 'Nile Cafe' }, { id: 'order_1' });
  assert.deepEqual(out, { sent: 0 });
  assert.equal(fake.sent.length, 0);
});
