'use strict';

/**
 * تحليلات المحل والمنصة (D6) — تُحسب خادميًا من وثائق الطلبات والمحلات الحقيقية
 * في النافذة المطلوبة. لا أرقام مقدّرة: كل مقياس مشتق مباشرة من مجموعات orders.
 * إضافة جولة لوحات القيادة (2026-12-02): سلاسل يومية + مقارنة الفترة السابقة
 * + تحليلات المنصة للوح الأدمن.
 */

const DAY = 24 * 60 * 60 * 1000;

const money = require('../lib/money');
const { withMoneyStore } = require('../db/moneyStore');
const moneyView = require('../lib/moneyView');

const tzLib = require('../lib/tz');
const shopsSvc = require('./shops');
const branchPlans = require('../lib/branchPlans');
const { memo } = require('../lib/memo');

function dayKey(ts, tz = tzLib.DEFAULT_TZ) {
  return tzLib.dayKey(ts, tz);
}

/**
 * ملخص تحليلي كامل للمحل ضمن آخر `days` يومًا.
 * يشمل: series (سلسلة يومية للإيراد والطلبات)، prev (إجمالي النافذة السابقة للمقارنة).
 */
async function computeShopAnalytics(rawDb, shopId, days, branchId = null) {
  // التحليلات بتقرأ تخزينًا خامًّا ممكن يكون محوّل قروش أو لسه بالجنيه:
  // withMoneyStore بترجع نفس المحوّل لو مغلّف أصلًا، وبتحوّل غيره — فالوحدات
  // مضمونة هنا مهما كان الشكل اللي وصل.
  const db = withMoneyStore(rawDb);
  const windowDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
  const now = Date.now();
  const since = now - windowDays * DAY;
  const prevSince = since - windowDays * DAY;
  const shopDoc = await db.get('shops', shopId);
  const tz = tzLib.shopTz(shopDoc);
  // only the two windows we compare, not the whole order history
  const all = await db.queryOrdered('orders', [
    { field: 'shop_id', value: shopId },
    { field: 'created_at', op: '>=', value: prevSince },
  ], {});
  // الطلب الملغى لا يُحسب إيرادًا ولا طلبًا؛ يُعدّ فقط في status_counts.cancelled (MISS-01)
  const inBranch = (o) => !branchId || o.branch_id === branchId;
  const cancelledCount = all.filter((o) => inBranch(o) && o.created_at >= since && o.status === 'cancelled').length;
  const orders = all.filter((o) => inBranch(o) && o.created_at >= since && o.status !== 'cancelled');
  const prevOrders = all.filter((o) => inBranch(o) && o.created_at >= prevSince && o.created_at < since && o.status !== 'cancelled');

  let revenue = 0;
  let tips = 0;
  let discounts = 0;
  let taxTotal = 0;
  let loyaltyDiscount = 0;
  let pointsEarned = 0;
  const statusCounts = { pending: 0, preparing: 0, ready: 0, done: 0, cancelled: cancelledCount };
  const hourly = new Array(24).fill(0);
  const branchMap = new Map();
  const itemMap = new Map();
  const dist = [0, 0, 0, 0, 0]; // 1..5 stars
  let rated = 0;
  let ratingSum = 0;

  // السلسلة اليومية: يوم بالنافذة الحالية (آخر يوم هو اليوم الجاري)
  const dayMap = new Map();
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const ts = now - i * DAY;
    dayMap.set(dayKey(ts, tz), { date: dayKey(ts, tz), ts, revenue: 0, orders: 0 });
  }

  for (const o of orders) {
    revenue += o.total || 0;
    tips += o.tip || 0;
    discounts += o.discount_amount || 0;
    taxTotal += o.tax_total || 0;
    loyaltyDiscount += o.loyalty_discount || 0;
    pointsEarned += o.points_earned || 0;
    if (statusCounts[o.status] !== undefined) statusCounts[o.status] += 1;
    hourly[tzLib.zonedParts(o.created_at, tz).hour] += 1;

    const dk = dayMap.get(dayKey(o.created_at, tz));
    if (dk) {
      dk.revenue += o.total || 0;
      dk.orders += 1;
    }

    const key = o.branch_name || '';
    const rec = branchMap.get(key) || { name: key || null, orders: 0, revenue: 0 };
    rec.orders += 1;
    rec.revenue += o.total || 0;
    branchMap.set(key, rec);

    for (const it of o.items || []) {
      const item = itemMap.get(it.name) || { name: it.name, name_en: it.name_en || null, qty: 0, revenue: 0 };
      item.qty += it.qty;
      item.revenue += it.line_total || 0;
      itemMap.set(it.name, item);
    }

    if (o.rating && o.rating.stars >= 1 && o.rating.stars <= 5) {
      rated += 1;
      ratingSum += o.rating.stars;
      dist[o.rating.stars - 1] += 1;
    }
  }

  const ordersCount = orders.length;
  let prevRevenue = 0;
  for (const o of prevOrders) prevRevenue += o.total || 0;

  return {
    days: windowDays,
    orders_count: ordersCount,
    revenue: moneyView.amount(revenue),
    avg_basket: ordersCount ? moneyView.amount(money.divRound(revenue, ordersCount)) : 0,
    tips_total: moneyView.amount(tips),
    discount_total: moneyView.amount(discounts),
    tax_total: moneyView.amount(taxTotal),
    loyalty_discount_total: moneyView.amount(loyaltyDiscount),
    points_earned_total: pointsEarned,
    status_counts: statusCounts,
    top_items: [...itemMap.values()]
      .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
      .slice(0, 8)
      .map((it) => ({ ...it, revenue: moneyView.amount(it.revenue) })),
    hourly,
    branches: [...branchMap.values()].sort((a, b) => b.revenue - a.revenue).map((b) => ({ ...b, revenue: moneyView.amount(b.revenue) })),
    ratings: { count: rated, avg: rated ? Math.round((ratingSum / rated) * 10) / 10 : null, dist },
    // إضافات لوحات القيادة: سلسلة يومية + مقارنة الفترة السابقة
    series: [...dayMap.values()].map((d) => ({ ...d, revenue: moneyView.amount(d.revenue) })),
    prev: {
      days: windowDays,
      orders_count: prevOrders.length,
      revenue: moneyView.amount(prevRevenue),
      avg_basket: prevOrders.length ? moneyView.amount(money.divRound(prevRevenue, prevOrders.length)) : 0,
    },
  };
}

