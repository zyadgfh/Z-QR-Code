import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';
import { shopAnalytics, platformAnalytics } from '../server/services/analytics.js';

// التحليلات تجمّع الأيام بتوقيت المحل (Africa/Cairo للمحلات المصرية)، لا بتوقيت الخادم.
// أي اختبار يبني «اليوم» من توقيت الخادم ينكسر ساعتين كل يوم (22:00–24:00 UTC) حين
// يسبق تاريخ القاهرة تاريخ UTC، فنبني كل الطوابع الزمنية بتوقيت المحل هنا.
const require = createRequire(import.meta.url);
const tzLib = require('../server/lib/tz.js');

const DAY = 24 * 60 * 60 * 1000;
const TZ = 'Africa/Cairo';

/** يزرع طلبات مؤرخة في الماضي مباشرة عبر db لتأسيس سلاسل ومقارنات موثوقة */
async function seedOrder(db, { shopId, total, daysAgo, status = 'done', items, at }) {
  const id = `ord_${Math.random().toString(36).slice(2, 10)}`;
  await db.set('orders', id, {
    id,
    shop_id: shopId,
    status,
    total,
    tip: 0,
    discount_amount: 0,
    tax_total: 0,
    loyalty_discount: 0,
    points_earned: 0,
    created_at: at ?? Date.now() - daysAgo * DAY,
    items: items || [],
  });
  return id;
}

test('تحليلات المحل: سلسلة يومية بمجاميع صحيحة ومقارنة الفترة السابقة', async () => {
  const { db } = await startServer();
  const now = Date.now();
  const shopId = 'shop_analytics_only';
  await db.set('shops', shopId, {
    id: shopId, slug: 'analytics-only', name: 'محل التحليلات', archived: false,
    timezone: TZ, created_at: now - 90 * DAY,
  });
  // طوابع زمنية بتوقيت المحل: منتصف اليوم للطلبات «اليومية»، وظهيرة اليوم للطلبات القديمة
  // حتى لا يقع أي طلب على حدّ يومين عند تغيّر التوقيت الصيفي.
  const p = tzLib.zonedParts(now, TZ);
  const atDaysAgo = (n, hour = 12) => {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day - n));
    return tzLib.zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, 0, TZ);
  };
  const todayStart = tzLib.zonedToUtc(p.year, p.month, p.day, 0, 1, TZ);
  await seedOrder(db, { shopId, total: 120, at: todayStart });
  await seedOrder(db, { shopId, total: 80, at: todayStart + 60 * 1000 });
  await seedOrder(db, { shopId, total: 200, at: atDaysAgo(2) });
  await seedOrder(db, { shopId, total: 500, at: atDaysAgo(10) }); // خارج نافذة 7 أيام
  await seedOrder(db, { shopId, total: 999, at: atDaysAgo(8) }); // نافذة 7 أيام السابقة

  const out = await shopAnalytics(db, shopId, 7);
  assert.equal(out.days, 7);
  assert.equal(out.orders_count, 3);
  assert.equal(out.revenue, 400);
  assert.equal(out.series.length, 7);
  const todayKey = tzLib.dayKey(now, TZ);
  const todayRow = out.series.find((r) => r.date === todayKey);
  assert.ok(todayRow, `لا يوجد صف ليوم ${todayKey} في السلسلة`);
  assert.equal(todayRow.orders, 2);
  assert.equal(todayRow.revenue, 200);
  const sumSeries = out.series.reduce((acc, r) => acc + r.revenue, 0);
  assert.equal(sumSeries, 400);
  // الفترة السابقة (الأيام 8..14): طلب 999 (8 أيام) + طلب 500 (10 أيام)
  assert.equal(out.prev.orders_count, 2);
  assert.equal(out.prev.revenue, 1499);
  // دلتا العدد: 3 مقابل 1
  assert.ok(out.prev.revenue > out.revenue);
});

