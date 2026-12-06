// اختبارات انحدار لإصلاحات الدفعة الثانية (سلامة البيانات) من تقرير audit/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const TEA = { item_id: 'nit_tea', qty: 2, option_ids: [] }; // 2 × 15 = 30
const PHONE = '01150000077';

async function newOrder(base, body = {}) {
  const r = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [TEA], ...body } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
}

async function loyaltyPoints(db, phone) {
  const loyalty = require('../server/services/loyalty.js');
  const acc = await loyalty.getAccount(db, 'shop_nile', phone);
  return acc ? acc.points || 0 : 0;
}

// ---------------- MISS-01 + FUNC-10 + ARCH-07: الإلغاء وآلة الحالات ----------------
test('MISS-01: الكاشير يلغي طلبًا بسبب، والزبون يرى الإلغاء، ولا انتقال بعده', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const o = await newOrder(base);

  const noReason = await api(base, `/api/shop/orders/${o.id}/cancel`, { token: t, method: 'POST', body: {} });
  assert.equal(noReason.status, 400);
  assert.equal(noReason.json.error.code, 'REASON_REQUIRED');

  const c = await api(base, `/api/shop/orders/${o.id}/cancel`, { token: t, method: 'POST', body: { reason: 'الصنف غير متاح' } });
  assert.equal(c.status, 200);
  assert.equal(c.json.status, 'cancelled');

  const pub = await api(base, `/api/public/orders/${o.id}`);
  assert.equal(pub.json.state, 'cancelled');
  assert.equal(pub.json.cancel_reason, 'الصنف غير متاح');

  assert.equal((await api(base, `/api/shop/orders/${o.id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 10 } })).json.error.code, 'ORDER_CANCELLED');
  assert.equal((await api(base, `/api/shop/orders/${o.id}/cancel`, { token: t, method: 'POST', body: { reason: 'مرة ثانية' } })).status, 409);

  const audit = (await db.query('audit_log', [])).filter((e) => e.action === 'order.cancel');
  assert.equal(audit.length, 1);
});

test('MISS-01: لا إلغاء لطلب مُسلَّم ولا لطلب مدفوع قبل استرداده، وصلاحية orders مطلوبة', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const done = await newOrder(base);
  await api(base, `/api/shop/orders/${done.id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 5 } });
  await api(base, `/api/shop/orders/${done.id}/stage`, { token: t, method: 'POST', body: { stage: 'ready' } });
  await api(base, `/api/shop/orders/${done.id}/stage`, { token: t, method: 'POST', body: { stage: 'done' } });
  const late = await api(base, `/api/shop/orders/${done.id}/cancel`, { token: t, method: 'POST', body: { reason: 'متأخر' } });
  assert.equal(late.status, 409);
  assert.equal(late.json.error.code, 'INVALID_TRANSITION');

  const paid = await newOrder(base);
  assert.equal((await api(base, `/api/shop/finance/orders/${paid.id}/pay`, { token: t, method: 'POST', body: { method: 'cash' } })).status, 200);
  const blocked = await api(base, `/api/shop/orders/${paid.id}/cancel`, { token: t, method: 'POST', body: { reason: 'تراجع' } });
  assert.equal(blocked.json.error.code, 'REFUND_FIRST');

  await db.update('memberships', 'mem_shop_nile_user_staff_nile', { perms: { orders: false } });
  const st = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const pending = await newOrder(base);
  assert.equal((await api(base, `/api/shop/orders/${pending.id}/cancel`, { token: st, method: 'POST', body: { reason: 'xx' } })).status, 403);
});