/**
 * ملخص المنصة للوح أدمن المنصة: المحلات بالحالة، سلسلة الإنشاء اليومية،
 * حركة الطلبات على مستوى المنصة، حالة طلبات الاشتراك اليدوية، وMRR تقديري
 * (المحلات النشطة المدفوعة × السعر الشهري الحالي — موسوم كتقدير).
 */
async function computePlatformAnalytics(rawDb, days) {
  const db = withMoneyStore(rawDb);
  const windowDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
  const now = Date.now();
  const since = now - windowDays * DAY;

  // طلبات الاشتراك: نقرأ المعلّقة فقط (قليلة) ونعدّ الباقي بـ count() بدل قراءة كل الوثائق (PERF-02)
  const countOf = (c, filters) => (typeof db.count === 'function' ? db.count(c, filters) : db.query(c, filters).then((r) => r.length));
  const [shops, orders, pending, approvedCount, rejectedCount, settings] = await Promise.all([
    db.query('shops', []),
    // single-field range filter: served by Firestore's automatic index
    db.query('orders', [{ field: 'created_at', op: '>=', value: since }]),
    db.query('payment_requests', [{ field: 'status', value: 'pending' }]),
    countOf('payment_requests', [{ field: 'status', value: 'approved' }]),
    countOf('payment_requests', [{ field: 'status', value: 'rejected' }]),
    db.get('platform_settings', 'default'),
  ]);

  const monthlyPriceMinor = money.orZero((settings && settings.monthly_price) || 39900);
  const live = shops.filter((s) => s.archived !== true);
  // BUG-05: نفس مصدر الحالة اللي شاشة الأدمن بتستخدمه (shops.statusOf) بدل نسخة تانية هنا
  const statusOf = (s) => shopsSvc.statusOf(s, now);

  const counts = { total: live.length, active: 0, trial: 0, locked: 0 };
  const createdSeries = new Map();
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const ts = now - i * DAY;
    createdSeries.set(dayKey(ts), { date: dayKey(ts), ts, shops: 0 });
  }
  for (const s of live) {
    counts[statusOf(s)] += 1;
    if (s.created_at) {
      const dk = createdSeries.get(dayKey(s.created_at));
      if (dk) dk.shops += 1;
    }
  }

  const windowOrders = orders.filter((o) => o.created_at >= since && o.status !== 'cancelled');
  let revenue = 0;
  const orderSeries = new Map();
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const ts = now - i * DAY;
    orderSeries.set(dayKey(ts), { date: dayKey(ts), ts, orders: 0, revenue: 0 });
  }
  for (const o of windowOrders) {
    revenue += o.total || 0;
    const dk = orderSeries.get(dayKey(o.created_at));
    if (dk) {
      dk.orders += 1;
      dk.revenue += o.total || 0;
    }
  }

  const stale24h = pending.filter((p) => now - Number(p.created_at || 0) >= DAY);

  return {
    days: windowDays,
    shops: counts,
    // BUG-05: نفس معادلة الأدمن — مجموع سعر باقة كل فرع للمحلات pro، مش عدد النشطين × سعر واحد
    estimated_mrr: moneyView.amount(
      live.filter((s) => s.plan === 'pro').reduce((sum, s) => sum + (branchPlans.shopMonthlyPrice(s, settings) || 0), 0)
    ),
    monthly_price: moneyView.amount(monthlyPriceMinor),
    shops_created_series: [...createdSeries.values()],
    orders: {
      count: windowOrders.length,
      revenue: moneyView.amount(revenue),
      series: [...orderSeries.values()].map((d) => ({ ...d, revenue: moneyView.amount(d.revenue) })),
    },
    payments: {
      pending: pending.length,
      stale_24h: stale24h.length,
      approved: approvedCount,
      rejected: rejectedCount,
    },
  };
}

