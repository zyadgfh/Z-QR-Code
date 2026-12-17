import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

// توكن FCM لتطبيق التاجر: المالك والكاشير يُقبلان، والدور التشغيلي (waiter) يُرفض،
// والزبون بلا جلسة يُرفض، ومسار السوبر أدمن يبقى كما هو.
const TOKEN_OWNER = 'fcm-owner-token-0123456789abcdef';
const TOKEN_CASHIER = 'fcm-cashier-token-0123456789abcdef';
const TOKEN_STAFF = 'fcm-staff-token-0123456789abcdef';

async function makeStaff(base, ownerToken, role, email) {
  const created = await api(base, '/api/shop/staff', {
    token: ownerToken,
    method: 'POST',
    body: { email, password: 'staff-password-1', role },
  });
  assert.equal(created.status, 201);
  return login(base, email, 'staff-password-1');
}

test('تسجيل توكن FCM: المالك والكاشير يُقبلان، والويتر والزبون يُرفضان', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const cashier = await makeStaff(base, owner, 'cashier', 'push-cashier@nile.app');
  const waiter = await makeStaff(base, owner, 'waiter', 'push-waiter@nile.app');

  const ownerReg = await api(base, '/api/shop/notifications/fcm-token', {
    token: owner,
    method: 'POST',
    body: { token: TOKEN_OWNER, platform: 'android' },
  });
  assert.equal(ownerReg.status, 201);
  assert.ok(ownerReg.json.id);

  const cashierReg = await api(base, '/api/shop/notifications/fcm-token', {
    token: cashier,
    method: 'POST',
    body: { token: TOKEN_CASHIER },
  });
  assert.equal(cashierReg.status, 201);

  // الأدوار التشغيلية غير الكاشير (barista/waiter) لا تستقبل تنبيهات الطلبات
  const waiterReg = await api(base, '/api/shop/notifications/fcm-token', {
    token: waiter,
    method: 'POST',
    body: { token: TOKEN_STAFF },
  });
  assert.equal(waiterReg.status, 403);
  assert.equal(waiterReg.json.error.code, 'ROLE_NOT_ELIGIBLE');

  const customerReg = await api(base, '/api/shop/notifications/fcm-token', {
    method: 'POST',
    body: { token: TOKEN_STAFF },
  });
  assert.equal(customerReg.status, 401);

  // التوكن مربوط بالمحل، فلا يظهر في محل آخر
  const rows = await db.query('merchant_fcm_tokens', []);
  const ownerRow = rows.find((row) => row.token === TOKEN_OWNER);
  assert.equal(ownerRow.shop_id, 'shop_nile');
  assert.equal(ownerRow.role, 'owner');
  assert.ok(!rows.some((row) => row.token === TOKEN_STAFF));

  // مسار السوبر أدمن لم يتغير: التاجر لا يستطيع استخدامه
  const adminPath = await api(base, '/api/admin/notifications/fcm-token', {
    token: owner,
    method: 'POST',
    body: { token: TOKEN_OWNER },
  });
  assert.ok(adminPath.status === 403 || adminPath.status === 401);
});

test('إلغاء التسجيل يحذف التوكن، والتوكن غير الصالح يُرفض', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const short = await api(base, '/api/shop/notifications/fcm-token', {
    token: owner,
    method: 'POST',
    body: { token: 'short' },
  });
  assert.equal(short.status, 400);
  assert.equal(short.json.error.code, 'INVALID_FCM_TOKEN');

  await api(base, '/api/shop/notifications/fcm-token', {
    token: owner,
    method: 'POST',
    body: { token: TOKEN_OWNER },
  });
  const removed = await api(base, `/api/shop/notifications/fcm-token?token=${encodeURIComponent(TOKEN_OWNER)}`, {
    token: owner,
    method: 'DELETE',
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.json.removed, 1);
  const rows = await db.query('merchant_fcm_tokens', []);
  assert.ok(!rows.some((row) => row.token === TOKEN_OWNER));
});