test('FUNC-10: قبولان متزامنان لنفس الطلب → واحد فقط ينجح (الفحص والكتابة ذريان)', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const o = await newOrder(base);
  const res = await Promise.all([1, 2, 3].map(() => api(base, `/api/shop/orders/${o.id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 10 } })));
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 409, 409]);
  const ordersService = require('../server/services/orders.js');
  assert.equal(ordersService.canTransition('done', 'preparing'), false);
  assert.equal(ordersService.canTransition('cancelled', 'done'), false);
  assert.equal(ordersService.canTransition('ready', 'cancelled'), true);
});

test('MISS-01: الطلب الملغى خارج الإيراد وعدد الطلبات في التحليلات، ويُعدّ في cancelled', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const { shopAnalytics } = require('../server/services/analytics.js');
  const before = await shopAnalytics(db, 'shop_nile', 7);
  const o = await newOrder(base);
  await api(base, `/api/shop/orders/${o.id}/cancel`, { token: t, method: 'POST', body: { reason: 'اختبار' } });
  const after = await shopAnalytics(db, 'shop_nile', 7);
  assert.equal(after.orders_count, before.orders_count);
  assert.equal(after.revenue, before.revenue);
  assert.equal(after.status_counts.cancelled, (before.status_counts.cancelled || 0) + 1);
});

// ---------------- FUNC-03: عكس الولاء والخصم ----------------
test('FUNC-03: الإلغاء يعكس نقاط الولاء وعدّاد كود الخصم، والطلب الملغى لا يكسب نقاطًا لاحقًا', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.update('shops', 'shop_nile', { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } });
  const d = await api(base, '/api/shop/discounts', { token: t, method: 'POST', body: { code: 'ONCE', type: 'fixed', value: 5, max_uses: 1 } });
  assert.equal(d.status, 201);

  const o = await newOrder(base, { customer_phone: PHONE, discount_code: 'ONCE' });
  assert.ok(o.points_earned > 0);
  assert.equal(await loyaltyPoints(db, PHONE), o.points_earned);
  assert.equal((await db.get('discounts', d.json.id)).used_count, 1);
  assert.equal((await db.get('orders', o.id)).discount_id, d.json.id);

  await api(base, `/api/shop/orders/${o.id}/cancel`, { token: t, method: 'POST', body: { reason: 'تجربة' } });
  assert.equal(await loyaltyPoints(db, PHONE), 0);
  assert.equal((await db.get('discounts', d.json.id)).used_count, 0);
  // كود max_uses=1 صار قابلًا للاستخدام مجددًا
  await newOrder(base, { discount_code: 'ONCE' });

  const pub = await api(base, `/api/public/orders/${o.id}/phone`, { method: 'PUT', clientToken: o.client_token, body: { phone: PHONE } });
  assert.equal(pub.status, 409);
});

test('FUNC-03: الاسترداد يعكس النقاط والخصم مرة واحدة فقط', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.update('shops', 'shop_nile', { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } });
  const d = await api(base, '/api/shop/discounts', { token: t, method: 'POST', body: { code: 'BACK', type: 'fixed', value: 5 } });
  const o = await newOrder(base, { customer_phone: PHONE, discount_code: 'BACK' });
  // طلب آخر غير مسترد يبقي رصيدًا
  const keep = await newOrder(base, { customer_phone: PHONE });
  assert.equal(await loyaltyPoints(db, PHONE), o.points_earned + keep.points_earned);

  assert.equal((await api(base, `/api/shop/finance/orders/${o.id}/pay`, { token: t, method: 'POST', body: { method: 'cash' } })).status, 200);
  const refunds = await Promise.all([1, 2].map(() => api(base, `/api/shop/finance/orders/${o.id}/refund`, { token: t, method: 'POST', body: { description: 'مرتجع' } })));
  assert.deepEqual(refunds.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await loyaltyPoints(db, PHONE), keep.points_earned);
  assert.equal((await db.get('discounts', d.json.id)).used_count, 0);
  assert.equal((await db.get('orders', o.id)).benefits_reversed, true);
});

// ---------------- FUNC-02: وردية بلا فرع ----------------
test('FUNC-02: وردية المالك بلا فرع تحصّل طلب فرع، والوردية المقيدة بفرع لا تحصّل لفرع آخر', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.set('branches', 'brA', { shop_id: 'shop_nile', name: 'A', active: true });
  await db.set('branches', 'brB', { shop_id: 'shop_nile', name: 'B', active: true });
  assert.equal((await api(base, '/api/shop/finance/shift/open', { token: owner, method: 'POST', body: { opening_cash: 0 } })).status, 201);
  const o = await newOrder(base, { branch_id: 'brA' });
  const pay = await api(base, `/api/shop/finance/orders/${o.id}/pay`, { token: owner, method: 'POST', body: { method: 'cash' } });
  assert.equal(pay.status, 200, JSON.stringify(pay.json));
  assert.ok(pay.json.shift_id);

  // موظف مقيد بالفرع A: ورديته على A ولا ترى طلب الفرع B أصلًا
  const userId = (await api(base, '/api/auth/me', { token: await login(base, NILE_STAFF.email, NILE_STAFF.password) })).json.user.id;
  await api(base, `/api/shop/staff/${userId}`, { token: owner, method: 'PUT', body: { branch_id: 'brA' } });
  await db.update('memberships', 'mem_shop_nile_user_staff_nile', { perms: { orders: true, finance_manage: true } });
  const scoped = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const sh = await api(base, '/api/shop/finance/shift/open', { token: scoped, method: 'POST', body: { opening_cash: 0 } });
  assert.equal(sh.json.branch_id, 'brA');
  const ob = await newOrder(base, { branch_id: 'brB' });
  assert.equal((await api(base, `/api/shop/finance/orders/${ob.id}/pay`, { token: scoped, method: 'POST', body: { method: 'cash' } })).status, 404);
  const finance = require('../server/services/finance.js');
  await assert.rejects(
    () => db.runTransaction(async (tx) => finance.writeEvent(tx, { id: 'x', branch_id: 'brA', totals: {} }, { branch_id: 'brB', type: 'payment', method: 'cash', amount: 1 })),
    (e) => e.code === 'BRANCH_SCOPE'
  );
});

// ---------------- FUNC-05: اعتماد طلب الدفع مرتين ----------------
test('FUNC-05: اعتمادان متزامنان لطلب دفع → واحد ينجح ويُمدّ الاشتراك مرة واحدة', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await db.set('payment_requests', 'pr_race', { shop_id: 'shop_nile', amount: 399, status: 'pending', created_at: Date.now() });
  const before = (await db.get('shops', 'shop_nile')).paid_until || 0;
  const res = await Promise.all([1, 2].map(() => api(base, '/api/admin/payment-requests/pr_race/review', { token: admin, method: 'POST', body: { decision: 'approved' } })));
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
  const after = (await db.get('shops', 'shop_nile')).paid_until;
  const days = Math.round((after - Math.max(Date.now(), before)) / 86400000);
  assert.ok(days >= 29 && days <= 31, `days=${days}`);
});

// ---------------- FUNC-06: اعتماد طلب التسجيل ----------------
test('FUNC-06: لا رقم وهمي، واعتمادان متزامنان → محل واحد، وفشل الإنشاء يعيد الطلب للمراجعة', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const sub = await api(base, '/api/public/signup-requests', { method: 'POST', body: { username: 'race@cafe.app', password: 'RacePass2026', shop_name: 'كافيه السباق' } });
  assert.equal(sub.status, 201);
  const id = sub.json.id;

  const noPhone = await api(base, `/api/admin/signup-requests/${id}/review`, { token: admin, method: 'POST', body: { decision: 'approved' } });
  assert.equal(noPhone.json.error.code, 'PHONE_REQUIRED');

  // slug محجوز لمحل قائم → فشل، ويعود الطلب pending
  const clash = await api(base, `/api/admin/signup-requests/${id}/review`, { token: admin, method: 'POST', body: { decision: 'approved', slug: 'nile-cafe', phone: '01012345678' } });
  assert.equal(clash.status, 400);
  assert.equal((await db.get('signup_requests', id)).status, 'pending');

  const res = await Promise.all([1, 2].map(() => api(base, `/api/admin/signup-requests/${id}/review`, { token: admin, method: 'POST', body: { decision: 'approved', slug: 'race-cafe', phone: '01012345678' } })));
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
  const shops = await db.query('shops', [{ field: 'slug', value: 'race-cafe' }]);
  assert.equal(shops.length, 1);
  assert.notEqual(shops[0].phone, '+201000000000');
});

// ---------------- FUNC-12: التفرد الذري ----------------
test('FUNC-12: createShop لا يكتب فوق محل قائم، وإنشاء كود الخصم متزامنًا لا يكرره', async () => {
  const { base, db } = await startServer();
  const shopsService = require('../server/services/shops.js');
  const mk = (email) => shopsService.createShop(db, { name: 'محل', slug: 'same-slug', phone: '01012345678', owner_email: email, owner_password: 'password123' });
  const out = await Promise.allSettled([mk('a1@x.app'), mk('a2@x.app')]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(out.find((r) => r.status === 'rejected').reason.code, 'SLUG_TAKEN');
  assert.equal((await db.get('shops', 'shop_same_slug')).owner_email, out[0].status === 'fulfilled' ? 'a1@x.app' : 'a2@x.app');

  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const res = await Promise.all([1, 2, 3].map(() => api(base, '/api/shop/discounts', { token: t, method: 'POST', body: { code: 'RACE', type: 'fixed', value: 5 } })));
  assert.deepEqual(res.map((r) => r.status).sort(), [201, 400, 400]);
  assert.equal((await db.query('discounts', [{ field: 'shop_id', value: 'shop_nile' }, { field: 'code', value: 'RACE' }])).length, 1);
  // حذف الكود يحرره لإعادة الإنشاء
  const id = res.find((r) => r.status === 201).json.id;
  await api(base, `/api/shop/discounts/${id}`, { token: t, method: 'DELETE' });
  assert.equal((await api(base, '/api/shop/discounts', { token: t, method: 'POST', body: { code: 'RACE', type: 'fixed', value: 5 } })).status, 201);
});

test('FUNC-12: ضغطتان متزامنتان على نداء الويتر من هاتفين → نداء واحد', async () => {
  const { base, db } = await startServer();
  const res = await Promise.all([1, 2, 3].map(() => api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 3 } })));
  assert.equal(res.filter((r) => r.json && r.json.existed === false).length, 1);
  const calls = await db.query('waiter_calls', [{ field: 'shop_id', value: 'shop_nile' }, { field: 'table_number', value: 3 }]);
  assert.equal(calls.length, 1);
});

// ---------------- FUNC-07: حذف فرع ----------------
test('FUNC-07: لا يُحذف فرع عليه موظفون أو وردية مفتوحة', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.set('branches', 'brX', { shop_id: 'shop_nile', name: 'X', active: true });
  await db.update('memberships', 'mem_shop_nile_user_staff_nile', { branch_id: 'brX' });
  const r1 = await api(base, '/api/shop/branches/brX', { token: owner, method: 'DELETE' });
  assert.equal(r1.status, 409);
  assert.equal(r1.json.error.code, 'BRANCH_HAS_STAFF');

  await db.update('memberships', 'mem_shop_nile_user_staff_nile', { branch_id: null });
  await db.set('finance_shifts', 'sh_open', { shop_id: 'shop_nile', branch_id: 'brX', status: 'open', opened_at: Date.now() });
  const r2 = await api(base, '/api/shop/branches/brX', { token: owner, method: 'DELETE' });
  assert.equal(r2.json.error.code, 'BRANCH_HAS_OPEN_SHIFT');

  await db.update('finance_shifts', 'sh_open', { status: 'closed' });
  assert.equal((await api(base, '/api/shop/branches/brX', { token: owner, method: 'DELETE' })).status, 200);
});

// ---------------- FUNC-11: حذف موظف ----------------
test('FUNC-11: حذف الموظف يزيل اشتراكات Push ويُبطل جلساته', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const st = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: 'k', auth: 'a' } };
  assert.equal((await api(base, '/api/shop/push/subscribe', { token: st, method: 'POST', body: { subscription: sub } })).status, 200);
  assert.equal((await db.query('push_subscriptions', [{ field: 'user_id', value: 'user_staff_nile' }])).length, 1);

  assert.equal((await api(base, '/api/shop/staff/user_staff_nile', { token: owner, method: 'DELETE' })).status, 200);
  assert.equal((await db.query('push_subscriptions', [{ field: 'user_id', value: 'user_staff_nile' }])).length, 0);
  const sessions = await db.query('user_sessions', [{ field: 'user_id', value: 'user_staff_nile' }]);
  assert.ok(sessions.every((s) => s.revoked_at));
  assert.equal((await api(base, '/api/shop/orders', { token: st })).status, 401);
});
