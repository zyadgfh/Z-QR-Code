// لقطات التحليلات اليومية: النافذة تتقرا من مستند يوم واحد لكل يوم بدل كل وثائق
// الطلبات، واليوم وأمس بيتحسبوا حيّين دايمًا، وأي لقطة معلّمة `dirty` بتُعاد.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory.js');
const { computeShopAnalytics } = require('../server/services/analytics.js');
const analyticsDays = require('../server/services/analyticsDays.js');
const tzLib = require('../server/lib/tz.js');

const TZ = 'Africa/Cairo';
const DAY = 24 * 60 * 60 * 1000;

/** محوّل بيعدّ وثائق الطلبات المقروءة عشان نقيس التكلفة بالقراءات مش بالاستعلامات */
function meteredDb() {
  const db = new MemoryDB();
  db.orderDocsRead = 0;
  const queryOrdered = db.queryOrdered.bind(db);
  db.queryOrdered = async (c, filters, opts) => {
    const rows = await queryOrdered(c, filters, opts);
    if (c === 'orders') db.orderDocsRead += rows.length;
    return rows;
  };
  return db;
}

function atDaysAgo(n, hour = 12) {
  const p = tzLib.zonedParts(Date.now(), TZ);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day - n));
  return tzLib.zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, 0, TZ);
}

async function seedShop(db, shopId = 'shop_snap') {
  await db.set('shops', shopId, { id: shopId, slug: shopId, name: 'محل اللقطات', timezone: TZ, created_at: Date.now() - 200 * DAY });
}

async function seedOrder(db, { shopId = 'shop_snap', id, at, total = 100, status = 'done', items, rating, branchId = null }) {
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
    created_at: at,
    items: items || [],
    ...(rating ? { rating } : {}),
    ...(branchId ? { branch_id: branchId } : {}),
  });
}

test('نافذة 30 يومًا: أول قراءة بتقرا الطلبات، والتانية بتقرا لقطات الأيام + اليوم الحيّ فقط', async () => {
  const db = meteredDb();
  await seedShop(db);
  // 20 يومًا × 10 طلبات = 200 وثيقة طلب داخل النافذة (بدل ما تتقرا كلها كل مرة)
  for (let d = 3; d < 23; d += 1) {
    for (let i = 0; i < 10; i += 1) {
      await seedOrder(db, { id: `ord_d${d}_${i}`, at: atDaysAgo(d) + i * 1000, total: 50 });
    }
  }
  db.orderDocsRead = 0;
  const cold = await computeShopAnalytics(db, 'shop_snap', 30);
  const coldReads = db.orderDocsRead;
  assert.ok(coldReads >= 200, `أول قراءة بتبني اللقطات من الطلبات (${coldReads})`);
  assert.equal(cold.orders_count, 200);
  assert.equal(cold.revenue, 200 * 50);

  db.orderDocsRead = 0;
  const warm = await computeShopAnalytics(db, 'shop_snap', 30);
  const warmReads = db.orderDocsRead;
  assert.deepEqual({ ...warm, generated_at: 0 }, { ...cold, generated_at: 0 }, 'نفس الأرقام بالحرف');
  assert.ok(warmReads <= 20, `القراءة الدافئة بتقرا اليوم الحيّ فقط (${warmReads} وثيقة بدل ${coldReads})`);
  assert.ok(warmReads < coldReads / 5, 'التوفير مش هامشي');
});

test('الإبطال: طلب جديد بيظهر فورًا، وتغيير طلب قديم بيظهر بعد markDayDirty', async () => {
  const db = meteredDb();
  await seedShop(db);
  // نافذة 7 أيام كاملة = اليوم و6 أيام قبله
  for (let d = 3; d <= 6; d += 1) await seedOrder(db, { id: `ord_old_${d}`, at: atDaysAgo(d), total: 100 });
  const before = await computeShopAnalytics(db, 'shop_snap', 7);
  assert.equal(before.orders_count, 4);

  // طلب جديد النهارده: اليوم حيّ، فبيظهر من غير أي إبطال يدوي
  await seedOrder(db, { id: 'ord_today', at: Date.now(), total: 40 });
  const afterNew = await computeShopAnalytics(db, 'shop_snap', 7);
  assert.equal(afterNew.orders_count, 5);
  assert.equal(afterNew.revenue, before.revenue + 40);

  // طلب قديم (6 أيام) اتلغى بعد ما لقطته اتخزنت: من غير تعليم اليوم، اللقطة القديمة بتفضل زي ما هي
  const oldDate = tzLib.dayKey(atDaysAgo(6), TZ);
  const snapshotBefore = await db.get('analytics_daily', analyticsDays.dayId('shop_snap', oldDate));
  assert.equal(snapshotBefore.cancelled, 0);
  await db.update('orders', 'ord_old_6', { status: 'cancelled' });
  await analyticsDays.markDayDirty(db, 'shop_snap', atDaysAgo(6), TZ);
  const afterDirty = await computeShopAnalytics(db, 'shop_snap', 7);
  assert.equal(afterDirty.orders_count, 4, 'الطلب الملغى خرج من العدّ');
  assert.equal(afterDirty.status_counts.cancelled, 1);
  const snapshotAfter = await db.get('analytics_daily', analyticsDays.dayId('shop_snap', oldDate));
  assert.equal(snapshotAfter.cancelled, 1, 'اللقطة اتعاد بناؤها');
  assert.equal(snapshotAfter.dirty, undefined);
});