test('تحليلات المنصة: المحلات بالحالة وسلسلة الإنشاء والدفعات وMRR تقديري', async () => {
  const { db } = await startServer();
  const now = Date.now();
  // محل جديد أُنشئ اليوم (نشط مدفوع) + تحويل محل النيل لنشط مدفوع
  await db.set('shops', 'shop_new_paid', {
    id: 'shop_new_paid',
    name: 'محل مدفوع جديد',
    slug: 'new-paid',
    created_at: now,
    archived: false,
    status: 'active',
    plan: 'pro',
    trial_ends_at: now + 7 * DAY,
    paid_until: now + 30 * DAY,
  });
  await db.update('shops', 'shop_nile', { paid_until: now + 10 * DAY, status: 'active', archived: false, plan: 'pro' });
  await seedOrder(db, { shopId: 'shop_nile', total: 150, daysAgo: 0.5 });
  await seedOrder(db, { shopId: 'shop_new_paid', total: 250, daysAgo: 0.5 });
  await db.set('payment_requests', 'pr_pending', {
    id: 'pr_pending', shop_id: 'shop_nile', status: 'pending', amount: 399, currency: 'EGP', created_at: now - 2 * DAY,
  });
  await db.set('payment_requests', 'pr_stale', {
    id: 'pr_stale', shop_id: 'shop_nile', status: 'pending', amount: 399, currency: 'EGP', created_at: now - 2 * DAY - 60_000,
  });
  // المتأخر >24س يتطلب pending حديث أيضًا لضمان العدّ الصحيح
  await db.set('payment_requests', 'pr_fresh', {
    id: 'pr_fresh', shop_id: 'shop_nile', status: 'pending', amount: 399, currency: 'EGP', created_at: now,
  });

  const out = await platformAnalytics(db, 30);
  assert.ok(out.shops.total >= 3);
  assert.ok(out.shops.active >= 2);
  assert.equal(out.monthly_price, 399);
  // BUG-05: MRR بقى بمعادلة الأدمن نفسها — مجموع سعر باقة كل محل pro (مش عدد النشطين × سعر واحد)
  assert.ok(out.estimated_mrr >= 2 * 399);
  assert.equal(out.shops_created_series.length, 30);
  const todayCreated = out.shops_created_series.reduce((acc, r) => acc + r.shops, 0);
  assert.ok(todayCreated >= 1);
  // المنصة تشمل طلبات الديمو المسبقة — الادعاء بالحد الأدنى لا بالعدّ الدقيق
  assert.ok(out.orders.count >= 2);
  assert.ok(out.orders.revenue >= 400);
  assert.equal(out.orders.series.length, 30);
  assert.equal(out.payments.pending, 3);
  assert.equal(out.payments.stale_24h, 2);
});

test('مسار تحليلات المنصة: أدمن فقط والمالك محجوب، والسلاسل تمر عبر الـAPI', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const denied = await api(base, '/api/admin/analytics/summary', { token: owner });
  assert.equal(denied.status, 403);

  const out = await api(base, '/api/admin/analytics/summary?days=7', { token: admin });
  assert.equal(out.status, 200);
  assert.equal(out.json.days, 7);
  assert.ok(Array.isArray(out.json.shops_created_series));
  assert.ok(Array.isArray(out.json.orders.series));
  assert.equal(out.json.orders.series.length, 7);
  assert.equal(out.json.payments.pending, 0);

  const anon = await api(base, '/api/admin/analytics/summary');
  assert.equal(anon.status, 401);
});

test('مسار تحليلات المحل يعيد السلسلة والفترة السابقة مع العملة', async () => {
  const { base, db } = await startServer();
  await seedOrder(db, { shopId: 'shop_nile', total: 90, daysAgo: 0.1 });
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staffLogin = await login(base, 'staff@nile.app', 'staff123');
  const staffDenied = await api(base, '/api/shop/analytics', { token: staffLogin });
  assert.equal(staffDenied.status, 403);

  const out = await api(base, '/api/shop/analytics?days=7', { token: owner });
  assert.equal(out.status, 200);
  assert.equal(out.json.series.length, 7);
  assert.equal(out.json.prev.days, 7);
  assert.equal(out.json.currency, 'EGP');
});