/**
 * نسخ مخزنة مؤقتًا (PERF-02 / ARCH-04):
 * - المحل: المفتاح يشمل مؤشر تغيّر طلبات المحل (orders:<shopId>) والدقيقة الحالية، فالنتيجة طازجة دائمًا
 *   ولا يُعاد مسح الطلبات إلا عند تغيّرها فعلًا (قراءة واحدة بدل مئات عند كل فتح/تحديث للوحة).
 * - المنصة: لوحة الأدمن وحده — صلاحية 5 دقائق تكفي وتمنع مسح طلبات كل المنصة مع كل تحديث.
 */
const SHOP_TTL_MS = 60_000;
const PLATFORM_TTL_MS = 5 * 60_000;

async function shopAnalytics(db, shopId, days, branchId = null) {
  const rev = typeof db.getRev === 'function' ? await db.getRev(`orders:${shopId}`).catch(() => null) : null;
  if (!rev) return computeShopAnalytics(db, shopId, days, branchId);
  const minute = Math.floor(Date.now() / 60_000);
  return memo(db, `shop:${shopId}:${days}:${branchId || ''}:${rev}:${minute}`, SHOP_TTL_MS, () => computeShopAnalytics(db, shopId, days, branchId));
}

async function platformAnalytics(db, days) {
  return memo(db, `platform:${days}`, PLATFORM_TTL_MS, () => computePlatformAnalytics(db, days));
}

module.exports = { shopAnalytics, platformAnalytics, computeShopAnalytics, computePlatformAnalytics };