test('تغيير توقيت المحل بيلغي اللقطات القديمة (اللقطة بتسجّل التوقيت اللي اتبنت بيه)', async () => {
  const db = meteredDb();
  await seedShop(db);
  for (let d = 3; d < 6; d += 1) await seedOrder(db, { id: `ord_tz_${d}`, at: atDaysAgo(d), total: 70 });
  const cairo = await computeShopAnalytics(db, 'shop_snap', 7);
  const snap = await db.get('analytics_daily', analyticsDays.dayId('shop_snap', tzLib.dayKey(atDaysAgo(4), TZ)));
  assert.equal(snap.tz, TZ);
  assert.equal(snap.orders, 1);

  await db.update('shops', 'shop_snap', { timezone: 'Asia/Riyadh' });
  const riyadh = await computeShopAnalytics(db, 'shop_snap', 7);
  // نفس الطلبات، لكن حدود اليوم اتحركت ساعة: الأرقام الكلية لازم تفضل صحيحة
  assert.equal(riyadh.orders_count, cairo.orders_count);
  assert.equal(riyadh.revenue, cairo.revenue);
  const rebuilt = await db.get('analytics_daily', analyticsDays.dayId('shop_snap', tzLib.dayKey(atDaysAgo(4), 'Asia/Riyadh')));
  assert.equal(rebuilt.tz, 'Asia/Riyadh', 'اللقطة اتبنت بتوقيت المحل الجديد');
});

test('السلسلة اليومية: مجموع الإيراد في السلسلة = إيراد النافذة بالظبط (أيام كاملة)', async () => {
  const db = meteredDb();
  await seedShop(db);
  for (let d = 0; d < 10; d += 1) {
    await seedOrder(db, { id: `ord_series_${d}`, at: atDaysAgo(d), total: 10 + d });
  }
  const out = await computeShopAnalytics(db, 'shop_snap', 7);
  assert.equal(out.series.length, 7);
  const sum = out.series.reduce((acc, row) => acc + row.revenue, 0);
  assert.equal(sum, out.revenue, 'السلسلة تغطي النافذة بالكامل');
  assert.equal(out.series[out.series.length - 1].date, tzLib.dayKey(Date.now(), TZ));
});

test('تصفية الفرع: بتتحسب حيّة (اللقطة لكل المحل) وبترجع أرقام الفرع وحده', async () => {
  const db = meteredDb();
  await seedShop(db);
  await db.set('branches', 'br_1', { id: 'br_1', shop_id: 'shop_snap', name: 'الفرع الأول', created_at: Date.now() });
  await seedOrder(db, { id: 'ord_br_old', at: atDaysAgo(4), total: 100, branchId: 'br_1' });
  await seedOrder(db, { id: 'ord_other_old', at: atDaysAgo(4), total: 300 });
  const all = await computeShopAnalytics(db, 'shop_snap', 7);
  const branch = await computeShopAnalytics(db, 'shop_snap', 7, 'br_1');
  assert.equal(all.revenue, 400);
  assert.equal(branch.revenue, 100);
  assert.equal(branch.orders_count, 1);
});

test('المسار عبر الـAPI: التحليلات بترجع نفس الشكل وبتحفظ لقطات اليوم', async () => {
  const { base, db } = await startServer();
  const now = Date.now();
  for (let d = 3; d < 6; d += 1) {
    await db.set('orders', `ord_api_${d}`, {
      id: `ord_api_${d}`, shop_id: 'shop_nile', status: 'done', total: 60, tip: 0,
      discount_amount: 0, tax_total: 0, loyalty_discount: 0, points_earned: 0,
      created_at: now - d * DAY, items: [{ qty: 1, name: 'شاي', line_total: 60 }],
    });
  }
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const out = await api(base, '/api/shop/analytics?days=7', { token: t });
  assert.equal(out.status, 200);
  assert.equal(out.json.days, 7);
  assert.equal(out.json.series.length, 7);
  assert.ok(out.json.orders_count >= 3);
  assert.ok(Array.isArray(out.json.top_items));
  assert.equal(typeof out.json.avg_basket, 'number');
  const stored = await db.query('analytics_daily', [{ field: 'shop_id', value: 'shop_nile' }]);
  assert.ok(stored.length >= 1, 'اللقطات اتخزنت');
  assert.ok(stored.every((doc) => doc.date && doc.tz), 'كل لقطة بتسجّل يومها وتوقيتها');
});
